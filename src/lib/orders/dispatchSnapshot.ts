export const OPERATIONAL_LAUNCH_CUTOFF_PREFIX = 'operational_launch_cutoff:';

export function getLaunchCutoffSettingKey(deliveryDate: string): string {
    return `${OPERATIONAL_LAUNCH_CUTOFF_PREFIX}${deliveryDate}`;
}

export interface OperationalLaunchCutoff {
    delivery_date: string;
    launched_at: string;
    launched_by_id: string | null;
    launched_by_name: string;
    order_count: number;
    order_ids: string[];
}

export interface DispatchSnapshotItem {
    order_item_id: string;
    product_id: string;
    quantity: number;
    unit: string;
    unit_price: number;
    variant_label: string | null;
    nickname: string | null;
    selected_options: Record<string, unknown> | null;
}

export interface OrderDispatchSnapshot {
    version: 1;
    frozen_at: string;
    frozen_by_id: string | null;
    frozen_by_name: string;
    frozen_reason: 'launch_operation' | 'contingency_print';
    total: number;
    subtotal: number;
    tax: number;
    total_weight_kg: number;
    items: DispatchSnapshotItem[];
}

export interface PostLaunchDiffItem {
    order_item_id: string | null;
    product_id: string;
    old_qty: number;
    new_qty: number;
    delta: number;
}

export interface PostLaunchAdjustmentEntry {
    adjusted_at: string;
    adjusted_by_id: string | null;
    adjusted_by_name: string;
    reason: string;
    diffs: PostLaunchDiffItem[];
}

export interface SnapshotSourceOrder {
    total?: number | string | null;
    subtotal?: number | string | null;
    tax?: number | string | null;
    total_weight_kg?: number | string | null;
    logistics_data?: Record<string, unknown> | null;
}

export interface SnapshotSourceItem {
    id: string;
    product_id: string;
    quantity?: number | string | null;
    unit?: string | null;
    unit_price?: number | string | null;
    variant_label?: string | null;
    nickname?: string | null;
    selected_options?: Record<string, unknown> | null;
}

export const FOREIGN_SNAPSHOT_CLOCK_SKEW_MS = 60_000;

export function extractDispatchSnapshot(
    logisticsData: unknown,
    orderCreatedAt?: string | null
): OrderDispatchSnapshot | null {
    if (!logisticsData || typeof logisticsData !== 'object') return null;
    const raw = (logisticsData as Record<string, unknown>).dispatch_snapshot;
    if (!raw || typeof raw !== 'object') return null;
    const candidate = raw as Partial<OrderDispatchSnapshot>;
    if (candidate.version !== 1 || !Array.isArray(candidate.items)) return null;
    if (orderCreatedAt && typeof candidate.frozen_at === 'string') {
        const createdMs = Date.parse(orderCreatedAt);
        const frozenMs = Date.parse(candidate.frozen_at);
        if (Number.isFinite(createdMs) && Number.isFinite(frozenMs) && createdMs - frozenMs > FOREIGN_SNAPSHOT_CLOCK_SKEW_MS) {
            return null;
        }
    }
    return candidate as OrderDispatchSnapshot;
}

export function extractPostLaunchAdjustments(logisticsData: unknown): PostLaunchAdjustmentEntry[] {
    if (!logisticsData || typeof logisticsData !== 'object') return [];
    const raw = (logisticsData as Record<string, unknown>).post_launch_adjustments;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
        (entry): entry is PostLaunchAdjustmentEntry =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            Array.isArray((entry as Partial<PostLaunchAdjustmentEntry>).diffs)
    );
}

export function buildOrderDispatchSnapshot(
    order: SnapshotSourceOrder,
    items: SnapshotSourceItem[],
    actor: { id: string | null; name: string },
    reason: 'launch_operation' | 'contingency_print',
    frozenAtIso: string = new Date().toISOString()
): OrderDispatchSnapshot {
    const snapshotItems: DispatchSnapshotItem[] = items
        .filter((it) => Number.isFinite(Number(it.quantity)) && Number(it.quantity) > 0)
        .map((it) => ({
            order_item_id: it.id,
            product_id: it.product_id,
            quantity: Number(it.quantity),
            unit: it.unit || 'Kg',
            unit_price: Number(it.unit_price) || 0,
            variant_label: it.variant_label ?? null,
            nickname: it.nickname ?? null,
            selected_options:
                it.selected_options && typeof it.selected_options === 'object'
                    ? { ...it.selected_options }
                    : null,
        }));

    return {
        version: 1,
        frozen_at: frozenAtIso,
        frozen_by_id: actor.id,
        frozen_by_name: actor.name || 'Staff FruFresco',
        frozen_reason: reason,
        total: Number(order.total) || 0,
        subtotal: Number(order.subtotal) || 0,
        tax: Number(order.tax) || 0,
        total_weight_kg: Number(order.total_weight_kg) || 0,
        items: snapshotItems,
    };
}

export function computePostLaunchItemDiffs(
    previousItems: Array<{ id?: string | null; product_id: string; quantity?: number | string | null }>,
    nextItems: Array<{ id?: string | null; product_id: string; quantity?: number | string | null }>
): PostLaunchDiffItem[] {
    const diffs: PostLaunchDiffItem[] = [];
    const consumedPrevIndices = new Set<number>();

    for (const nextIt of nextItems) {
        const newQty = Number(nextIt.quantity) || 0;
        let matchIdx = -1;
        if (nextIt.id) {
            matchIdx = previousItems.findIndex((p, idx) => !consumedPrevIndices.has(idx) && p.id === nextIt.id);
        }
        if (matchIdx === -1) {
            matchIdx = previousItems.findIndex(
                (p, idx) => !consumedPrevIndices.has(idx) && p.product_id === nextIt.product_id
            );
        }

        const oldQty = matchIdx >= 0 ? Number(previousItems[matchIdx].quantity) || 0 : 0;
        if (matchIdx >= 0) {
            consumedPrevIndices.add(matchIdx);
        }

        const delta = Number((newQty - oldQty).toFixed(4));
        if (delta !== 0) {
            diffs.push({
                order_item_id: nextIt.id ?? (matchIdx >= 0 ? previousItems[matchIdx].id ?? null : null),
                product_id: nextIt.product_id,
                old_qty: oldQty,
                new_qty: newQty,
                delta,
            });
        }
    }

    previousItems.forEach((prevIt, idx) => {
        if (consumedPrevIndices.has(idx)) return;
        const oldQty = Number(prevIt.quantity) || 0;
        if (oldQty !== 0) {
            diffs.push({
                order_item_id: prevIt.id ?? null,
                product_id: prevIt.product_id,
                old_qty: oldQty,
                new_qty: 0,
                delta: Number((-oldQty).toFixed(4)),
            });
        }
    });

    return diffs;
}

export interface RemissionProjectableItem {
    id: string;
    product_id?: string;
    quantity: number;
    unit?: string;
    unit_price?: number;
    variant_label?: string;
    nickname?: string;
    selected_options?: Record<string, unknown> | null;
    products?: {
        id?: string;
        name: string;
        sku?: string;
        accounting_id?: string | number;
        unit_of_measure?: string;
        iva_rate?: number;
        weight_kg?: number;
        purchase_sublist?: string;
        parent_id?: string;
        min_inventory_level?: number;
    } | null;
}

export interface RemissionProjectableOrder {
    created_at?: string | null;
    total?: number;
    subtotal?: number;
    tax?: number;
    total_weight_kg?: number;
    logistics_data?: Record<string, unknown> | null;
    order_items?: RemissionProjectableItem[];
}

export function projectOrderFromDispatchSnapshot<T extends RemissionProjectableOrder>(
    order: T,
    productsById?: Map<string, NonNullable<RemissionProjectableItem['products']>>
): T {
    const snapshot = extractDispatchSnapshot(order.logistics_data, order.created_at);
    if (!snapshot) return order;

    const liveItems = Array.isArray(order.order_items) ? order.order_items : [];
    const byItemId = new Map<string, RemissionProjectableItem>();
    const byProductId = new Map<string, RemissionProjectableItem>();

    for (const live of liveItems) {
        if (live.id) byItemId.set(live.id, live);
        if (live.product_id && !byProductId.has(live.product_id)) {
            byProductId.set(live.product_id, live);
        }
    }

    const projectedItems: RemissionProjectableItem[] = snapshot.items
        .filter((snapIt) => Number.isFinite(Number(snapIt.quantity)) && Number(snapIt.quantity) > 0)
        .map((snapIt) => {
            const matchedLive = byItemId.get(snapIt.order_item_id) || byProductId.get(snapIt.product_id);
            const fallbackProd = productsById?.get(snapIt.product_id);
            return {
                ...(matchedLive || {}),
                id: snapIt.order_item_id,
                product_id: snapIt.product_id,
                quantity: snapIt.quantity,
                unit: snapIt.unit,
                unit_price: snapIt.unit_price,
                variant_label: snapIt.variant_label ?? undefined,
                nickname: snapIt.nickname ?? undefined,
                selected_options: snapIt.selected_options,
                products: matchedLive?.products ?? fallbackProd ?? { name: snapIt.nickname || 'Producto' },
            };
        });

    return {
        ...order,
        total: snapshot.total,
        subtotal: snapshot.subtotal,
        tax: snapshot.tax,
        total_weight_kg: snapshot.total_weight_kg,
        order_items: projectedItems,
    };
}

export interface PostCutoffEditHistoryItem {
    adjustedAtIso: string | null;
    eventTimeCot: string | null;
    adjustedByName: string | null;
    reason: string | null;
    oldQty: number;
    newQty: number;
    delta: number;
}

export interface PostCutoffDetailForDedup {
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

export interface PostCutoffSummaryForDedup {
    pureKg: number;
    totalUnits: number;
    totalUnitWeightKg: number;
    details: PostCutoffDetailForDedup[];
}

export function computeDedupedPostCutoffKg(
    postData: PostCutoffSummaryForDedup | undefined,
    fallbackUnitWeightKg: number,
    manualAdditionalRefIds: Set<string>,
    isBaseDiscreteUnit: boolean = false
): {
    effectiveKg: number;
    activeDetails: PostCutoffDetailForDedup[];
    skippedDupDetails: PostCutoffDetailForDedup[];
} {
    if (!postData) {
        return { effectiveKg: 0, activeDetails: [], skippedDupDetails: [] };
    }

    const postCutoffUnitKg = isBaseDiscreteUnit
        ? postData.totalUnits
        : (postData.totalUnitWeightKg > 0
            ? postData.totalUnitWeightKg
            : postData.totalUnits * fallbackUnitWeightKg);
    const rawTotalKg = postData.pureKg + postCutoffUnitKg;

    if (!Array.isArray(postData.details) || postData.details.length === 0) {
        return { effectiveKg: rawTotalKg, activeDetails: [], skippedDupDetails: [] };
    }

    const activeDetails: PostCutoffDetailForDedup[] = [];
    const skippedDupDetails: PostCutoffDetailForDedup[] = [];
    let skippedKg = 0;

    for (const d of postData.details) {
        const isAlreadyRegisteredManual =
            d.reason === 'post_launch_delta' &&
            ((d.orderItemId && manualAdditionalRefIds.has(d.orderItemId)) ||
                (d.orderId && manualAdditionalRefIds.has(d.orderId)));
        if (isAlreadyRegisteredManual) {
            skippedDupDetails.push(d);
            // Escenario 669: En SKUs discretos se descuenta en unidades, jamás en kg
            skippedKg += isBaseDiscreteUnit
                ? (Number(d.units ?? d.kg) || 0)
                : (Number(d.kg) || 0);
        } else {
            activeDetails.push(d);
        }
    }

    const effectiveKg = Math.max(0, Number((rawTotalKg - skippedKg).toFixed(4)));
    return { effectiveKg, activeDetails, skippedDupDetails };
}

export const BLOCKED_GENERIC_LAUNCHED_EDIT_REASONS = new Set([
    'edición manual en control tower',
    'edicion manual en control tower',
    'edición contable post-lanzamiento',
    'edicion contable post-lanzamiento',
    'edición posterior a impresión/corte',
    'edicion posterior a impresion/corte',
    'edición posterior a facturación',
    'edicion posterior a facturacion',
    'ajuste manual',
    'manual',
    'edición manual',
    'edicion manual',
]);

export function validateLaunchedOrderEditReason(reason: unknown): { ok: true; reason: string } | { ok: false; error: string } {
    const cleaned = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
    if (cleaned.length < 8) {
        return {
            ok: false,
            error: 'Debes indicar un motivo específico (mínimo 8 caracteres) para modificar ítems de un pedido ya lanzado o facturado.',
        };
    }
    if (BLOCKED_GENERIC_LAUNCHED_EDIT_REASONS.has(cleaned.toLowerCase())) {
        return {
            ok: false,
            error: `El motivo "${cleaned}" es genérico. Explica qué solicitó el cliente o por qué cambia la cantidad/precio.`,
        };
    }
    return { ok: true, reason: cleaned };
}

export function isOrderLaunchedForEditGuard(order: {
    created_at?: string | null;
    invoice_id?: string | null;
    billing_cut_id?: string | null;
    logistics_data?: Record<string, unknown> | null;
} | null | undefined): boolean {
    if (!order) return false;
    if (order.invoice_id || order.billing_cut_id) return true;
    const ld = order.logistics_data;
    if (ld && typeof ld === 'object') {
        if (extractDispatchSnapshot(ld, order.created_at)) return true;
        if (typeof ld.spaces_locked_at === 'string' && ld.spaces_locked_at.trim().length > 0) return true;
    }
    return false;
}

export function resolveInitialOrderStatusForDeliveryDate(params: {
    deliveryDate: string;
    todayBogota: string;
    isSameDayExpress?: boolean;
    hasLaunchCutoffForDate?: boolean;
}): 'para_compra' | 'pending_approval' {
    if (params.isSameDayExpress || params.hasLaunchCutoffForDate) {
        return 'para_compra';
    }
    const normalized = String(params.deliveryDate || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized) && normalized <= params.todayBogota) {
        return 'para_compra';
    }
    return 'pending_approval';
}

export const PENDING_RELEASE_STATUSES = ['pending_approval', 'pending', 'recibido'] as const;

export function isPendingReleaseStatus(status: string | null | undefined): boolean {
    const normalized = String(status || '').trim().toLowerCase();
    return (PENDING_RELEASE_STATUSES as readonly string[]).includes(normalized);
}
