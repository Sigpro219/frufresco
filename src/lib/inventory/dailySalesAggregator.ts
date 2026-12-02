import { addBogotaDays } from '@/lib/dateUtils';

export interface SerializedUnitGroup {
    units: number;
    weightKg: number;
}

export interface SerializedCommittedSale {
    pureKg: number;
    totalUnits: number;
    totalUnitWeightKg: number;
    unitGroups: Record<string, SerializedUnitGroup>;
}

export interface SerializedPostCutoffSaleDetail {
    orderSeq: number | null;
    clientName: string;
    kg: number;
}

export interface SerializedPostCutoffSale {
    pureKg: number;
    totalUnits: number;
    totalUnitWeightKg: number;
    details: SerializedPostCutoffSaleDetail[];
}

export interface DailySalesApiPayload {
    success: true;
    date: string;
    committedSales: Record<string, SerializedCommittedSale>;
    postCutoffSales: Record<string, SerializedPostCutoffSale>;
    meta: {
        date: string;
        ordersCount: number;
        itemsCount: number;
        cutoffHour: number;
        enableCutoffRules: boolean;
    };
}

/**
 * Pure deterministic aggregator for Balance Diario 24 Columns sales (`H`, `I/J`, `M`).
 * Uses `addBogotaDays(date, -1)` for America/Bogota cutoff sovereignty and returns
 * strictly JSON-serializable `Record` structures (zero `Map` objects).
 */
export function aggregateDailyOrderSales(params: {
    date: string;
    orders: Array<{
        id: string;
        sequence_id?: number | null;
        created_at?: string | null;
        profiles?: { company_name?: string | null; contact_name?: string | null } | Array<{ company_name?: string | null; contact_name?: string | null }> | null;
    }>;
    orderItems: Array<{
        id?: string;
        order_id?: string | null;
        product_id?: string | null;
        quantity?: number | string | null;
        unit?: string | null;
        variant_label?: string | null;
        selected_options?: Record<string, unknown> | null;
    }>;
    cutoffHour: number;
    enableCutoffRules: boolean;
}): DailySalesApiPayload {
    const { date, orders, orderItems, enableCutoffRules } = params;
    const safeCutoffHour = Math.min(23, Math.max(0, Number.isFinite(params.cutoffHour) ? Math.trunc(params.cutoffHour) : 20));
    const dMinus1Str = addBogotaDays(date, -1);
    const cutoffTimestampMs = new Date(`${dMinus1Str}T${String(safeCutoffHour).padStart(2, '0')}:00:00-05:00`).getTime();

    const launchedOrderMeta = new Map<string, { seq: number | null; client: string }>();
    const postCutoffOrderIdsSet = new Set<string>();

    for (const o of orders) {
        if (!o?.id) continue;
        const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
        launchedOrderMeta.set(o.id, {
            seq: o.sequence_id ?? null,
            client: prof?.company_name || prof?.contact_name || 'Cliente',
        });
        if (enableCutoffRules && o.created_at && new Date(o.created_at).getTime() > cutoffTimestampMs) {
            postCutoffOrderIdsSet.add(o.id);
        }
    }

    const committedSales: Record<string, SerializedCommittedSale> = {};
    const postCutoffSales: Record<string, SerializedPostCutoffSale> = {};

    for (const it of orderItems) {
        if (!it?.product_id) continue;
        const rawQty = Number(it.quantity) || 0;
        const isPostCutoff = Boolean(it.order_id && postCutoffOrderIdsSet.has(it.order_id));
        const unitStr = (it.unit || '').toLowerCase();
        const sel: any = it.selected_options;
        const vl = it.variant_label ? String(it.variant_label).trim() : '';

        let isUnit = false;
        let extractedUnits = 0;
        let grammageOrDesc = '';

        // 1. Extraer unidades desde selected_options
        if (sel && typeof sel === 'object') {
            if (sel._original_unit && ['un', 'und', 'unidad'].includes(String(sel._original_unit).toLowerCase())) {
                isUnit = true;
                extractedUnits = Number(sel._original_qty) || 0;
            } else if (sel._original_qty && (sel['Presentación'] || sel._conversion_factor)) {
                isUnit = true;
                extractedUnits = Number(sel._original_qty) || 0;
            }
            if (sel._physical_instruction) {
                const m = String(sel._physical_instruction).match(/(?:de\s*)?([0-9.,]+\s*(?:gr|g|kg|ml))/i);
                if (m) grammageOrDesc = m[1];
            } else if (sel['Presentación']) {
                grammageOrDesc = String(sel['Presentación']).replace(/unidad\s*/i, '').trim();
            }
        }

        // 2. Extraer unidades desde variant_label
        if (!isUnit && vl) {
            const match = vl.match(/(\d+)\s*(?:unidades|unds?|und)\b/i);
            if (match) {
                isUnit = true;
                extractedUnits = parseInt(match[1], 10);
                const mGram = vl.match(/(?:de\s*)?([0-9.,]+\s*(?:gr|g|kg|ml))/i);
                if (mGram) grammageOrDesc = mGram[1];
            }
        }

        // 3. Si la unidad del item es Unidad
        if (!isUnit && ['un', 'und', 'unidad', 'bandeja', 'atado', 'paquete'].includes(unitStr)) {
            isUnit = true;
            extractedUnits = rawQty;
        }

        if (vl && !grammageOrDesc) {
            const mGram = vl.match(/([0-9.,]+\s*(?:gr|g|kg|ml))/i);
            if (mGram) grammageOrDesc = mGram[1];
        }

        if (isPostCutoff) {
            const prevPost = postCutoffSales[it.product_id] ?? {
                pureKg: 0,
                totalUnits: 0,
                totalUnitWeightKg: 0,
                details: [],
            };
            let addedKg = rawQty;
            if (isUnit) {
                const u = extractedUnits > 0 ? extractedUnits : rawQty;
                let w = unitStr === 'kg' && rawQty > 0 ? rawQty : 0;
                if (w === 0 && grammageOrDesc) {
                    const gMatch = grammageOrDesc.match(/([0-9.,]+)\s*(gr|g|kg)/i);
                    if (gMatch) {
                        const gVal = parseFloat(gMatch[1].replace(',', '.')) || 0;
                        w = gMatch[2].toLowerCase() === 'kg' ? gVal * u : (gVal / 1000) * u;
                    }
                }
                prevPost.totalUnits += u;
                prevPost.totalUnitWeightKg += w;
                addedKg = w;
            } else {
                prevPost.pureKg += rawQty;
            }
            const meta = it.order_id ? launchedOrderMeta.get(it.order_id) : undefined;
            if (meta) {
                prevPost.details.push({ orderSeq: meta.seq, clientName: meta.client, kg: addedKg });
            }
            postCutoffSales[it.product_id] = prevPost;
            continue;
        }

        const prev = committedSales[it.product_id] ?? {
            pureKg: 0,
            totalUnits: 0,
            totalUnitWeightKg: 0,
            unitGroups: {},
        };

        if (isUnit) {
            const u = extractedUnits > 0 ? extractedUnits : rawQty;
            const w = unitStr === 'kg' && rawQty > 0 ? rawQty : 0;
            const keyDesc = grammageOrDesc || (vl ? vl : 'und');
            const gPrev = prev.unitGroups[keyDesc] ?? { units: 0, weightKg: 0 };
            prev.unitGroups[keyDesc] = {
                units: gPrev.units + u,
                weightKg: gPrev.weightKg + w,
            };
            prev.totalUnits += u;
            prev.totalUnitWeightKg += w;
        } else {
            prev.pureKg += rawQty;
        }

        committedSales[it.product_id] = prev;
    }

    return {
        success: true,
        date,
        committedSales,
        postCutoffSales,
        meta: {
            date,
            ordersCount: orders.length,
            itemsCount: orderItems.length,
            cutoffHour: safeCutoffHour,
            enableCutoffRules,
        },
    };
}
