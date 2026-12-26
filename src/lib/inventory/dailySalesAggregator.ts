import { addBogotaDays } from '@/lib/dateUtils';
import {
    DispatchSnapshotItem,
    extractDispatchSnapshot,
    extractPostLaunchAdjustments,
    OrderDispatchSnapshot,
    PostCutoffEditHistoryItem,
    PostLaunchAdjustmentEntry,
} from '@/lib/orders/dispatchSnapshot';
import { isDiscreteUnitName, normalizeCanonicalUnit } from '@/lib/orders/unitConversionEngine';
import { getCoherentDualUnitMeta } from '@/lib/orderUtils';

export function isBaseDiscreteInventoryUnit(unit?: string | null): boolean {
    if (!unit) return false;
    return isDiscreteUnitName(unit) || normalizeCanonicalUnit(unit) === 'Litro';
}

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
    orderId: string;
    orderItemId: string | null;
    orderSeq: number | null;
    clientName: string;
    kg: number;
    units?: number;
    displayQty?: number;
    displayUnit?: string;
    reason: 'order_post_cutoff' | 'post_launch_delta';
    adjustedByName?: string | null;
    adjustmentReason?: string | null;
    eventTimeCot?: string | null;
    history?: PostCutoffEditHistoryItem[];
}

function normalizeInlineText(value?: string | null): string | null {
    if (typeof value !== 'string') return null;
    const cleaned = value.replace(/\s+/g, ' ').trim();
    return cleaned.length > 0 ? cleaned : null;
}

function formatBogotaTimeHHmm(iso?: string | null): string | null {
    if (!iso || typeof iso !== 'string') return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23',
    }).format(new Date(ms));
}

function resolvePostLaunchTraceability(
    adjustments: PostLaunchAdjustmentEntry[],
    orderItemId: string | null,
    productId: string,
    includeNonPositiveDiffs: boolean = false
): {
    adjustedByName: string | null;
    adjustmentReason: string | null;
    eventTimeCot: string | null;
    history: PostCutoffEditHistoryItem[];
} {
    const history: PostCutoffEditHistoryItem[] = [];
    for (let i = 0; i < adjustments.length; i++) {
        const entry = adjustments[i];
        const matchedDiff = entry.diffs.find((diff) => {
            if (!diff) return false;
            if (!includeNonPositiveDiffs && Number(diff.delta) <= 0) return false;
            if (includeNonPositiveDiffs && Number(diff.delta) === 0) return false;
            if (orderItemId && diff.order_item_id) {
                return diff.order_item_id === orderItemId;
            }
            return diff.product_id === productId;
        });
        if (matchedDiff) {
            history.push({
                adjustedAtIso: normalizeInlineText(entry.adjusted_at),
                eventTimeCot: formatBogotaTimeHHmm(entry.adjusted_at),
                adjustedByName: normalizeInlineText(entry.adjusted_by_name),
                reason: normalizeInlineText(entry.reason),
                oldQty: Number(matchedDiff.old_qty) || 0,
                newQty: Number(matchedDiff.new_qty) || 0,
                delta: Number(matchedDiff.delta) || 0,
            });
        }
    }

    if (history.length > 0) {
        const latest = history[history.length - 1];
        return {
            adjustedByName: latest.adjustedByName,
            adjustmentReason: latest.reason,
            eventTimeCot: latest.eventTimeCot,
            history,
        };
    }
    return { adjustedByName: null, adjustmentReason: null, eventTimeCot: null, history: [] };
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
        launchCutoffIso: string | null;
    };
}

interface AggregableOrderItem {
    id?: string;
    order_id?: string | null;
    product_id?: string | null;
    quantity?: number | string | null;
    unit?: string | null;
    variant_label?: string | null;
    selected_options?: Record<string, unknown> | null;
    products?:
        | { unit_of_measure?: string | null; weight_kg?: number | null }
        | Array<{ unit_of_measure?: string | null; weight_kg?: number | null }>
        | null;
}

interface ParsedItemUnit {
    rawQty: number;
    unitStr: string;
    isUnit: boolean;
    extractedUnits: number;
    grammageOrDesc: string;
    variantLabel: string;
}

function parseItemUnitMetadata(it: {
    quantity?: number | string | null;
    unit?: string | null;
    variant_label?: string | null;
    selected_options?: Record<string, unknown> | null;
}): ParsedItemUnit {
    const rawQty = Number(it.quantity) || 0;
    const unitStr = (it.unit || '').trim().toLowerCase();
    const sel: Record<string, unknown> | null =
        it.selected_options && typeof it.selected_options === 'object' ? it.selected_options : null;
    const variantLabel = it.variant_label ? String(it.variant_label).trim() : '';

    let isUnit = false;
    let extractedUnits = 0;
    let grammageOrDesc = '';
    const itemIsDiscreteBase = isBaseDiscreteInventoryUnit(it.unit);

    if (sel) {
        const dualMeta = getCoherentDualUnitMeta(rawQty, it.unit, sel);
        if (itemIsDiscreteBase) {
            isUnit = true;
            extractedUnits = rawQty;
        } else if (sel._original_unit && ['un', 'und', 'unidad'].includes(String(sel._original_unit).toLowerCase())) {
            isUnit = true;
            extractedUnits = dualMeta.hasMeta ? dualMeta.effectiveDiscreteQty : (Number(sel._original_qty) || 0);
        } else if (sel._original_qty && (sel['Presentación'] || sel._conversion_factor)) {
            isUnit = true;
            extractedUnits = dualMeta.hasMeta ? dualMeta.effectiveDiscreteQty : (Number(sel._original_qty) || 0);
        }
        if (sel._physical_instruction) {
            const m = String(sel._physical_instruction).match(/(?:de\s*)?([0-9.,]+\s*(?:gr|g|kg|ml))/i);
            if (m) grammageOrDesc = m[1];
        } else if (sel['Presentación']) {
            grammageOrDesc = String(sel['Presentación'])
                .replace(/unidad\s*/i, '')
                .replace(/\|\d+.*$/, '')
                .trim();
        }
    }

    if (!isUnit && variantLabel) {
        const match = variantLabel.match(/(\d+)\s*(?:unidades|unds?|und)\b/i);
        if (match) {
            isUnit = true;
            extractedUnits = parseInt(match[1], 10);
            const mGram = variantLabel.match(/(?:de\s*)?([0-9.,]+\s*(?:gr|g|kg|ml))/i);
            if (mGram) grammageOrDesc = mGram[1];
        }
    }

    if (!isUnit && itemIsDiscreteBase) {
        isUnit = true;
        extractedUnits = rawQty;
    }

    if (variantLabel && !grammageOrDesc) {
        const mGram = variantLabel.match(/([0-9.,]+\s*(?:gr|g|kg|ml))/i);
        if (mGram) grammageOrDesc = mGram[1];
    }

    return {
        rawQty,
        unitStr,
        isUnit,
        extractedUnits,
        grammageOrDesc,
        variantLabel,
    };
}

function accumulateCommitted(
    committedSales: Record<string, SerializedCommittedSale>,
    productId: string,
    it: {
        quantity?: number | string | null;
        unit?: string | null;
        variant_label?: string | null;
        selected_options?: Record<string, unknown> | null;
    }
): void {
    const parsed = parseItemUnitMetadata(it);
    const prev = committedSales[productId] ?? {
        pureKg: 0,
        totalUnits: 0,
        totalUnitWeightKg: 0,
        unitGroups: {},
    };

    if (parsed.isUnit) {
        const u = parsed.extractedUnits > 0 ? parsed.extractedUnits : parsed.rawQty;
        const w = parsed.unitStr === 'kg' && parsed.rawQty > 0 ? parsed.rawQty : 0;
        const keyDesc = parsed.grammageOrDesc || (parsed.variantLabel ? parsed.variantLabel : 'und');
        const gPrev = prev.unitGroups[keyDesc] ?? { units: 0, weightKg: 0 };
        prev.unitGroups[keyDesc] = {
            units: gPrev.units + u,
            weightKg: gPrev.weightKg + w,
        };
        prev.totalUnits += u;
        prev.totalUnitWeightKg += w;
    } else {
        prev.pureKg += parsed.rawQty;
    }

    committedSales[productId] = prev;
}

function accumulatePostCutoff(
    postCutoffSales: Record<string, SerializedPostCutoffSale>,
    productId: string,
    orderId: string,
    orderItemId: string | null,
    meta: { seq: number | null; client: string } | undefined,
    it: {
        quantity?: number | string | null;
        unit?: string | null;
        variant_label?: string | null;
        selected_options?: Record<string, unknown> | null;
        products?:
            | { unit_of_measure?: string | null; weight_kg?: number | null }
            | Array<{ unit_of_measure?: string | null; weight_kg?: number | null }>
            | null;
    },
    reason: 'order_post_cutoff' | 'post_launch_delta',
    trace?: {
        adjustedByName?: string | null;
        adjustmentReason?: string | null;
        eventTimeCot?: string | null;
        history?: PostCutoffEditHistoryItem[];
    }
): void {
    const parsed = parseItemUnitMetadata(it);
    const prodMeta = Array.isArray(it.products) ? it.products[0] : it.products;
    const isSovereignDiscrete = isBaseDiscreteInventoryUnit(prodMeta?.unit_of_measure);
    const prevPost = postCutoffSales[productId] ?? {
        pureKg: 0,
        totalUnits: 0,
        totalUnitWeightKg: 0,
        details: [],
    };

    const hasOriginalQtyMeta = Boolean(
        it.selected_options &&
            typeof it.selected_options === 'object' &&
            '_original_qty' in it.selected_options &&
            it.selected_options._original_qty != null
    );
    const treatDeltaAsPureKg =
        reason === 'post_launch_delta' &&
        (parsed.unitStr === 'kg' || parsed.unitStr === 'kilo' || parsed.unitStr === 'kilogramo') &&
        !hasOriginalQtyMeta &&
        !isSovereignDiscrete;

    let addedKg = parsed.rawQty;
    let addedUnits: number | undefined = undefined;
    if (!treatDeltaAsPureKg && (parsed.isUnit || isSovereignDiscrete)) {
        const isIncomingKg = parsed.unitStr === 'kg' || parsed.unitStr === 'kilo' || parsed.unitStr === 'kilogramo';
        const prodWeightKg = Number(prodMeta?.weight_kg) || 0;
        const u = parsed.extractedUnits > 0
            ? parsed.extractedUnits
            : (isSovereignDiscrete && !parsed.isUnit && isIncomingKg && prodWeightKg > 0
                ? Number((parsed.rawQty / prodWeightKg).toFixed(4))
                : parsed.rawQty);
        let w = parsed.unitStr === 'kg' && parsed.rawQty > 0 ? parsed.rawQty : 0;
        if (w === 0 && parsed.grammageOrDesc) {
            const gMatch = parsed.grammageOrDesc.match(/([0-9.,]+)\s*(gr|g|kg)/i);
            if (gMatch) {
                const gVal = parseFloat(gMatch[1].replace(',', '.')) || 0;
                w = gMatch[2].toLowerCase() === 'kg' ? gVal * u : (gVal / 1000) * u;
            }
        }
        if (w === 0 && prodWeightKg > 0) {
            w = Number((u * prodWeightKg).toFixed(4));
        }
        prevPost.totalUnits += u;
        prevPost.totalUnitWeightKg += w;
        addedKg = w;
        addedUnits = u;
    } else {
        prevPost.pureKg += parsed.rawQty;
    }

    if (meta) {
        const displayUnit = addedUnits !== undefined
            ? (isSovereignDiscrete ? (prodMeta?.unit_of_measure || 'und') : 'und')
            : 'kg';
        const displayQty = addedUnits !== undefined ? addedUnits : addedKg;
        prevPost.details.push({
            orderId,
            orderItemId,
            orderSeq: meta.seq,
            clientName: meta.client,
            kg: addedKg,
            ...(addedUnits !== undefined ? { units: addedUnits } : {}),
            displayQty,
            displayUnit,
            reason,
            adjustedByName: trace?.adjustedByName ?? null,
            adjustmentReason: trace?.adjustmentReason ?? null,
            eventTimeCot: trace?.eventTimeCot ?? null,
            ...(trace?.history && trace.history.length > 0 ? { history: trace.history } : {}),
        });
    }

    postCutoffSales[productId] = prevPost;
}

/**
 * Pure deterministic aggregator for Balance Diario 24 Columns sales (`H`, `I/J`, `M`).
 * Uses `addBogotaDays(date, -1)` for America/Bogota cutoff sovereignty and enforces
 * Escenario 542 dispatch_snapshot immutability + operational_launch_cutoff routing to Col M.
 */
export function aggregateDailyOrderSales(params: {
    date: string;
    orders: Array<{
        id: string;
        sequence_id?: number | null;
        created_at?: string | null;
        logistics_data?: Record<string, unknown> | null;
        profiles?:
            | { company_name?: string | null; contact_name?: string | null }
            | Array<{ company_name?: string | null; contact_name?: string | null }>
            | null;
    }>;
    orderItems: AggregableOrderItem[];
    cutoffHour: number;
    enableCutoffRules: boolean;
    launchCutoffIso?: string | null;
}): DailySalesApiPayload {
    const { date, orders, orderItems, enableCutoffRules } = params;
    const safeCutoffHour = Math.min(23, Math.max(0, Number.isFinite(params.cutoffHour) ? Math.trunc(params.cutoffHour) : 20));
    const dMinus1Str = addBogotaDays(date, -1);
    const cutoffTimestampMs = new Date(`${dMinus1Str}T${String(safeCutoffHour).padStart(2, '0')}:00:00-05:00`).getTime();

    const parsedLaunchMs = params.launchCutoffIso ? Date.parse(params.launchCutoffIso) : NaN;
    const launchCutoffMs = Number.isFinite(parsedLaunchMs) ? parsedLaunchMs : null;

    const launchedOrderMeta = new Map<string, { seq: number | null; client: string }>();
    const postCutoffOrderIdsSet = new Set<string>();
    const orderSnapshots = new Map<string, OrderDispatchSnapshot>();

    for (const o of orders) {
        if (!o?.id) continue;
        const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
        launchedOrderMeta.set(o.id, {
            seq: o.sequence_id ?? null,
            client: prof?.company_name || prof?.contact_name || 'Cliente',
        });

        const createdMs = o.created_at ? new Date(o.created_at).getTime() : NaN;
        const rawPromotedAt =
            typeof o.logistics_data?.promoted_to_purchase_at === 'string'
                ? o.logistics_data.promoted_to_purchase_at.trim()
                : '';
        const promotedMs = rawPromotedAt ? new Date(rawPromotedAt).getTime() : NaN;
        const effectiveMs =
            Number.isFinite(createdMs) && Number.isFinite(promotedMs)
                ? Math.max(createdMs, promotedMs)
                : Number.isFinite(promotedMs)
                    ? promotedMs
                    : createdMs;

        if (launchCutoffMs !== null) {
            if (Number.isFinite(effectiveMs) && effectiveMs > launchCutoffMs) {
                postCutoffOrderIdsSet.add(o.id);
            }
        } else if (enableCutoffRules && Number.isFinite(effectiveMs) && effectiveMs > cutoffTimestampMs) {
            postCutoffOrderIdsSet.add(o.id);
        }

        const snapshot = extractDispatchSnapshot(o.logistics_data, o.created_at);
        if (snapshot) {
            orderSnapshots.set(o.id, snapshot);
        }
    }

    const committedSales: Record<string, SerializedCommittedSale> = {};
    const postCutoffSales: Record<string, SerializedPostCutoffSale> = {};

    const itemsByOrder = new Map<string, AggregableOrderItem[]>();
    for (const it of orderItems) {
        if (!it?.product_id || !it.order_id) continue;
        const list = itemsByOrder.get(it.order_id) || [];
        list.push(it);
        itemsByOrder.set(it.order_id, list);
    }

    for (const o of orders) {
        if (!o?.id) continue;
        const meta = launchedOrderMeta.get(o.id);
        const liveItems = itemsByOrder.get(o.id) || [];

        const snapshot = orderSnapshots.get(o.id);
        const isLaunchedBatchSnapshot = Boolean(snapshot && snapshot.frozen_reason !== 'contingency_print');
        if (postCutoffOrderIdsSet.has(o.id) && !isLaunchedBatchSnapshot) {
            const rawPromotedAt =
                typeof o.logistics_data?.promoted_to_purchase_at === 'string'
                    ? o.logistics_data.promoted_to_purchase_at.trim()
                    : '';
            const promotedMs = rawPromotedAt ? new Date(rawPromotedAt).getTime() : NaN;
            const orderEventTimeCot = formatBogotaTimeHHmm(
                Number.isFinite(promotedMs) ? rawPromotedAt : o.created_at
            );
            const postLaunchAdjustmentsForPostCutoff = extractPostLaunchAdjustments(o.logistics_data);
            for (const it of liveItems) {
                if (!it.product_id) continue;
                const editTrace = postLaunchAdjustmentsForPostCutoff.length > 0
                    ? resolvePostLaunchTraceability(postLaunchAdjustmentsForPostCutoff, it.id ?? null, it.product_id, true)
                    : { adjustedByName: null, adjustmentReason: null, eventTimeCot: null, history: [] };
                accumulatePostCutoff(
                    postCutoffSales,
                    it.product_id,
                    o.id,
                    it.id ?? null,
                    meta,
                    it,
                    'order_post_cutoff',
                    {
                        adjustedByName: editTrace.adjustedByName,
                        adjustmentReason: editTrace.adjustmentReason,
                        eventTimeCot: orderEventTimeCot,
                        history: editTrace.history,
                    }
                );
            }
            continue;
        }

        if (!snapshot) {
            for (const it of liveItems) {
                if (!it.product_id) continue;
                accumulateCommitted(committedSales, it.product_id, it);
            }
            continue;
        }

        const postLaunchAdjustments = extractPostLaunchAdjustments(o.logistics_data);

        // Regla B: Consumo 1:1 de dispatch_snapshot.items
        const consumedSnapIndices = new Set<number>();

        for (const it of liveItems) {
            if (!it.product_id) continue;
            let matchIdx = -1;
            if (it.id) {
                matchIdx = snapshot.items.findIndex((s, idx) => !consumedSnapIndices.has(idx) && s.order_item_id === it.id);
            }
            if (matchIdx === -1) {
                matchIdx = snapshot.items.findIndex((s, idx) => !consumedSnapIndices.has(idx) && s.product_id === it.product_id);
            }

            if (matchIdx >= 0) {
                consumedSnapIndices.add(matchIdx);
                const snapItem: DispatchSnapshotItem = snapshot.items[matchIdx];
                accumulateCommitted(committedSales, snapItem.product_id, snapItem);

                const currentQty = Number(it.quantity) || 0;
                const snapQty = Number(snapItem.quantity) || 0;
                if (currentQty > snapQty) {
                    const deltaQty = Number((currentQty - snapQty).toFixed(4));
                    const trace = resolvePostLaunchTraceability(postLaunchAdjustments, it.id ?? null, it.product_id, true);
                    accumulatePostCutoff(
                        postCutoffSales,
                        it.product_id,
                        o.id,
                        it.id ?? null,
                        meta,
                        {
                            quantity: deltaQty,
                            unit: it.unit ?? snapItem.unit,
                            variant_label: it.variant_label ?? snapItem.variant_label,
                            selected_options: it.selected_options ?? snapItem.selected_options,
                            products: it.products,
                        },
                        'post_launch_delta',
                        trace
                    );
                }
            } else {
                // Ítem agregado post-lanzamiento (snapQty = 0) -> 100% Col M
                const trace = resolvePostLaunchTraceability(postLaunchAdjustments, it.id ?? null, it.product_id, true);
                accumulatePostCutoff(
                    postCutoffSales,
                    it.product_id,
                    o.id,
                    it.id ?? null,
                    meta,
                    it,
                    'post_launch_delta',
                    trace
                );
            }
        }

        // Ítems del snapshot eliminados posteriormente (currentQty = 0) -> conservan snapQty en Col H/I
        snapshot.items.forEach((snapItem, idx) => {
            if (consumedSnapIndices.has(idx)) return;
            accumulateCommitted(committedSales, snapItem.product_id, snapItem);
        });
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
            launchCutoffIso: launchCutoffMs !== null ? new Date(launchCutoffMs).toISOString() : null,
        },
    };
}
