import type { PostLaunchAdjustmentEntry } from '@/lib/orders/dispatchSnapshot';

export interface InvoicedOrderRef {
  id?: string | null;
  sequence_id?: number | null;
  invoice_id?: string | null;
  billing_cut_id?: string | null;
  logistics_data?: Record<string, any> | null;
}

export interface InvoiceAdjustmentAlertSummary {
  orderIds: string[];
  sequenceIds: number[];
  adjustedAt: string | null;
  adjustedBy: string | null;
}

export function isOrderAlreadyInvoiced(order: InvoicedOrderRef | null | undefined): boolean {
  if (!order) return false;
  return Boolean(
    order.invoice_id ||
      order.billing_cut_id ||
      order.logistics_data?.unified_invoice_id
  );
}

export function preserveInvoiceAdjustmentFields(
  existingLogistics: Record<string, any> | null | undefined
): Record<string, any> {
  if (!existingLogistics || typeof existingLogistics !== 'object') return {};
  const preserved: Record<string, any> = {};
  const keys = [
    'requires_invoice_adjustment',
    'requires_invoice_adjustment_at',
    'requires_invoice_adjustment_by',
    'requires_invoice_adjustment_reason',
    'requires_invoice_adjustment_diffs',
    'requires_invoice_adjustment_attr_change',
    'invoice_adjustment_resolved_at',
    'invoice_adjustment_resolved_by',
  ];
  for (const k of keys) {
    if (existingLogistics[k] !== undefined) {
      preserved[k] = existingLogistics[k];
    }
  }
  return preserved;
}

export function applyInvoiceAdjustmentIfNeeded(
  mergedLogistics: Record<string, any>,
  opts: {
    hasAnyItemMutation: boolean;
    isAlreadyInvoiced: boolean;
    nowIso: string;
    actorName: string;
    reason: string;
    diffs: PostLaunchAdjustmentEntry['diffs'];
  }
): Record<string, any> {
  if (!opts.hasAnyItemMutation || !opts.isAlreadyInvoiced) {
    return mergedLogistics;
  }
  return {
    ...mergedLogistics,
    requires_invoice_adjustment: true,
    requires_invoice_adjustment_at: opts.nowIso,
    requires_invoice_adjustment_by: opts.actorName,
    requires_invoice_adjustment_reason: opts.reason,
    requires_invoice_adjustment_diffs: opts.diffs,
    requires_invoice_adjustment_attr_change: opts.diffs.length === 0,
  };
}

export function indexInvoiceAdjustmentAlerts(
  orders: InvoicedOrderRef[]
): Record<string, InvoiceAdjustmentAlertSummary> {
  const map: Record<string, InvoiceAdjustmentAlertSummary> = {};
  for (const o of orders || []) {
    const log = o?.logistics_data;
    if (!log || log.requires_invoice_adjustment !== true) continue;
    const invoiceKey = String(o.invoice_id || log.unified_invoice_id || '').trim();
    if (!invoiceKey || !o.id) continue;

    const existing = map[invoiceKey] || {
      orderIds: [],
      sequenceIds: [],
      adjustedAt: null,
      adjustedBy: null,
    };

    if (!existing.orderIds.includes(o.id)) {
      existing.orderIds.push(o.id);
    }
    if (typeof o.sequence_id === 'number' && !existing.sequenceIds.includes(o.sequence_id)) {
      existing.sequenceIds.push(o.sequence_id);
    }
    const adjAt = typeof log.requires_invoice_adjustment_at === 'string' ? log.requires_invoice_adjustment_at : null;
    if (adjAt && (!existing.adjustedAt || adjAt > existing.adjustedAt)) {
      existing.adjustedAt = adjAt;
      existing.adjustedBy =
        typeof log.requires_invoice_adjustment_by === 'string'
          ? log.requires_invoice_adjustment_by
          : existing.adjustedBy;
    }

    map[invoiceKey] = existing;
  }
  return map;
}
