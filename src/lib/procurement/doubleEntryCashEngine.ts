export type CashBudgetStatus =
  | 'authorized'
  | 'pending'
  | 'closed'
  | 'pending_acceptance'
  | 'accepted'
  | 'pending_close'
  | 'closed_verified'
  | 'disputed';

export const ACTIVE_CASH_BUDGET_STATUSES: CashBudgetStatus[] = ['authorized', 'accepted'];

export const OPERATIONAL_BUYER_ROLES = [
  'COMPRADOR',
  'COORDINADOR DE OPERACIONES',
  'LIDER DE INVENTARIO',
  'operations',
  'admin',
  'sys_admin',
  'web_admin',
  'TESORERO',
] as const;

export interface SublistAssignmentEntry {
  buyer_id: string | null;
  buyer_name: string;
}

export type SublistAssignmentMap = Record<string, SublistAssignmentEntry>;

export interface CashRolloverPolicy {
  max_consecutive_days: number;
  max_rollover_amount: number;
  price_alert_threshold_pct: number;
}

export const DEFAULT_CASH_ROLLOVER_POLICY: CashRolloverPolicy = {
  max_consecutive_days: 0,
  max_rollover_amount: 0,
  price_alert_threshold_pct: 15,
};

export interface PurchaseAnomaly {
  type: 'overprice' | 'qty_mismatch' | 'credit_paid_cash';
  severity: 'red' | 'amber';
  purchaseId?: string;
  productId: string;
  productName?: string;
  message: string;
  diffValue?: number;
}

export interface EvaluablePurchase {
  id?: string;
  product_id: string;
  product_name?: string;
  purchase_unit?: string | null;
  provider_id?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  total_cost?: number | null;
  payment_method?: string | null;
  voided_at?: string | null;
}

export function isActiveCashBudgetStatus(status?: string | null): boolean {
  return status === 'authorized' || status === 'accepted';
}

export function filterLivePurchases<T extends { voided_at?: string | null }>(purchases: T[]): T[] {
  return (purchases || []).filter((p) => p.voided_at == null);
}

export interface EvaluableCashMovement {
  id?: string;
  type?: string | null;
  category?: string | null;
  amount?: number | null;
  payment_method?: string | null;
  budget_id?: string | null;
  audit_status?: string | null;
}

export function summarizeCashMovementsForBalance(movements: EvaluableCashMovement[]): {
  cashExpenses: number;
  creditExpenses: number;
  coqRecoveries: number;
} {
  let cashExpenses = 0;
  let creditExpenses = 0;
  let coqRecoveries = 0;

  for (const m of movements || []) {
    if (!m) continue;
    if (String(m.audit_status || '').toLowerCase() === 'rejected') continue;
    const amt = Number(m.amount) || 0;
    if (amt <= 0) continue;
    const type = String(m.type || '').toLowerCase();
    const payMethod = String(m.payment_method || 'cash').toLowerCase();
    const category = String(m.category || '').toLowerCase();

    if (type === 'expense') {
      if (payMethod === 'credit') {
        creditExpenses += amt;
      } else {
        cashExpenses += amt;
      }
    } else if (type === 'income' && category === 'coq_recovery') {
      coqRecoveries += amt;
    }
  }

  return { cashExpenses, creditExpenses, coqRecoveries };
}

export function evaluateCashBalance(input: {
  rolloverIn: number;
  delivered: number;
  cashSpent: number;
  creditSpent: number;
  cashExpenses?: number;
  coqRecoveries?: number;
}): {
  totalAvailable: number;
  expectedCashInHand: number;
  creditTotal: number;
  cashExpenses: number;
  coqRecoveries: number;
} {
  const rolloverIn = Number(input.rolloverIn) || 0;
  const delivered = Number(input.delivered) || 0;
  const cashSpent = Number(input.cashSpent) || 0;
  const creditSpent = Number(input.creditSpent) || 0;
  const cashExpenses = Number(input.cashExpenses) || 0;
  const coqRecoveries = Number(input.coqRecoveries) || 0;
  const totalAvailable = rolloverIn + delivered;
  return {
    totalAvailable,
    expectedCashInHand: totalAvailable - cashSpent - cashExpenses + coqRecoveries,
    creditTotal: creditSpent,
    cashExpenses,
    coqRecoveries,
  };
}

export function buildWeeklyMedianKey(productId: string, purchaseUnit?: string | null): string {
  const normUnit = String(purchaseUnit || 'kg').trim().toLowerCase() || 'kg';
  return `${productId}__${normUnit}`;
}

export function computeWeeklyMedianPriceByProduct(
  purchases: Array<{
    product_id: string;
    purchase_unit?: string | null;
    unit_price?: number | null;
    created_at?: string | null;
    status?: string | null;
    voided_at?: string | null;
  }>
): Record<string, number> {
  const pricesByKey: Record<string, number[]> = {};
  for (const p of purchases || []) {
    if (!p || p.voided_at != null) continue;
    if (String(p.status || '').toLowerCase() === 'rejected') continue;
    const price = Number(p.unit_price) || 0;
    if (!p.product_id || price <= 0) continue;
    const key = buildWeeklyMedianKey(p.product_id, p.purchase_unit);
    if (!pricesByKey[key]) pricesByKey[key] = [];
    pricesByKey[key].push(price);
  }

  const medians: Record<string, number> = {};
  for (const [key, arr] of Object.entries(pricesByKey)) {
    arr.sort((a, b) => a - b);
    const mid = Math.floor(arr.length / 2);
    medians[key] =
      arr.length % 2 === 1
        ? arr[mid]
        : (arr[mid - 1] + arr[mid]) / 2;
  }
  return medians;
}

export function detectPurchaseAnomalies(input: {
  purchases: EvaluablePurchase[];
  receptionByProduct?: Record<string, number>;
  referencePriceByProduct?: Record<string, number>;
  weeklyMedianByProductUnit?: Record<string, number>;
  providerTypeById?: Record<string, string>;
  priceAlertPct?: number;
}): PurchaseAnomaly[] {
  const livePurchases = filterLivePurchases(input.purchases);
  const receptionByProduct = input.receptionByProduct || {};
  const referencePriceByProduct = input.referencePriceByProduct || {};
  const weeklyMedianByProductUnit = input.weeklyMedianByProductUnit || {};
  const providerTypeById = input.providerTypeById || {};
  const priceAlertPct = Number(input.priceAlertPct) > 0 ? Number(input.priceAlertPct) : 15;

  const anomalies: PurchaseAnomaly[] = [];
  const purchasedQtyByProduct: Record<string, { qty: number; name?: string }> = {};

  for (const p of livePurchases) {
    const prodId = p.product_id;
    const qty = Number(p.quantity) || 0;
    const unitPrice = Number(p.unit_price) || 0;
    const payMethod = (p.payment_method || 'cash').toLowerCase();

    if (!purchasedQtyByProduct[prodId]) {
      purchasedQtyByProduct[prodId] = { qty: 0, name: p.product_name };
    }
    purchasedQtyByProduct[prodId].qty += qty;

    // (a) Sobreprecio vs mediana 7 días por (product_id, purchase_unit) con fallback a referencia (> +priceAlertPct%)
    const medianKey = buildWeeklyMedianKey(prodId, p.purchase_unit);
    const weeklyMedian = Number(weeklyMedianByProductUnit[medianKey]) || 0;
    const refPrice = weeklyMedian > 0 ? weeklyMedian : (Number(referencePriceByProduct[prodId]) || 0);
    const refLabel = weeklyMedian > 0 ? 'mediana 7d' : 'ref';
    if (refPrice > 0 && unitPrice > refPrice * (1 + priceAlertPct / 100)) {
      const pctOver = Math.round(((unitPrice - refPrice) / refPrice) * 100);
      anomalies.push({
        type: 'overprice',
        severity: 'red',
        purchaseId: p.id,
        productId: prodId,
        productName: p.product_name,
        diffValue: pctOver,
        message: `Sobreprecio +${pctOver}% ($${unitPrice.toLocaleString('es-CO')} vs ${refLabel} $${Math.round(refPrice).toLocaleString('es-CO')})`,
      });
    }

    // (b) Proveedor de crédito pagado en efectivo
    if (p.provider_id && providerTypeById[p.provider_id] === 'credito' && payMethod === 'cash') {
      anomalies.push({
        type: 'credit_paid_cash',
        severity: 'amber',
        purchaseId: p.id,
        productId: prodId,
        productName: p.product_name,
        message: 'Proveedor con acuerdo a crédito pagado en efectivo.',
      });
    }
  }

  // (c) Desfase de cantidad contra recepción en báscula (> 5% tolerancia cuando existe recepción > 0)
  for (const [prodId, recQtyRaw] of Object.entries(receptionByProduct)) {
    const recQty = Number(recQtyRaw) || 0;
    if (recQty <= 0) continue;
    const purchasedInfo = purchasedQtyByProduct[prodId];
    if (!purchasedInfo || purchasedInfo.qty <= 0) continue;

    const diff = purchasedInfo.qty - recQty;
    const ratio = Math.abs(diff) / Math.max(purchasedInfo.qty, 1);
    if (ratio > 0.05) {
      anomalies.push({
        type: 'qty_mismatch',
        severity: 'red',
        productId: prodId,
        productName: purchasedInfo.name,
        diffValue: Math.round(diff * 100) / 100,
        message: `Desfase báscula: comprado ${purchasedInfo.qty} vs recibido ${recQty}`,
      });
    }
  }

  return anomalies;
}

export function parseAppSettingJson<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}
