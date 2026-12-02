export const COST_CRITICAL_MAX_DAYS = 15;
export const COST_WARNING_MIN_DAYS = 11;

export type CostAndonStatus =
    | 'CRITICAL_NO_COST'
    | 'CRITICAL_EXPIRED'
    | 'WARNING_DUE_SOON'
    | 'FRESH';

export interface CostAndonEvaluation {
    status: CostAndonStatus;
    daysOld: number;
    isBlocked: boolean;
    isWarning: boolean;
}

/**
 * Evaluates commercial cost freshness against the 2-band Andon SLA:
 * - No cost (<= 0) or > 15 days -> CRITICAL (hidden from Hogar storefront & blocked in quotes)
 * - 11 to 15 days -> WARNING_DUE_SOON (<= 5 days before blocking)
 * - 0 to 10 days -> FRESH
 */
export function evaluateCostAndonStatus(
    manualCost: number | string | null | undefined,
    updatedAtIso: string | null | undefined,
    referenceMs: number = Date.now()
): CostAndonEvaluation {
    const numericCost = Number(manualCost);
    if (!Number.isFinite(numericCost) || numericCost <= 0) {
        return {
            status: 'CRITICAL_NO_COST',
            daysOld: 999,
            isBlocked: true,
            isWarning: false
        };
    }

    if (!updatedAtIso) {
        return {
            status: 'CRITICAL_EXPIRED',
            daysOld: 999,
            isBlocked: true,
            isWarning: false
        };
    }

    const parsedMs = new Date(updatedAtIso).getTime();
    if (!Number.isFinite(parsedMs)) {
        return {
            status: 'CRITICAL_EXPIRED',
            daysOld: 999,
            isBlocked: true,
            isWarning: false
        };
    }

    const daysOld = Math.max(0, Math.floor((referenceMs - parsedMs) / 86_400_000));
    if (daysOld > COST_CRITICAL_MAX_DAYS) {
        return {
            status: 'CRITICAL_EXPIRED',
            daysOld,
            isBlocked: true,
            isWarning: false
        };
    }

    if (daysOld >= COST_WARNING_MIN_DAYS) {
        return {
            status: 'WARNING_DUE_SOON',
            daysOld,
            isBlocked: false,
            isWarning: true
        };
    }

    return {
        status: 'FRESH',
        daysOld,
        isBlocked: false,
        isWarning: false
    };
}

/**
 * Prevents pre-digital 2025 imports or unitless bulk purchases from poisoning per-Kg costs.
 */
export function isSafePurchaseForCost(
    purchase: { is_pre_digital_entry?: boolean | null; purchase_unit?: string | null },
    productUnitOfMeasure?: string | null
): boolean {
    if (purchase.is_pre_digital_entry === true) {
        return false;
    }

    const uom = String(productUnitOfMeasure || '').trim().toLowerCase();
    const isKgProduct = ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'].includes(uom);
    if (isKgProduct && (!purchase.purchase_unit || !String(purchase.purchase_unit).trim())) {
        return false;
    }

    return true;
}
