import { createClient } from '@supabase/supabase-js';
import { diffBogotaDays } from '@/lib/dateUtils';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';

export async function resolveAgreementPricingServer(clientId: string | null, deliveryDate: string, clientType: string, orderDate?: string | null): Promise<{ status: number; data: any }> {

const GENERAL_INSTITUCIONAL_ID = 'd90a91e5-827c-473d-9d4f-3e28c7c91e15';
const CLIENTES_HOGAR_ID = 'f7043ca1-94d5-4d25-bd10-fbf30ce120ee';

// In-memory cache for General Institucional & Clientes Hogar prices to avoid downloading thousands of rows on every request
let cachedGeneralPrices: { map: Record<string, number>; timestamp: number } | null = null;
let cachedHogarPrices: { map: Record<string, number>; timestamp: number } | null = null;
const CACHE_TTL_MS = 120_000; // 2 minutes

function getSupabase() {
    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
    return createClient(supabaseUrl, serviceKey);
}

async function getGeneralInstitutionalPrices(supabase: any): Promise<Record<string, number>> {
    const now = Date.now();
    if (cachedGeneralPrices && (now - cachedGeneralPrices.timestamp < CACHE_TTL_MS)) {
        return cachedGeneralPrices.map;
    }

    const [genPricesRes, prodsRes, costRes, rulesRes] = await Promise.all([
        supabase.from('pricing_model_prices').select('product_id, price').eq('model_id', GENERAL_INSTITUCIONAL_ID),
        supabase.from('products').select('id, theoretical_shrinkage_pct').eq('is_active', true),
        supabase.from('commercial_cost_matrix').select('product_id, manual_cost').eq('is_active', true),
        supabase.from('pricing_rules').select('product_id, margin_adjustment').eq('model_id', GENERAL_INSTITUCIONAL_ID)
    ]);

    const map: Record<string, number> = {};
    (genPricesRes.data || []).forEach((p: any) => {
        if (p.product_id && p.price !== null && Number(p.price) > 0) {
            map[p.product_id] = Number(p.price);
        }
    });

    const costMap = new Map<string, number>();
    (costRes.data || []).forEach((c: any) => {
        if (Number(c.manual_cost) > 0) costMap.set(c.product_id, Number(c.manual_cost));
    });

    const ruleMap = new Map<string, number>();
    (rulesRes.data || []).forEach((r: any) => {
        if (r.margin_adjustment !== null && r.margin_adjustment !== undefined) {
            ruleMap.set(r.product_id, Number(r.margin_adjustment));
        }
    });

    (prodsRes.data || []).forEach((prod: any) => {
        if (!map[prod.id] || map[prod.id] <= 0) {
            const realCost = costMap.get(prod.id) || 0;
            const ruleMargin = ruleMap.has(prod.id) ? (ruleMap.get(prod.id) as number) : 35;
            const shrinkagePct = Math.min(Math.max(Number(prod.theoretical_shrinkage_pct) || 0, 0), 90);
            const effectiveCost = shrinkagePct > 0 ? realCost / (1 - shrinkagePct / 100) : realCost;
            const computed = effectiveCost > 0
                ? Math.ceil((effectiveCost * (1 + ruleMargin / 100)) / 50) * 50
                : 0;
            if (computed > 0) {
                map[prod.id] = computed;
            }
        }
    });

    cachedGeneralPrices = { map, timestamp: now };
    return map;
}

async function getClientesHogarPrices(supabase: any): Promise<Record<string, number>> {
    const now = Date.now();
    if (cachedHogarPrices && (now - cachedHogarPrices.timestamp < CACHE_TTL_MS)) {
        return cachedHogarPrices.map;
    }

    const [hogarPricesRes, genPricesMap] = await Promise.all([
        supabase.from('pricing_model_prices').select('product_id, price').eq('model_id', CLIENTES_HOGAR_ID),
        getGeneralInstitutionalPrices(supabase)
    ]);

    const map: Record<string, number> = {};
    (hogarPricesRes.data || []).forEach((p: any) => {
        if (p.product_id && p.price !== null && Number(p.price) > 0) {
            map[p.product_id] = Number(p.price);
        }
    });

    // Respaldo de seguridad: si un producto del catálogo no está explícito en la lista Hogar, hereda el precio General
    if (genPricesMap) {
        for (const [prodId, gPrice] of Object.entries(genPricesMap)) {
            if (!map[prodId] && Number(gPrice) > 0) {
                map[prodId] = Number(gPrice);
            }
        }
    }

    cachedHogarPrices = { map, timestamp: now };
    return map;
}

    const supabase = getSupabase();
    // Brecha A5: El descuento y la vigencia aplican prioritariamente a la FECHA DEL PEDIDO
    const defaultBogotaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    const checkDate = orderDate ? orderDate.split('T')[0] : (deliveryDate ? deliveryDate.split('T')[0] : defaultBogotaDate);
    
    // Determinación inicial B2C vs B2B
    let isB2C = clientType === 'B2C' || clientType === 'HOGAR';

    if (!clientId) {
        if (isB2C || !clientType || clientType !== 'B2B') {
            const hogarPrices = await getClientesHogarPrices(supabase);
            return { status: 200, data: {
                success: true,
                resolvedModel: { id: CLIENTES_HOGAR_ID, name: 'Clientes Hogar' },
                activeAgreement: null,
                isExpired: false,
                isB2CDefault: true,
                allowOffAgreementPurchases: true,
                contractPrices: hogarPrices,
                agreementProductIds: [],
                customPriceIds: Object.keys(hogarPrices),
                campaignPrices: {}
            } };
        }
        return { status: 200, data: {
            success: true,
            resolvedModel: { id: GENERAL_INSTITUCIONAL_ID, name: 'General Institucional' },
            activeAgreement: null,
            isExpired: false,
            isB2CDefault: false,
            allowOffAgreementPurchases: true,
            contractPrices: {},
            agreementProductIds: [],
            customPriceIds: [],
            campaignPrices: {}
        } };
    }

    try {
        // 1. Fetch current client profile
        const { data: currentProfile } = await supabase
            .from('profiles')
            .select('id, company_name, document_type, pricing_model_id, parent_id, role, payment_days, logistics_data, allow_off_agreement_purchases, override_parent_off_agreement')
            .eq('id', clientId)
            .maybeSingle();

        if (currentProfile?.role === 'b2c_client' || currentProfile?.pricing_model_id === CLIENTES_HOGAR_ID) {
            isB2C = true;
        } else if (currentProfile?.role === 'b2b_client') {
            isB2C = false;
        }
        const isB2B = !isB2C;

        const branchId = currentProfile?.id || clientId;
        const parentId = currentProfile?.parent_id || null;

        // Fetch parent profile in parallel if exists
        let parentProfile: any = null;
        if (parentId) {
            const { data: pData } = await supabase
                .from('profiles')
                .select('id, company_name, document_type, pricing_model_id, parent_id, role, payment_days, logistics_data, allow_off_agreement_purchases, override_parent_off_agreement')
                .eq('id', parentId)
                .maybeSingle();
            parentProfile = pData;
        }

        const isGiftRemission = isGiftRemissionProfile(currentProfile, parentProfile);

        // 2. Off-agreement purchase permissions (matrix inheritance)
        let allowOff = true;
        if (currentProfile) {
            if (currentProfile.override_parent_off_agreement && currentProfile.allow_off_agreement_purchases !== undefined && currentProfile.allow_off_agreement_purchases !== null) {
                allowOff = currentProfile.allow_off_agreement_purchases !== false;
            } else if (parentProfile && parentProfile.allow_off_agreement_purchases !== undefined && parentProfile.allow_off_agreement_purchases !== null) {
                allowOff = parentProfile.allow_off_agreement_purchases !== false;
            } else if (currentProfile.allow_off_agreement_purchases !== undefined && currentProfile.allow_off_agreement_purchases !== null) {
                allowOff = currentProfile.allow_off_agreement_purchases !== false;
            }
        }

        // 3. Agreement Resolution (Canonical Hierarchy: Branch > Matrix > Master Shared)
        const { data: specialModels } = await supabase
            .from('special_agreement_models')
            .select('id, name, master_quote_id, start_date, valid_until');

        const masterModelByQuoteId = new Map<string, any>();
        (specialModels || []).forEach((sm: any) => {
            if (sm.master_quote_id) masterModelByQuoteId.set(sm.master_quote_id, sm);
        });

        const enrichAgreementDates = (ag: any) => {
            if (!ag) return null;
            const mm = masterModelByQuoteId.get(ag.id);
            if (mm) {
                const agEnd = ag.valid_until ? String(ag.valid_until).split('T')[0] : '';
                const mmEnd = mm.valid_until ? String(mm.valid_until).split('T')[0] : '';
                const useMasterModel = Boolean(mmEnd && (!agEnd || mmEnd >= agEnd));
                return {
                    ...ag,
                    start_date: useMasterModel ? (mm.start_date || ag.start_date) : ag.start_date,
                    valid_until: useMasterModel ? mm.valid_until : ag.valid_until,
                    model_snapshot_name: ag.model_snapshot_name || mm.name
                };
            }
            return ag;
        };

        type AgreementLifecycle = 'active' | 'grace_30d' | 'expired_over_30d' | 'future';
        const getAgreementLifecycle = (ag: any): { isExpired: boolean; daysExpired: number; lifecycle: AgreementLifecycle } => {
            if (!ag) return { isExpired: true, daysExpired: 0, lifecycle: 'future' };
            const start = ag.start_date?.split('T')[0];
            const end = ag.valid_until?.split('T')[0];
            if (start && start > checkDate) return { isExpired: true, daysExpired: 0, lifecycle: 'future' };
            if (end && end < checkDate) {
                const daysExpired = Math.max(0, diffBogotaDays(end, checkDate));
                if (daysExpired > 30) {
                    return { isExpired: true, daysExpired, lifecycle: 'expired_over_30d' };
                }
                return { isExpired: true, daysExpired, lifecycle: 'grace_30d' };
            }
            return { isExpired: false, daysExpired: 0, lifecycle: 'active' };
        };
        const isAgreementExpired = (ag: any) => getAgreementLifecycle(ag).isExpired;

        // Candado 3 (Enmienda Escenario 479): 2 Pasadas Globales (Pasada 1: 'agreement' en 1->2->3; Pasada 2: 'expired' en 1->2->3)
        // Impide que un acuerdo viejo 'expired' en Nivel 1 o 2 bloquee una Lista Maestra 'agreement' vigente en Nivel 3.
        const QUOTE_COLS = 'id, client_id, quote_number, model_snapshot_name, status, valid_until, start_date, created_at';
        const clientIds = Array.from(new Set([branchId, parentId].filter(Boolean) as string[]));

        let directQuotes: any[] = [];
        let modelClientRows: any[] = [];
        if (clientIds.length > 0) {
            const [directQuotesRes, modelClientsRes] = await Promise.all([
                supabase
                    .from('quotes')
                    .select(QUOTE_COLS)
                    .in('client_id', clientIds)
                    .in('status', ['agreement', 'expired']),
                supabase
                    .from('special_agreement_model_clients')
                    .select('model_id, client_id')
                    .in('client_id', clientIds),
            ]);
            directQuotes = directQuotesRes.data || [];
            modelClientRows = modelClientsRes.data || [];
        }

        const modelIdsByClient = new Map<string, Set<string>>();
        for (const row of modelClientRows) {
            if (!row?.client_id || !row?.model_id) continue;
            const set = modelIdsByClient.get(row.client_id) || new Set<string>();
            set.add(row.model_id);
            modelIdsByClient.set(row.client_id, set);
        }

        const allMasterQuoteIds = Array.from(
            new Set(
                (specialModels || [])
                    .filter((sm: any) => {
                        if (!sm?.master_quote_id) return false;
                        for (const cid of clientIds) {
                            if (modelIdsByClient.get(cid)?.has(sm.id)) return true;
                        }
                        return false;
                    })
                    .map((sm: any) => sm.master_quote_id as string)
                    .filter(Boolean)
            )
        );

        const masterQuotesById = new Map<string, any>();
        if (allMasterQuoteIds.length > 0) {
            const { data: masterQuotesData } = await supabase
                .from('quotes')
                .select(QUOTE_COLS)
                .in('id', allMasterQuoteIds)
                .in('status', ['agreement', 'expired']);
            (masterQuotesData || []).forEach((mq: any) => {
                if (mq?.id) masterQuotesById.set(mq.id, mq);
            });
        }

        let lazyLegacyPromise: Promise<{ legacyBranchIds: string[]; legacyParentIds: string[]; legacyQuotesById: Map<string, any> }> | null = null;
        const getLegacyFallback = () => {
            if (!lazyLegacyPromise) {
                lazyLegacyPromise = (async () => {
                    const legacyBranchIds: string[] = [];
                    const legacyParentIds: string[] = [];
                    const legacyQuotesById = new Map<string, any>();
                    if (!branchId && !parentId) {
                        return { legacyBranchIds, legacyParentIds, legacyQuotesById };
                    }
                    const { data: sharedSettings } = await supabase
                        .from('app_settings')
                        .select('key, value')
                        .ilike('key', 'agreement_clients:%');
                    if (sharedSettings) {
                        for (const item of sharedSettings) {
                            try {
                                const linkedIds: string[] = JSON.parse(item.value || '[]');
                                const masterId = item.key.replace('agreement_clients:', '').trim();
                                if (!masterId) continue;
                                if (branchId && linkedIds.includes(branchId) && !legacyBranchIds.includes(masterId)) {
                                    legacyBranchIds.push(masterId);
                                } else if (parentId && linkedIds.includes(parentId) && !legacyParentIds.includes(masterId)) {
                                    legacyParentIds.push(masterId);
                                }
                            } catch {
                                // ignore json error
                            }
                        }
                    }
                    const combinedIds = Array.from(new Set([...legacyBranchIds, ...legacyParentIds].filter(Boolean)));
                    if (combinedIds.length > 0) {
                        const { data: legacyQuotes } = await supabase
                            .from('quotes')
                            .select(QUOTE_COLS)
                            .in('id', combinedIds)
                            .in('status', ['agreement', 'expired']);
                        (legacyQuotes || []).forEach((lq: any) => {
                            if (lq?.id) legacyQuotesById.set(lq.id, lq);
                        });
                    }
                    return { legacyBranchIds, legacyParentIds, legacyQuotesById };
                })();
            }
            return lazyLegacyPromise;
        };

        const resolveAgreementByStatus = async (targetStatus: 'agreement' | 'expired') => {
            const pickDirectQuote = (cId: string) => {
                const matches = directQuotes.filter((q: any) => q.client_id === cId && q.status === targetStatus);
                if (matches.length === 0) return null;
                matches.sort((a: any, b: any) => {
                    if (targetStatus === 'expired') {
                        const aVal = a.valid_until ? String(a.valid_until) : '';
                        const bVal = b.valid_until ? String(b.valid_until) : '';
                        if (aVal !== bVal) {
                            if (!aVal) return 1;
                            if (!bVal) return -1;
                            return bVal.localeCompare(aVal);
                        }
                    }
                    const aCreated = a.created_at ? String(a.created_at) : '';
                    const bCreated = b.created_at ? String(b.created_at) : '';
                    return bCreated.localeCompare(aCreated);
                });
                return enrichAgreementDates(matches[0]);
            };

            const pickMasterQuote = (cId: string) => {
                const modelIds = modelIdsByClient.get(cId);
                if (!modelIds || modelIds.size === 0) return null;
                for (const sm of specialModels || []) {
                    if (!modelIds.has(sm.id) || !sm.master_quote_id) continue;
                    const mq = masterQuotesById.get(sm.master_quote_id);
                    if (mq && mq.status === targetStatus) {
                        return enrichAgreementDates(mq);
                    }
                }
                return null;
            };

            // 1. Sede directa Camino 3 (quotes) & 2. Sede directa Camino 2 (special_agreement_model_clients)
            if (branchId) {
                const branchAg = pickDirectQuote(branchId);
                if (branchAg) return branchAg;

                const branchMaster = pickMasterQuote(branchId);
                if (branchMaster) return branchMaster;
            }

            // 3. Casa Matriz Camino 3 (quotes) & 4. Casa Matriz Camino 2 (special_agreement_model_clients)
            if (parentId) {
                const parentAg = pickDirectQuote(parentId);
                if (parentAg) return parentAg;

                const parentMaster = pickMasterQuote(parentId);
                if (parentMaster) return parentMaster;
            }

            // 5. Fallback legacy lazy app_settings (agreement_clients:*), evaluando branchId antes que parentId
            const { legacyBranchIds, legacyParentIds, legacyQuotesById } = await getLegacyFallback();
            for (const masterId of [...legacyBranchIds, ...legacyParentIds]) {
                const lq = legacyQuotesById.get(masterId);
                if (lq && lq.status === targetStatus) {
                    return enrichAgreementDates(lq);
                }
            }

            return null;
        };

        const candidateAgreement = (await resolveAgreementByStatus('agreement')) || (await resolveAgreementByStatus('expired'));
        const isCandidateExpired = candidateAgreement ? isAgreementExpired(candidateAgreement) : false;

        // 4. Validity check against order date (Escenario 479: Gracia 30 días vs > 30 días Remisión $0)
        const candidateLifecycle = candidateAgreement ? getAgreementLifecycle(candidateAgreement) : null;
        const agreementLifecycle: 'active' | 'grace_30d' | 'expired_over_30d' | 'future' | 'none' = candidateLifecycle ? candidateLifecycle.lifecycle : 'none';
        const daysExpired = candidateLifecycle ? candidateLifecycle.daysExpired : 0;
        const isExpiredOver30Days = agreementLifecycle === 'expired_over_30d';
        let expired = candidateAgreement ? isCandidateExpired : false;
        const activeAgreement = (candidateAgreement && !expired) ? candidateAgreement : null;

        // 5. Model Resolution
        let resolvedModel: any = null;
        let b2cFallback = false;

        if (activeAgreement) {
            resolvedModel = {
                id: activeAgreement.id,
                name: activeAgreement.model_snapshot_name || `Acuerdo ${activeAgreement.quote_number}`,
                is_agreement: true,
                quote_number: activeAgreement.quote_number,
                start_date: activeAgreement.start_date,
                valid_until: activeAgreement.valid_until
            };
        } else if (candidateAgreement) {
            // SDD Escenario 312 & 479: Preservar precios en gracia <= 30d; > 30d pasa a Remisión $0
            const baseAgName = candidateAgreement.model_snapshot_name || `Acuerdo ${candidateAgreement.quote_number}`;
            resolvedModel = {
                id: candidateAgreement.id,
                name: isExpiredOver30Days
                    ? `${baseAgName} (Vencido > 30d · Remisión $0)`
                    : (agreementLifecycle === 'grace_30d' ? `${baseAgName} (Gracia ${daysExpired}/30d)` : `${baseAgName} (En transición/Renovación)`),
                is_agreement: true,
                quote_number: candidateAgreement.quote_number,
                start_date: candidateAgreement.start_date,
                valid_until: candidateAgreement.valid_until,
                is_expired: isCandidateExpired,
                days_expired: daysExpired,
                agreement_lifecycle: agreementLifecycle
            };
        } else if (isB2C || isGiftRemission) {
            const modelId = currentProfile?.pricing_model_id || parentProfile?.pricing_model_id || null;
            if (modelId) {
                const { data: pm } = await supabase
                    .from('pricing_models')
                    .select('*')
                    .eq('id', modelId)
                    .single();
                if (pm) {
                    resolvedModel = pm;
                    const start = pm.start_date?.split('T')[0];
                    const end = pm.end_date?.split('T')[0];
                    if (start && start > checkDate) expired = true;
                    if (end && end < checkDate) expired = true;
                }
            }

            if (isB2C && (!resolvedModel || expired)) {
                b2cFallback = true;
                const { data: defModel } = await supabase
                    .from('pricing_models')
                    .select('*')
                    .eq('id', CLIENTES_HOGAR_ID)
                    .maybeSingle();
                resolvedModel = defModel || { id: CLIENTES_HOGAR_ID, name: 'Clientes Hogar' };
            } else if (isGiftRemission && !resolvedModel) {
                resolvedModel = { id: null, name: 'Obsequio / Muestra ($0 COP)', is_gift_remission: true };
            }
        } else {
            // Escenario 521 F5: B2B sin acuerdo asignado -> CERO fallback a General Institucional ni pricing_model_id residual
            b2cFallback = false;
            resolvedModel = {
                id: null,
                name: 'Sin Acuerdo · Remisión $0 (Pendiente Comercial)',
                is_unpriced_no_agreement: true
            };
        }

        // 6. Parallel data retrieval: agreement items + general institutional fallback
        const priceMap: Record<string, number> = {};
        const agreementProductIds: string[] = [];
        const customPriceIds: string[] = [];

        const parallelQueries: Promise<any>[] = [];

        // 6a. Quote items for active or candidate agreement (Escenario 312)
        const targetAgreement = activeAgreement || candidateAgreement;
        if (targetAgreement) {
            parallelQueries.push(
                Promise.resolve(
                    supabase
                        .from('quote_items')
                        .select('product_id, unit_price')
                        .eq('quote_id', targetAgreement.id)
                )
            );
        } else if (resolvedModel?.id === CLIENTES_HOGAR_ID) {
            parallelQueries.push(
                getClientesHogarPrices(supabase).then(hMap => ({
                    data: Object.entries(hMap).map(([product_id, price]) => ({ product_id, price }))
                }))
            );
        } else if (resolvedModel && !resolvedModel.is_agreement && resolvedModel.id !== GENERAL_INSTITUCIONAL_ID) {
            parallelQueries.push(
                Promise.resolve(
                    supabase
                        .from('pricing_model_prices')
                        .select('product_id, price')
                        .eq('model_id', resolvedModel.id)
                )
            );
        } else {
            parallelQueries.push(Promise.resolve({ data: [] }));
        }

        // 6b. General institutional fallback (only needed for B2C; B2B never inherits General Institucional — Escenario 521)
        parallelQueries.push(isB2C ? getGeneralInstitutionalPrices(supabase) : Promise.resolve({}));

        // 6c. Campaign Targets (omit when client already has an assigned agreement)
        const hasAssignedAgreementEarly = Boolean(activeAgreement || candidateAgreement);
        parallelQueries.push(
            hasAssignedAgreementEarly
                ? Promise.resolve({ data: [] })
                : Promise.resolve(
                    supabase
                        .from('campaign_targets')
                        .select('campaign_id')
                        .eq('profile_id', branchId)
                )
        );

        const [specificRes, genPricesMap, campTargetsRes] = await Promise.all(parallelQueries);

        // Process specific agreement or model prices (Escenario 312 & 479)
        if (targetAgreement && specificRes.data) {
            (specificRes.data || []).forEach((qi: any) => {
                if (qi.product_id) {
                    agreementProductIds.push(qi.product_id);
                    if (!isExpiredOver30Days) {
                        const price = Number(qi.unit_price) || 0;
                        priceMap[qi.product_id] = price;
                        customPriceIds.push(qi.product_id);
                    }
                }
            });
        } else if (resolvedModel && !resolvedModel.is_agreement && specificRes.data) {
            (specificRes.data || []).forEach((p: any) => {
                if (p.product_id && p.price !== null) {
                    const price = Number(p.price) || 0;
                    priceMap[p.product_id] = price;
                    customPriceIds.push(p.product_id);
                }
            });
        }

        // Populate fallback general institutional prices for missing SKUs ONLY when there is NO active agreement.
        // SDD Escenario 221: Si el cliente tiene acuerdo vigente (activeAgreement != null), cualquier SKU fuera del acuerdo
        // (cuando allowOffAgreementPurchases === true) entra a $0 COP para despacharse en Remisión Fuera de Acuerdo,
        // prohibiéndose la auto-asignación de precios de la lista General Institucional.
        // SDD Escenario 221 & 312: Si el cliente tiene acuerdo asignado (activo o candidato),
        // cualquier SKU fuera del acuerdo entra a $0 COP para despacharse como Remision Fuera de Acuerdo (Tarifa Pendiente).
        // Queda ESTRICTAMENTE PROHIBIDO heredar precios automaticos de General Institucional ($3.400) para clientes con acuerdo.
        const hasAssignedAgreement = Boolean(activeAgreement || candidateAgreement);
        const isUnpricedNoAgreement = Boolean(isB2B && !hasAssignedAgreement && !isGiftRemission);
        // Escenario 521 (F5): Solo B2C hereda General Institucional/Hogar como fallback; B2B sin acuerdo devuelve $0 COP.
        if (isB2C) {
            const castedGenPrices = (genPricesMap || {}) as Record<string, number>;
            for (const [prodId, gPrice] of Object.entries(castedGenPrices)) {
                const numericPrice = Number(gPrice);
                if (priceMap[prodId] === undefined && numericPrice > 0) {
                    priceMap[prodId] = numericPrice;
                }
            }
        }

        // 7. Resolve Campaigns
        const campMap: Record<string, { value: number; type: string; name: string }> = {};
        const targetCampaigns = campTargetsRes?.data || [];
        if (targetCampaigns.length > 0 && !hasAssignedAgreement) {
            const campIds = targetCampaigns.map((tc: any) => tc.campaign_id);
            const nowIso = new Date().toISOString();
            const { data: activeCamps } = await supabase
                .from('commercial_campaigns')
                .select('*')
                .in('id', campIds)
                .eq('status', 'active')
                .lte('start_date', nowIso)
                .gte('end_date', nowIso);

            if (activeCamps && activeCamps.length > 0) {
                const agreementSet = new Set(agreementProductIds);
                for (const camp of activeCamps) {
                    const { data: campItems } = await supabase
                        .from('campaign_items')
                        .select('*')
                        .eq('campaign_id', camp.id);

                    (campItems || []).forEach((ci: any) => {
                        // SPEC.md §7.2: Inmunidad Contractual - Campañas aplican a catálogo, NO a SKUs congelados en acuerdo
                        if (!agreementSet.has(ci.product_id)) {
                            campMap[ci.product_id] = {
                                value: Number(ci.custom_value) || 0,
                                type: camp.type || 'fixed_price',
                                name: camp.name || 'Campaña'
                            };

                            // Apply campaign discount directly if valid
                            const basePrice = priceMap[ci.product_id] || 0;
                            if (basePrice > 0) {
                                if (camp.type === 'fixed_price') {
                                    priceMap[ci.product_id] = Number(ci.custom_value) || 0;
                                } else if (camp.type === 'margin_adjustment') {
                                    priceMap[ci.product_id] = basePrice * (1 + (Number(ci.custom_value) || 0) / 100);
                                }
                            }
                        }
                    });
                }
            }
        }

        // Extract agreement discount percentage (Escenario 253)
        const candidateName = candidateAgreement?.model_snapshot_name || activeAgreement?.model_snapshot_name || '';
        const dtoMatch = candidateName.match(/\[DTO_COMERCIAL:\s*(\d+(\.\d+)?)%\]/i);
        const agreementDiscountPct = dtoMatch 
            ? Number(dtoMatch[1]) 
            : Number(currentProfile?.logistics_data?.agreement_discount_pct || parentProfile?.logistics_data?.agreement_discount_pct || 0);

        return { status: 200, data: {
            success: true,
            resolvedModel,
            activeAgreement,
            agreementDiscountPct,
            candidateAgreement: candidateAgreement ? {
                id: candidateAgreement.id,
                quote_number: candidateAgreement.quote_number,
                start_date: candidateAgreement.start_date,
                valid_until: candidateAgreement.valid_until,
                model_snapshot_name: candidateAgreement.model_snapshot_name
            } : null,
            isExpired: expired,
            agreementLifecycle,
            daysExpired,
            isExpiredOver30Days,
            isB2CDefault: b2cFallback,
            hasAssignedAgreement,
            isUnpricedNoAgreement,
            isGiftRemission,
            allowOffAgreementPurchases: allowOff,
            contractPrices: priceMap,
            agreementProductIds,
            customPriceIds,
            campaignPrices: campMap
        } };
    } catch (err: any) {
        console.error('Error resolving agreement pricing:', err);
        return { status: 500, data: { error: err.message || 'Error en servidor' } };
    }
}
