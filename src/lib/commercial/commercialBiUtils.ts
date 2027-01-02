import { formatMoney } from '@/lib/adminTheme';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';

export type BiTimeRange = 'today' | '7d' | '15d' | '30d' | '90d' | 'all';

export interface BiDateRanges {
    startDate: string;
    endDate: string;
    prevStartDate: string;
    prevEndDate: string;
    isAll: boolean;
}

export interface NormalizedItemWeight {
    kg: number;
    nonWeightUnits: number;
}

export interface CostedMarginItemLike {
    product_id: string | null | undefined;
    quantity: number | string | null | undefined;
    unit_price: number | string | null | undefined;
}

export interface CostedMarginSummary {
    costedSales: number;
    uncostedSales: number;
    totalCost: number;
    grossProfit: number;
    marginPct: number | null;
    costCoveragePct: number;
}

const KG_UNITS = new Set(['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos']);
const LB_UNITS = new Set(['lb', 'libra', 'libras']);
const PACK_500G_UNITS = new Set([
    'paquete 500 gramos',
    'paquete 500g',
    'paq 500g',
    '500g',
    '500 gr',
    '500 grs',
    '500 gramos',
]);
const PACK_250G_UNITS = new Set([
    'paquete 250 gramos',
    'paquete 250g',
    'paq 250g',
    '250g',
    '250 gr',
    '250 grs',
    '250 gramos',
]);
const GRAM_UNITS = new Set(['g', 'gr', 'grs', 'gramo', 'gramos']);

function positiveFinite(v?: number): number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Computes Bogota-sovereign calendar ranges (YYYY-MM-DD) for Cockpit BI periods.
 */
export function getBogotaBiDateRanges(
    range: BiTimeRange,
    todayBogota?: string
): BiDateRanges {
    const today = todayBogota || getBogotaDateString();

    switch (range) {
        case 'today': {
            const yesterday = addBogotaDays(today, -1);
            return {
                startDate: today,
                endDate: today,
                prevStartDate: yesterday,
                prevEndDate: yesterday,
                isAll: false,
            };
        }
        case '7d':
            return {
                startDate: addBogotaDays(today, -6),
                endDate: today,
                prevStartDate: addBogotaDays(today, -13),
                prevEndDate: addBogotaDays(today, -7),
                isAll: false,
            };
        case '15d':
            return {
                startDate: addBogotaDays(today, -14),
                endDate: today,
                prevStartDate: addBogotaDays(today, -29),
                prevEndDate: addBogotaDays(today, -15),
                isAll: false,
            };
        case '90d':
            return {
                startDate: addBogotaDays(today, -89),
                endDate: today,
                prevStartDate: addBogotaDays(today, -179),
                prevEndDate: addBogotaDays(today, -90),
                isAll: false,
            };
        case 'all':
            return {
                startDate: '2020-01-01',
                endDate: today,
                prevStartDate: '2019-01-01',
                prevEndDate: '2019-12-31',
                isAll: true,
            };
        case '30d':
        default:
            return {
                startDate: addBogotaDays(today, -29),
                endDate: today,
                prevStartDate: addBogotaDays(today, -59),
                prevEndDate: addBogotaDays(today, -30),
                isAll: false,
            };
    }
}

/**
 * Formats compact COP values using Colombian es-CO conventions without English "B" suffix.
 */
export function formatCompactCopMoney(num: number | null | undefined): string {
    if (num === null || num === undefined || !Number.isFinite(Number(num))) {
        return '$0';
    }
    const value = Number(num);
    const abs = Math.abs(value);
    const sign = value < 0 ? '-' : '';

    if (abs >= 1e12) {
        return `${sign}$${(abs / 1e12).toLocaleString('es-CO', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })} Bill.`;
    }
    if (abs >= 1e9 || Math.round(abs / 1e6) >= 1000) {
        return `${sign}$${Math.round(abs / 1e6).toLocaleString('es-CO')}M`;
    }
    if (abs >= 1e6) {
        const m = abs / 1e6;
        const digits = m >= 10 ? 1 : 2;
        return `${sign}$${m.toLocaleString('es-CO', {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
        })}M`;
    }
    if (abs >= 1e4) {
        return `${sign}$${Math.round(abs / 1e3).toLocaleString('es-CO')}K`;
    }
    return formatMoney(value);
}

/**
 * Converts order item quantities into kilograms with strict precedence for fixed weight units.
 */
export function normalizeItemWeightKg(
    quantity: number | string | null | undefined,
    unit?: string | null,
    productWeightKg?: number | string | null
): NormalizedItemWeight {
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
        return { kg: 0, nonWeightUnits: 0 };
    }

    const u = String(unit || '').trim().toLowerCase().replace(/\s+/g, ' ');

    if (KG_UNITS.has(u)) {
        return { kg: qty, nonWeightUnits: 0 };
    }
    if (LB_UNITS.has(u)) {
        return { kg: qty * 0.5, nonWeightUnits: 0 };
    }
    if (PACK_500G_UNITS.has(u)) {
        return { kg: qty * 0.5, nonWeightUnits: 0 };
    }
    if (PACK_250G_UNITS.has(u)) {
        return { kg: qty * 0.25, nonWeightUnits: 0 };
    }
    if (GRAM_UNITS.has(u)) {
        return { kg: qty / 1000, nonWeightUnits: 0 };
    }

    const pw = Number(productWeightKg);
    if (Number.isFinite(pw) && pw > 0) {
        return { kg: qty * pw, nonWeightUnits: 0 };
    }

    return { kg: 0, nonWeightUnits: qty };
}

/**
 * Summarizes gross profit, margin, and cost coverage across items with positive price and quantity.
 */
export function computeCostedMarginSummary(
    items: ReadonlyArray<CostedMarginItemLike>,
    matrixCostMap: ReadonlyMap<string, number>,
    latestPurchaseMap: ReadonlyMap<string, number>
): CostedMarginSummary {
    let costedSales = 0;
    let uncostedSales = 0;
    let totalCost = 0;

    for (const it of items) {
        const qty = Number(it.quantity);
        const price = Number(it.unit_price);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
            continue;
        }

        const pid = it.product_id || '';
        const unitCost =
            positiveFinite(matrixCostMap.get(pid)) ||
            positiveFinite(latestPurchaseMap.get(pid)) ||
            0;

        if (unitCost > 0) {
            costedSales += qty * price;
            totalCost += qty * unitCost;
        } else {
            uncostedSales += qty * price;
        }
    }

    const grossProfit = costedSales - totalCost;
    const grossItemSales = costedSales + uncostedSales;
    const marginPct =
        costedSales > 0 ? Math.round((grossProfit / costedSales) * 1000) / 10 : null;
    const costCoveragePct =
        grossItemSales > 0
            ? Math.round((costedSales / grossItemSales) * 1000) / 10
            : 0;

    return {
        costedSales,
        uncostedSales,
        totalCost,
        grossProfit,
        marginPct,
        costCoveragePct,
    };
}

/**
 * Executes async tasks with bounded concurrency, stop-dispatch on first error, and preserved order.
 */
export async function runWithConcurrency<T, R>(
    items: ReadonlyArray<T>,
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    if (items.length === 0) {
        return [];
    }

    const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    let failed = false;
    let hasError = false;
    let firstError: unknown = null;

    const runWorker = async () => {
        while (!failed) {
            const idx = nextIndex++;
            if (idx >= items.length) {
                return;
            }
            try {
                results[idx] = await worker(items[idx], idx);
            } catch (err) {
                failed = true;
                if (!hasError) {
                    hasError = true;
                    firstError = err;
                }
                return;
            }
        }
    };

    await Promise.all(Array.from({ length: limit }, () => runWorker()));

    if (hasError) {
        throw firstError;
    }

    return results;
}
