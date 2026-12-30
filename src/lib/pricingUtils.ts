/**
 * Utility functions for pricing model resolution and commercial rules.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { isSafePurchaseForCost } from '@/lib/commercial/costFreshnessGuard';

export const GENERAL_INSTITUCIONAL_ID = 'd90a91e5-827c-473d-9d4f-3e28c7c91e15';
export const CLIENTES_HOGAR_ID = 'f7043ca1-94d5-4d25-bd10-fbf30ce120ee';
export const FAMILIA_CORTES_CORPORATIVO_ID = '31c6d356-2d52-488f-81d6-abffaed295cf';
export const DEFAULT_INSTITUTIONAL_MARGIN_PCT = 25;

interface PricingProductRow {
    id: string;
    name?: string;
    iva_rate?: number | null;
    theoretical_shrinkage_pct?: number | null;
    parent_id?: string | null;
    unit_of_measure?: string | null;
}

interface PricingRuleRow {
    model_id: string;
    product_id?: string;
    margin_adjustment: number | string | null;
}

interface CostMatrixRow {
    product_id: string;
    manual_cost: number | string | null;
    updated_at?: string | null;
    updated_by?: string | null;
}

interface PurchaseHistoryRow {
    id?: string;
    product_id: string;
    unit_price: number | string | null;
    normalized_price?: number | string | null;
    purchase_unit?: string | null;
    created_at?: string | null;
    is_pre_digital_entry?: boolean | null;
}

interface ProductConversionRow {
    product_id: string;
    from_unit: string;
    to_unit: string;
    conversion_factor: number | string | null;
}

export interface ResolvedLatestCost {
    cost: number;
    isPurchaseNewer: boolean;
    purchaseCreatedAtIso?: string;
    unit?: string | null;
}

/**
 * Resuelve el costo base canónico bajo la Regla del "ÚLTIMO" Precio Vigente (SDD Escenarios 337 y 343):
 * 1. Si commercial_cost_matrix posee un MANUAL_OVERRIDE positivo, gobierna directamente.
 * 2. Si existen tanto commercial_cost_matrix como una última compra en purchase_history_normalized/purchases:
 *    - Si commercial_cost_matrix.updated_at >= purchase.created_at, gobierna commercial_cost_matrix (ej. Carga Excel / Cotización).
 *    - Si la compra es posterior, aplica el Circuit Breaker (±20%): si excede 20% sin aprobación, congela preventivamente commercial_cost_matrix.
 * 3. Jamás lee compras históricas superadas (COMPRA -1 .. -7); evalúa únicamente el último registro vigente.
 */
export function resolveLatestProductCost(
    ccmEntry?: { cost: number; updatedAt: number; updatedBy?: string | null } | null,
    purEntry?: { cost: number; createdAt: number; createdAtIso?: string; unit?: string | null } | null
): ResolvedLatestCost {
    const ccmCost = ccmEntry && ccmEntry.cost > 0 ? Math.round(ccmEntry.cost) : 0;
    const purCost = purEntry && purEntry.cost > 0 ? Math.round(purEntry.cost) : 0;

    if (ccmCost > 0 && ccmEntry?.updatedBy === 'MANUAL_OVERRIDE') {
        return { cost: ccmCost, isPurchaseNewer: false };
    }

    if (ccmCost > 0 && purCost > 0) {
        const ccmTime = ccmEntry?.updatedAt || 0;
        const purTime = purEntry?.createdAt || 0;
        if (ccmTime >= purTime) {
            return { cost: ccmCost, isPurchaseNewer: false };
        }
        const deltaPct = Math.abs(Math.round(((purCost - ccmCost) / ccmCost) * 100));
        if (deltaPct > 20) {
            return { cost: ccmCost, isPurchaseNewer: false };
        }
        return {
            cost: purCost,
            isPurchaseNewer: true,
            purchaseCreatedAtIso: purEntry?.createdAtIso,
            unit: purEntry?.unit
        };
    }

    if (ccmCost > 0) {
        return { cost: ccmCost, isPurchaseNewer: false };
    }

    if (purCost > 0) {
        return {
            cost: purCost,
            isPurchaseNewer: true,
            purchaseCreatedAtIso: purEntry?.createdAtIso,
            unit: purEntry?.unit
        };
    }

    return { cost: 0, isPurchaseNewer: false };
}

export function applyProductUnitConversion(
    rawCost: number,
    productId: string,
    sourceUnit: string | null | undefined,
    targetUnit: string | null | undefined,
    conversions: ProductConversionRow[]
): number {
    if (!rawCost || rawCost <= 0 || !sourceUnit || !targetUnit || sourceUnit === targetUnit) {
        return Math.round(rawCost);
    }
    const convAB = conversions.find(
        c => c.product_id === productId && c.from_unit === sourceUnit && c.to_unit === targetUnit
    );
    if (convAB && Number(convAB.conversion_factor) > 0) {
        return Math.round(rawCost / Number(convAB.conversion_factor));
    }
    const convBA = conversions.find(
        c => c.product_id === productId && c.from_unit === targetUnit && c.to_unit === sourceUnit
    );
    if (convBA && Number(convBA.conversion_factor) > 0) {
        return Math.round(rawCost * Number(convBA.conversion_factor));
    }
    return Math.round(rawCost);
}

export type PricingModelPriceStrategy = 'fixed' | 'at_cost';

/**
 * Escenario 699: Calcula la tarifa al costo para colaboradores (utilidad 0%, sin merma, IVA incluido).
 */
export function computeAtCostEmployeePrice(baseCost: number, ivaRatePct: number): number {
    if (!Number.isFinite(baseCost) || baseCost <= 0) return 0;
    const safeIva = Math.max(0, Number(ivaRatePct) || 0);
    return Math.round(baseCost * (1 + safeIva / 100));
}

export interface ServerResolvedProductCost {
    baseCost: number;
    ivaRate: number;
    atCostPrice: number;
}

/**
 * Escenario 699: Helper compartido en servidor para resolver el costo base canónico
 * (Matriz de Costos vs Compras normalizadas/históricas + conversiones + fallback parent_id)
 * y calcular el precio `at_cost` con IVA incluido.
 */
export async function resolveServerProductsBaseCosts(
    supabaseClient: SupabaseClient,
    productIds: string[]
): Promise<Map<string, ServerResolvedProductCost>> {
    const result = new Map<string, ServerResolvedProductCost>();
    const uniqueIds = Array.from(new Set(productIds.filter(Boolean)));
    if (uniqueIds.length === 0) return result;

    const { data: prodsData, error: prodsErr } = await supabaseClient
        .from('products')
        .select('id, parent_id, unit_of_measure, iva_rate')
        .in('id', uniqueIds);
    if (prodsErr || !prodsData || prodsData.length === 0) return result;

    const allIds = Array.from(
        new Set([
            ...uniqueIds,
            ...prodsData.map((p: { parent_id?: string | null }) => p.parent_id).filter(Boolean) as string[],
        ])
    );

    const [{ data: ccmRows }, { data: phnRows }, { data: purRows }, { data: convRows }] = await Promise.all([
        supabaseClient
            .from('commercial_cost_matrix')
            .select('product_id, manual_cost, updated_at, updated_by, is_active')
            .in('product_id', allIds)
            .eq('is_active', true),
        supabaseClient
            .from('purchase_history_normalized')
            .select('product_id, unit_price, normalized_price, purchase_unit, created_at')
            .in('product_id', allIds)
            .order('created_at', { ascending: false }),
        supabaseClient
            .from('purchases')
            .select('product_id, unit_price, purchase_unit, created_at, is_pre_digital_entry')
            .in('product_id', allIds)
            .order('created_at', { ascending: false }),
        supabaseClient
            .from('product_conversions')
            .select('product_id, from_unit, to_unit, conversion_factor')
            .in('product_id', allIds),
    ]);

    const costMap = new Map<string, { cost: number; updatedAt: number; updatedBy?: string | null }>();
    (ccmRows || []).forEach((c: CostMatrixRow) => {
        if (c.manual_cost && Number(c.manual_cost) > 0) {
            costMap.set(c.product_id, {
                cost: Number(c.manual_cost),
                updatedAt: c.updated_at ? new Date(c.updated_at).getTime() : 0,
                updatedBy: c.updated_by || null,
            });
        }
    });

    const prodUomMap = new Map<string, string | null | undefined>(
        prodsData.map((p: { id: string; unit_of_measure?: string | null }) => [p.id, p.unit_of_measure])
    );
    const purMap = new Map<string, { cost: number; createdAt: number; createdAtIso: string; unit?: string | null }>();
    (phnRows || []).forEach((p: PurchaseHistoryRow) => {
        const normCost = Number(p.normalized_price || p.unit_price || 0);
        if (!purMap.has(p.product_id) && normCost > 0) {
            purMap.set(p.product_id, {
                cost: normCost,
                createdAt: p.created_at ? new Date(p.created_at).getTime() : 0,
                createdAtIso: p.created_at || new Date().toISOString(),
                unit: null,
            });
        }
    });
    (purRows || []).forEach((p: PurchaseHistoryRow) => {
        if (!isSafePurchaseForCost(p, prodUomMap.get(p.product_id))) return;
        if (!purMap.has(p.product_id) && Number(p.unit_price) > 0) {
            purMap.set(p.product_id, {
                cost: Number(p.unit_price),
                createdAt: p.created_at ? new Date(p.created_at).getTime() : 0,
                createdAtIso: p.created_at || new Date().toISOString(),
                unit: p.purchase_unit || null,
            });
        }
    });

    const conversions = (convRows || []) as ProductConversionRow[];

    for (const prod of prodsData as Array<{ id: string; parent_id?: string | null; unit_of_measure?: string | null; iva_rate?: number | null }>) {
        const directResolved = resolveLatestProductCost(costMap.get(prod.id), purMap.get(prod.id));
        let baseCost = directResolved.cost;
        if (baseCost > 0 && directResolved.unit) {
            baseCost = applyProductUnitConversion(baseCost, prod.id, directResolved.unit, prod.unit_of_measure, conversions);
        } else if ((!baseCost || baseCost <= 0) && prod.parent_id) {
            const parentResolved = resolveLatestProductCost(costMap.get(prod.parent_id), purMap.get(prod.parent_id));
            if (parentResolved.cost > 0) {
                baseCost = applyProductUnitConversion(parentResolved.cost, prod.id, parentResolved.unit, prod.unit_of_measure, conversions);
            }
        }

        const ivaRate = Number(prod.iva_rate) || 0;
        const atCostPrice = computeAtCostEmployeePrice(baseCost, ivaRate);
        result.set(prod.id, { baseCost: baseCost > 0 ? baseCost : 0, ivaRate, atCostPrice });
    }

    return result;
}

export interface MinimalProfile {
    id?: string;
    role?: string;
    profile_type?: string;
    pricing_model_id?: string | null;
    parent_id?: string | null;
    parent?: {
        pricing_model_id?: string | null;
    } | null;
    company_name?: string | null;
}

/**
 * Checks if a profile belongs to an institutional B2B client.
 */
export function isB2BProfile(profile?: MinimalProfile | null): boolean {
    if (!profile) return false;
    if (profile.role === 'b2b_client') return true;
    if (profile.profile_type === 'b2b') return true;
    return false;
}

/**
 * Resolves the effective pricing model ID for a client profile based on business hierarchy:
 * 1. Explicitly assigned pricing_model_id (own or matrix parent)
 * 2. If B2B client without specific model -> General Institucional (d90a91e5-827c-473d-9d4f-3e28c7c91e15)
 * 3. Default B2C / Guest / Internal Staff -> Clientes Hogar (f7043ca1-94d5-4d25-bd10-fbf30ce120ee)
 */
export function resolvePricingModelId(profile?: MinimalProfile | null): string {
    if (!profile) {
        return CLIENTES_HOGAR_ID;
    }

    // 1. Check direct assigned pricing_model_id or parent pricing_model_id
    const assignedModel = profile.pricing_model_id || profile.parent?.pricing_model_id;
    if (assignedModel) {
        return assignedModel;
    }

    // 2. Check if user is B2C specifically or internal staff without explicit assignment
    if (profile.role === 'b2c_client' || ['admin', 'sys_admin', 'employee', 'commercial', 'sales'].includes(profile.role || '')) {
        return CLIENTES_HOGAR_ID;
    }

    // 3. If B2B client or company, default automatically to General Institucional
    if (isB2BProfile(profile) || Boolean(profile.company_name)) {
        return GENERAL_INSTITUCIONAL_ID;
    }

    // Default fallback
    return CLIENTES_HOGAR_ID;
}

export interface PricingSyncResult {
    success: boolean;
    hogarPrice?: number;
    error?: string;
    updatesCount?: number;
}

/**
 * Recalculates prices for a single product across all active pricing models
 * based on the authorized base cost from commercial_cost_matrix (or explicit cost),
 * applies margin adjustments from pricing_rules (or base_margin_percent),
 * applies IVA and Colombian commercial 50-multiple rounding,
 * updates pricing_model_prices, mirrors the cost into commercial_overrides for DB triggers,
 * updates pricing_model_prices, and mirrors the cost into commercial_overrides for DB triggers.
 */
export async function recalculateAndSyncProductPrices(
    supabaseClient: SupabaseClient,
    productId: string,
    explicitCost?: number | null
): Promise<PricingSyncResult> {
    try {
        const { data: prod, error: pErr } = await supabaseClient
            .from('products')
            .select('id, name, iva_rate, theoretical_shrinkage_pct, parent_id, unit_of_measure')
            .eq('id', productId)
            .single();

        if (pErr || !prod) {
            return { success: false, error: pErr?.message || 'Product not found' };
        }

        let baseCost = explicitCost;
        if (baseCost === undefined || baseCost === null || baseCost <= 0) {
            const resolveForTarget = async (targetId: string) => {
                const [{ data: ccm }, { data: purRows }, { data: rawPurRows }] = await Promise.all([
                    supabaseClient
                        .from('commercial_cost_matrix')
                        .select('manual_cost, updated_at, updated_by')
                        .eq('product_id', targetId)
                        .eq('is_active', true)
                        .maybeSingle(),
                    supabaseClient
                        .from('purchase_history_normalized')
                        .select('id, unit_price, normalized_price, purchase_unit, created_at')
                        .eq('product_id', targetId)
                        .order('created_at', { ascending: false })
                        .limit(5),
                    supabaseClient
                        .from('purchases')
                        .select('id, unit_price, purchase_unit, created_at, is_pre_digital_entry')
                        .eq('product_id', targetId)
                        .order('created_at', { ascending: false })
                        .limit(5)
                ]);

                const ccmEntry = ccm?.manual_cost && Number(ccm.manual_cost) > 0
                    ? {
                        cost: Number(ccm.manual_cost),
                        updatedAt: ccm.updated_at ? new Date(ccm.updated_at).getTime() : 0,
                        updatedBy: ccm.updated_by
                    }
                    : null;

                const preDigitalIds = new Set(
                    (rawPurRows || [])
                        .filter((r: any) => r.is_pre_digital_entry === true && r.id)
                        .map((r: any) => r.id)
                );
                const safePhn = (purRows || []).find((r: any) => {
                    const price = Number(r.normalized_price || r.unit_price || 0);
                    return price > 0 && (!r.id || !preDigitalIds.has(r.id));
                });
                const safeRaw = (rawPurRows || []).find((r: any) => {
                    const price = Number(r.unit_price || 0);
                    return price > 0 && isSafePurchaseForCost(r, prod.unit_of_measure);
                });

                const phnPrice = safePhn ? Number(safePhn.normalized_price || safePhn.unit_price || 0) : 0;
                const rawPrice = safeRaw ? Number(safeRaw.unit_price || 0) : 0;
                const purEntry = phnPrice > 0
                    ? {
                        cost: phnPrice,
                        createdAt: safePhn.created_at ? new Date(safePhn.created_at).getTime() : 0,
                        createdAtIso: safePhn.created_at || undefined,
                        unit: null
                    }
                    : (rawPrice > 0
                        ? {
                            cost: rawPrice,
                            createdAt: safeRaw.created_at ? new Date(safeRaw.created_at).getTime() : 0,
                            createdAtIso: safeRaw.created_at || undefined,
                            unit: safeRaw.purchase_unit || null
                        }
                        : null);

                return resolveLatestProductCost(ccmEntry, purEntry);
            };

            const directResolved = await resolveForTarget(productId);
            if (directResolved.cost > 0) {
                baseCost = directResolved.cost;
            } else if (prod.parent_id) {
                const parentResolved = await resolveForTarget(prod.parent_id);
                if (parentResolved.cost > 0) {
                    const { data: convData } = await supabaseClient
                        .from('product_conversions')
                        .select('product_id, from_unit, to_unit, conversion_factor')
                        .eq('product_id', productId);
                    baseCost = applyProductUnitConversion(
                        parentResolved.cost,
                        productId,
                        parentResolved.unit,
                        prod.unit_of_measure,
                        (convData || []) as ProductConversionRow[]
                    );
                }
            }
        }

        if (!baseCost || baseCost <= 0) {
            return { success: false, error: 'No valid cost available for recalculation' };
        }

        // Factor de Merma Teórica: Costo Neto = Costo Base / (1 - Merma%)
        const shrinkagePct = Math.min(Math.max(Number(prod.theoretical_shrinkage_pct) || 0, 0), 90);
        const effectiveCost = shrinkagePct > 0 
            ? baseCost / (1 - (shrinkagePct / 100))
            : baseCost;

        // Mirror to commercial_overrides so any Postgres triggers also see this authorized cost
        try {
            await supabaseClient.from('commercial_overrides').upsert({
                product_id: productId,
                manual_cost: baseCost,
                expires_at: null,
                updated_by: 'DELTA-DYNAMIC-SYNC'
            }, { onConflict: 'product_id' });
        } catch (coErr) {
            console.warn('commercial_overrides upsert notice:', coErr);
        }

        const modelsRes = await supabaseClient
            .from('pricing_models')
            .select('id, name, base_margin_percent, is_base_model, pricing_mode');

        let models: any[] | null = modelsRes.data;
        let mErr: any = modelsRes.error;
        if (mErr && mErr.code === '42703') {
            const fbModels = await supabaseClient
                .from('pricing_models')
                .select('id, name, base_margin_percent, is_base_model');
            models = fbModels.data;
            mErr = fbModels.error;
        }

        if (mErr || !models || models.length === 0) {
            return { success: false, error: mErr?.message || 'No pricing models found' };
        }

        const { data: rules } = await supabaseClient
            .from('pricing_rules')
            .select('model_id, margin_adjustment')
            .eq('product_id', productId);

        const rulesMap = new Map<string, number>();
        ((rules || []) as PricingRuleRow[]).forEach((r: PricingRuleRow) => {
            rulesMap.set(r.model_id, Number(r.margin_adjustment));
        });

        const rawBaseRuleMargin = rulesMap.get(GENERAL_INSTITUCIONAL_ID);
        const effectiveBaseMargin = (rawBaseRuleMargin !== undefined && rawBaseRuleMargin > 0)
            ? rawBaseRuleMargin
            : DEFAULT_INSTITUTIONAL_MARGIN_PCT;

        const ivaRate = (Number(prod.iva_rate) || 0) / 100;
        let hogarFinalPrice: number | undefined;

        const pmpUpdates: Array<{ model_id: string; product_id: string; price: number; updated_at: string }> = [];

        models.forEach((m: { id: string; name: string; base_margin_percent: number; pricing_mode?: string }) => {
            // Escenario 544: Blindaje anti-sobrescritura para listas de precio manuales fijas (ej. Lista Colaboradores & Segundas)
            if (m.pricing_mode === 'manual_fixed' || m.name === 'Lista Colaboradores & Segundas') {
                return;
            }
            const explicitRuleMargin = rulesMap.get(m.id);
            const isZeroMarginCorporate = m.id === FAMILIA_CORTES_CORPORATIVO_ID;
            let marginPct: number;

            if (isZeroMarginCorporate) {
                marginPct = explicitRuleMargin !== undefined ? explicitRuleMargin : 0;
            } else if (m.id === GENERAL_INSTITUCIONAL_ID) {
                marginPct = effectiveBaseMargin;
            } else if (explicitRuleMargin !== undefined && explicitRuleMargin > 0) {
                marginPct = explicitRuleMargin;
            } else {
                // Cascading delta from General Institucional baseline (SDD §7.11.A)
                marginPct = effectiveBaseMargin + (Number(m.base_margin_percent) || 0);
            }

            // SPEC.md Secc. 7.3.A: Fórmula Canónica Margen/Utilidad sobre Costo Efectivo (Markup Multiplicador)
            const priceBeforeTax = effectiveCost * (1 + (marginPct || 0) / 100);
            // SPEC.md Secc. 7.3.B: Redondeo Comercial Colombiano a múltiplos superiores de $50 COP
            const roundedPriceBeforeTax = Math.ceil(priceBeforeTax / 50) * 50;

            let finalPrice = roundedPriceBeforeTax;
            if (m.id === CLIENTES_HOGAR_ID) {
                // Para consumidor final B2C, la regulación exige precio de góndola con IVA incluido
                const priceWithTax = priceBeforeTax * (1 + ivaRate);
                finalPrice = Math.ceil(priceWithTax / 50) * 50;
                hogarFinalPrice = finalPrice;
            }

            pmpUpdates.push({
                model_id: m.id,
                product_id: productId,
                price: finalPrice,
                updated_at: new Date().toISOString()
            });
        });

        if (pmpUpdates.length > 0) {
            const { error: pmpErr } = await supabaseClient
                .from('pricing_model_prices')
                .upsert(pmpUpdates, { onConflict: 'model_id,product_id' });
            if (pmpErr) console.error('PMP Upsert error:', pmpErr);
        }

        // Escenario 699: En modelos manual_fixed, actualizar únicamente filas marcadas como 'at_cost'
        // usando batch separado homogéneo para PostgREST (sin tocar filas 'fixed').
        const manualFixedIds = models
            .filter((m: { id: string; name: string; pricing_mode?: string }) =>
                m.pricing_mode === 'manual_fixed' || m.name === 'Lista Colaboradores & Segundas'
            )
            .map((m: { id: string }) => m.id);

        if (manualFixedIds.length > 0) {
            const atCostPrice = computeAtCostEmployeePrice(baseCost, Number(prod.iva_rate) || 0);
            if (atCostPrice > 0) {
                const { data: atCostRows, error: acErr } = await supabaseClient
                    .from('pricing_model_prices')
                    .select('model_id, product_id')
                    .in('model_id', manualFixedIds)
                    .eq('product_id', productId)
                    .eq('pricing_strategy', 'at_cost');

                if (!acErr && atCostRows && atCostRows.length > 0) {
                    const nowIso = new Date().toISOString();
                    const pmpAtCostUpdates = atCostRows.map((row: { model_id: string; product_id: string }) => ({
                        model_id: row.model_id,
                        product_id: row.product_id,
                        price: atCostPrice,
                        pricing_strategy: 'at_cost' as const,
                        updated_at: nowIso,
                    }));
                    const { error: acUpsertErr } = await supabaseClient
                        .from('pricing_model_prices')
                        .upsert(pmpAtCostUpdates, { onConflict: 'model_id,product_id' });
                    if (acUpsertErr) console.error('PMP at_cost Upsert error:', acUpsertErr);
                }
            }
        }

        // SPEC.md §7.2: Se suprime la actualización del campo legado products.base_price.
        // La fuente de verdad canónica para Clientes Hogar y todos los modelos reside exclusivamente en pricing_model_prices.

        return { success: true, hogarPrice: hogarFinalPrice, updatesCount: pmpUpdates.length };
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        return { success: false, error: message };
    }
}

interface FetchAllOptions {
    eq?: [string, string | number | boolean];
    orderBy?: { column: string; ascending: boolean };
}

async function fetchAllRows<T = Record<string, unknown>>(
    supabaseClient: SupabaseClient,
    table: string,
    selectFields: string,
    options?: FetchAllOptions
): Promise<T[]> {
    let allData: T[] = [];
    let page = 0;
    const pageSize = 1000;
    while (true) {
        let query = supabaseClient.from(table).select(selectFields);
        if (options?.eq) {
            query = query.eq(options.eq[0], options.eq[1]);
        }
        if (options?.orderBy) {
            query = query.order(options.orderBy.column, { ascending: options.orderBy.ascending });
        }
        const { data, error } = await query.range(page * pageSize, (page + 1) * pageSize - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        allData = allData.concat(data as unknown as T[]);
        if (data.length < pageSize) break;
        page++;
    }
    return allData;
}

export interface BatchPricingSyncOptions {
    isMidnightCron?: boolean;
    freezeDailyCost?: boolean;
}

interface PricingModelRow {
    id: string;
    name: string;
    base_margin_percent: number;
    is_base_model?: boolean | null;
    b2c_autosync_enabled?: boolean | null;
    autosync_days?: number[] | null;
}

/**
 * Batch recalculate and sync prices for multiple products (or all active products).
 */
export async function batchRecalculateAndSyncPrices(
    supabaseClient: SupabaseClient,
    targetProductIds?: string[],
    options?: BatchPricingSyncOptions
): Promise<{ success: boolean; processed: number; modelsUpdated?: number; frozenCostsCount?: number; error?: string }> {
    try {
        let prods: PricingProductRow[];
        if (targetProductIds && targetProductIds.length > 0) {
            prods = [];
            for (let i = 0; i < targetProductIds.length; i += 100) {
                const idChunk = targetProductIds.slice(i, i + 100);
                const { data, error } = await supabaseClient
                    .from('products')
                    .select('id, name, iva_rate, theoretical_shrinkage_pct, parent_id, unit_of_measure')
                    .eq('is_active', true)
                    .in('id', idChunk);
                if (error) throw error;
                if (data) prods.push(...(data as PricingProductRow[]));
            }
        } else {
            prods = await fetchAllRows<PricingProductRow>(supabaseClient, 'products', 'id, name, iva_rate, theoretical_shrinkage_pct, parent_id, unit_of_measure', { eq: ['is_active', true] });
        }

        if (!prods || prods.length === 0) {
            return { success: false, processed: 0, error: 'No products found' };
        }

        const rawModelsRes = await supabaseClient
            .from('pricing_models')
            .select('id, name, base_margin_percent, is_base_model, b2c_autosync_enabled, autosync_days, pricing_mode');

        let rawModels: any[] | null = rawModelsRes.data;
        if (rawModelsRes.error && rawModelsRes.error.code === '42703') {
            const fbRaw = await supabaseClient
                .from('pricing_models')
                .select('id, name, base_margin_percent, is_base_model, b2c_autosync_enabled, autosync_days');
            rawModels = fbRaw.data;
        }

        if (!rawModels || rawModels.length === 0) {
            return { success: false, processed: 0, error: 'No pricing models found' };
        }

        // Si se ejecuta desde el Cron de Medianoche, respetar el switch Activo/Inactivo y el día actual en Bogotá (0=Dom ... 6=Sáb)
        const bogotaNowStr = new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' });
        const bogotaDayOfWeek = new Date(bogotaNowStr).getDay();

        const manualFixedModels = (rawModels as Array<PricingModelRow & { pricing_mode?: string }>).filter(
            (m) => m.pricing_mode === 'manual_fixed' || m.name === 'Lista Colaboradores & Segundas'
        );
        const manualFixedModelIds = manualFixedModels.map((m) => m.id);
        const atCostByProduct = new Map<string, string[]>();
        if (manualFixedModelIds.length > 0) {
            const { data: acRows, error: acErr } = await supabaseClient
                .from('pricing_model_prices')
                .select('model_id, product_id')
                .in('model_id', manualFixedModelIds)
                .eq('pricing_strategy', 'at_cost');
            if (!acErr && acRows) {
                acRows.forEach((r: { model_id: string; product_id: string }) => {
                    const list = atCostByProduct.get(r.product_id) || [];
                    list.push(r.model_id);
                    atCostByProduct.set(r.product_id, list);
                });
            }
        }

        const models = (rawModels as Array<PricingModelRow & { pricing_mode?: string }>).filter((m) => {
            // Escenario 544: Jamás recalcular ni sobrescribir listas con pricing_mode = 'manual_fixed'
            if (m.pricing_mode === 'manual_fixed' || m.name === 'Lista Colaboradores & Segundas') return false;
            if (!options?.isMidnightCron) return true;
            if (m.b2c_autosync_enabled === false) return false;
            const days = Array.isArray(m.autosync_days) ? m.autosync_days : [0, 1, 2, 3, 4, 5, 6];
            return days.includes(bogotaDayOfWeek);
        });

        // Fetch cost matrix with pagination (including updated_at and updated_by for chronological precedence & MANUAL_OVERRIDE)
        const ccmList = await fetchAllRows<CostMatrixRow>(supabaseClient, 'commercial_cost_matrix', 'product_id, manual_cost, updated_at, updated_by', { eq: ['is_active', true] });

        const costMap = new Map<string, { cost: number; updatedAt: number; updatedBy?: string | null }>();
        (ccmList || []).forEach((c: CostMatrixRow) => {
            if (c.manual_cost && Number(c.manual_cost) > 0) {
                costMap.set(c.product_id, {
                    cost: Number(c.manual_cost),
                    updatedAt: c.updated_at ? new Date(c.updated_at).getTime() : 0,
                    updatedBy: c.updated_by || null
                });
            }
        });

        // Fetch latest purchases for chronological comparison / fallback across purchase_history_normalized and purchases
        const [phnList, rawPurList, conversionsList] = await Promise.all([
            fetchAllRows<PurchaseHistoryRow>(
                supabaseClient,
                'purchase_history_normalized',
                'id, product_id, unit_price, normalized_price, purchase_unit, created_at',
                { orderBy: { column: 'created_at', ascending: false } }
            ),
            fetchAllRows<PurchaseHistoryRow>(
                supabaseClient,
                'purchases',
                'id, product_id, unit_price, purchase_unit, created_at, is_pre_digital_entry',
                { orderBy: { column: 'created_at', ascending: false } }
            ),
            fetchAllRows<ProductConversionRow>(
                supabaseClient,
                'product_conversions',
                'product_id, from_unit, to_unit, conversion_factor'
            )
        ]);

        const preDigitalIds = new Set(
            (rawPurList || [])
                .filter((p: PurchaseHistoryRow) => p.is_pre_digital_entry === true && p.id)
                .map((p: PurchaseHistoryRow) => p.id as string)
        );
        const prodUomMap = new Map<string, string | null | undefined>(
            (prods || []).map((p: PricingProductRow) => [p.id, p.unit_of_measure])
        );

        const purchaseMap = new Map<string, { cost: number; createdAt: number; createdAtIso: string; unit?: string | null }>();
        (phnList || []).forEach((p: PurchaseHistoryRow) => {
            const normCost = Number(p.normalized_price || p.unit_price || 0);
            if (p.id && preDigitalIds.has(p.id)) return;
            if (!purchaseMap.has(p.product_id) && normCost > 0) {
                purchaseMap.set(p.product_id, {
                    cost: normCost,
                    createdAt: p.created_at ? new Date(p.created_at).getTime() : 0,
                    createdAtIso: p.created_at || new Date().toISOString(),
                    unit: null
                });
            }
        });
        (rawPurList || []).forEach((p: PurchaseHistoryRow) => {
            if (!isSafePurchaseForCost(p, prodUomMap.get(p.product_id))) return;
            if (!purchaseMap.has(p.product_id) && Number(p.unit_price) > 0) {
                purchaseMap.set(p.product_id, {
                    cost: Number(p.unit_price),
                    createdAt: p.created_at ? new Date(p.created_at).getTime() : 0,
                    createdAtIso: p.created_at || new Date().toISOString(),
                    unit: p.purchase_unit || null
                });
            }
        });

        // Fetch all pricing rules with pagination
        const rules = await fetchAllRows<PricingRuleRow>(supabaseClient, 'pricing_rules', 'model_id, product_id, margin_adjustment');

        const rulesMap = new Map<string, number>();
        (rules || []).forEach((r: PricingRuleRow) => {
            rulesMap.set(`${r.model_id}:${r.product_id}`, Number(r.margin_adjustment));
        });

        const pmpBatch: Array<{ model_id: string; product_id: string; price: number; updated_at: string }> = [];
        const pmpAtCostBatch: Array<{ model_id: string; product_id: string; price: number; pricing_strategy: 'at_cost'; updated_at: string }> = [];
        const overridesBatch: Array<{ product_id: string; manual_cost: number; expires_at: null; updated_by: string }> = [];
        const ccmFreezeBatch: Array<{ product_id: string; manual_cost: number; updated_at: string; updated_by: string; is_active: boolean }> = [];

        let processed = 0;
        const shouldFreeze = Boolean(options?.isMidnightCron || options?.freezeDailyCost);

        for (const prod of prods) {
            const ccmEntry = costMap.get(prod.id);
            const purEntry = purchaseMap.get(prod.id);
            const directResolved = resolveLatestProductCost(ccmEntry, purEntry);

            let baseCost = directResolved.cost;
            let isPurchaseNewer = directResolved.isPurchaseNewer;

            if (baseCost > 0 && directResolved.unit) {
                baseCost = applyProductUnitConversion(
                    baseCost,
                    prod.id,
                    directResolved.unit,
                    prod.unit_of_measure,
                    conversionsList || []
                );
            } else if ((!baseCost || baseCost <= 0) && prod.parent_id) {
                const parentResolved = resolveLatestProductCost(
                    costMap.get(prod.parent_id),
                    purchaseMap.get(prod.parent_id)
                );
                if (parentResolved.cost > 0) {
                    baseCost = applyProductUnitConversion(
                        parentResolved.cost,
                        prod.id,
                        parentResolved.unit,
                        prod.unit_of_measure,
                        conversionsList || []
                    );
                }
            }
            if (!baseCost || baseCost <= 0) continue;

            // En el cierre de medianoche (o cuando se pide congelar), si la última compra del día es más reciente
            // (o no existía fila en commercial_cost_matrix), congelamos ese último costo capturado en commercial_cost_matrix
            if (shouldFreeze && (isPurchaseNewer || !ccmEntry)) {
                ccmFreezeBatch.push({
                    product_id: prod.id,
                    manual_cost: baseCost,
                    updated_at: purEntry?.createdAtIso || new Date().toISOString(),
                    updated_by: 'MIDNIGHT-CRON-FREEZE',
                    is_active: true
                });
            }

            overridesBatch.push({
                product_id: prod.id,
                manual_cost: baseCost,
                expires_at: null,
                updated_by: shouldFreeze ? 'MIDNIGHT-CRON-FREEZE' : 'DELTA-BATCH-SYNC'
            });

            // Factor de Merma Teórica: Costo Neto = Costo Base / (1 - Merma%)
            const shrinkagePct = Math.min(Math.max(Number(prod.theoretical_shrinkage_pct) || 0, 0), 90);
            const effectiveCost = shrinkagePct > 0 
                ? baseCost / (1 - (shrinkagePct / 100))
                : baseCost;

            const ivaRate = (Number(prod.iva_rate) || 0) / 100;
            const rawBaseRuleMargin = rulesMap.get(`${GENERAL_INSTITUCIONAL_ID}:${prod.id}`);
            const effectiveBaseMargin = (rawBaseRuleMargin !== undefined && rawBaseRuleMargin > 0)
                ? rawBaseRuleMargin
                : DEFAULT_INSTITUTIONAL_MARGIN_PCT;

            for (const m of models) {
                const explicitRuleMargin = rulesMap.get(`${m.id}:${prod.id}`);
                const isZeroMarginCorporate = m.id === FAMILIA_CORTES_CORPORATIVO_ID;
                let marginPct: number;

                if (isZeroMarginCorporate) {
                    marginPct = explicitRuleMargin !== undefined ? explicitRuleMargin : 0;
                } else if (m.id === GENERAL_INSTITUCIONAL_ID) {
                    marginPct = effectiveBaseMargin;
                } else if (explicitRuleMargin !== undefined && explicitRuleMargin > 0) {
                    marginPct = explicitRuleMargin;
                } else {
                    // Cascading delta from General Institucional baseline (SDD §7.11.A)
                    marginPct = effectiveBaseMargin + (Number(m.base_margin_percent) || 0);
                }

                // SPEC.md Secc. 7.3.A: Fórmula Canónica Margen/Utilidad sobre Costo Efectivo (Markup Multiplicador)
                const priceBeforeTax = effectiveCost * (1 + (marginPct || 0) / 100);
                // SPEC.md Secc. 7.3.B: Redondeo Comercial Colombiano a múltiplos superiores de $50 COP
                const roundedPriceBeforeTax = Math.ceil(priceBeforeTax / 50) * 50;

                let finalPrice = roundedPriceBeforeTax;
                if (m.id === CLIENTES_HOGAR_ID) {
                    const priceWithTax = priceBeforeTax * (1 + ivaRate);
                    finalPrice = Math.ceil(priceWithTax / 50) * 50;
                }

                pmpBatch.push({
                    model_id: m.id,
                    product_id: prod.id,
                    price: finalPrice,
                    updated_at: new Date().toISOString()
                });
            }

            // Escenario 699: Sincronizar filas 'at_cost' en modelos manual_fixed (incluso en isMidnightCron)
            const targetManualModelIds = atCostByProduct.get(prod.id);
            if (targetManualModelIds && targetManualModelIds.length > 0) {
                const atCostPrice = computeAtCostEmployeePrice(baseCost, Number(prod.iva_rate) || 0);
                if (atCostPrice > 0) {
                    const nowIso = new Date().toISOString();
                    for (const manualModelId of targetManualModelIds) {
                        pmpAtCostBatch.push({
                            model_id: manualModelId,
                            product_id: prod.id,
                            price: atCostPrice,
                            pricing_strategy: 'at_cost',
                            updated_at: nowIso,
                        });
                    }
                }
            }

            processed++;
        }

        // Upsert frozen daily costs into commercial_cost_matrix in chunks of 250
        for (let i = 0; i < ccmFreezeBatch.length; i += 250) {
            const chunk = ccmFreezeBatch.slice(i, i + 250);
            try {
                await supabaseClient.from('commercial_cost_matrix').upsert(chunk, { onConflict: 'product_id' });
            } catch (ccmChunkErr) {
                console.warn('commercial_cost_matrix freeze chunk notice:', ccmChunkErr);
            }
        }

        // Upsert overrides in chunks of 250
        for (let i = 0; i < overridesBatch.length; i += 250) {
            const chunk = overridesBatch.slice(i, i + 250);
            try {
                await supabaseClient.from('commercial_overrides').upsert(chunk, { onConflict: 'product_id' });
            } catch (coChunkErr) {
                console.warn('commercial_overrides batch chunk notice:', coChunkErr);
            }
        }

        // Upsert PMP in chunks of 250
        for (let i = 0; i < pmpBatch.length; i += 250) {
            const chunk = pmpBatch.slice(i, i + 250);
            const { error: pmpUpsertErr } = await supabaseClient
                .from('pricing_model_prices')
                .upsert(chunk, { onConflict: 'model_id,product_id' });
            if (pmpUpsertErr) throw pmpUpsertErr;
        }

        // Escenario 699: Upsert separado homogéneo para filas 'at_cost' de modelos manual_fixed
        for (let i = 0; i < pmpAtCostBatch.length; i += 250) {
            const chunk = pmpAtCostBatch.slice(i, i + 250);
            const { error: pmpAtCostErr } = await supabaseClient
                .from('pricing_model_prices')
                .upsert(chunk, { onConflict: 'model_id,product_id' });
            if (pmpAtCostErr) throw pmpAtCostErr;
        }

        // SPEC.md §7.2: Supresión total de escritura a products.base_price en sincronización masiva.

        return {
            success: true,
            processed,
            modelsUpdated: models.length,
            frozenCostsCount: ccmFreezeBatch.length
        };
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown batch error';
        return { success: false, processed: 0, error: message };
    }
}

export interface BlindCountMetaPayload {
    counted_quantity?: number | string | null;
    countedQty?: number | string | null;
    previous_quantity?: number | string | null;
    diff_quantity?: number | string | null;
    cell_name?: string | null;
    operator?: string | null;
}

/**
 * Extrae de manera determinista la cantidad física contada desde `inventory_movements.notes`.
 * Prioriza el bloque estructurado `[BLIND_COUNT_META: {...}]` (soportando llaves anidadas en strings)
 * y conserva la expresión regular `/Contado:\s*([0-9]+(?:[.,][0-9]+)?)/i` como fallback histórico
 * (SDD §4 DEUDA TÉCNICA 19 / Escenario 338.2 — DT-04).
 */
export function parseBlindCountQuantity(notes?: string | null): number | null {
    if (!notes || typeof notes !== 'string') return null;

    const marker = '[BLIND_COUNT_META:';
    const startIdx = notes.indexOf(marker);
    if (startIdx !== -1) {
        const jsonStart = notes.indexOf('{', startIdx + marker.length);
        if (jsonStart !== -1) {
            let depth = 0;
            let inString = false;
            let isEscaped = false;
            let jsonEnd = -1;

            for (let i = jsonStart; i < notes.length; i++) {
                const ch = notes[i];
                if (isEscaped) {
                    isEscaped = false;
                    continue;
                }
                if (ch === '\\' && inString) {
                    isEscaped = true;
                    continue;
                }
                if (ch === '"') {
                    inString = !inString;
                    continue;
                }
                if (!inString) {
                    if (ch === '{') depth++;
                    else if (ch === '}') {
                        depth--;
                        if (depth === 0) {
                            jsonEnd = i;
                            break;
                        }
                    }
                }
            }

            if (jsonEnd !== -1) {
                try {
                    const parsed = JSON.parse(notes.slice(jsonStart, jsonEnd + 1)) as BlindCountMetaPayload;
                    const rawCandidate = parsed?.counted_quantity !== undefined && parsed?.counted_quantity !== null
                        ? parsed.counted_quantity
                        : parsed?.countedQty;
                    if (rawCandidate !== undefined && rawCandidate !== null && String(rawCandidate).trim() !== '') {
                        const num = Number(rawCandidate);
                        if (Number.isFinite(num)) {
                            return num;
                        }
                    }
                } catch {
                    // Fallback to historical regex below if JSON block is malformed
                }
            }
        }
    }

    const match = notes.match(/Contado:\s*([0-9]+(?:[.,][0-9]+)?)/i);
    if (match && match[1]) {
        const val = parseFloat(match[1].replace(',', '.'));
        if (Number.isFinite(val)) return val;
    }

    return null;
}


