import { CATEGORY_MAP } from '@/lib/constants';
import {
    addBogotaDays,
    diffBogotaDays,
    getBogotaDateString,
    getBogotaHour,
    parseBogotaDate,
} from '@/lib/dateUtils';
import type {
    B2BConsumptionGranularity,
    B2BConsumptionHistoryPoint,
    B2BConsumptionParetoItem,
    B2BConsumptionTimeRange,
} from '@/lib/b2b/b2bDashboardTypes';

const MONTHS_SHORT_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface DailyConsumptionBucket {
    rawDate: string;
    cop: number;
    kg: number;
    ordersCount: number;
    hasBulkImport: boolean;
}

export interface RawParetoProductInput {
    id: string;
    accounting_id: number | string | null;
    name: string;
    image: string;
    unit: string;
    categoryCode: string;
    totalQuantity: number;
    totalKg: number;
    totalRevenue: number;
    ordersCount: number;
    product: {
        id: string;
        accounting_id: number | string | null;
        name: string;
        name_en?: string | null;
        unit_of_measure: string;
        image_url?: string | null;
        category?: string | null;
    };
}

/**
 * Resolves full Spanish category display name from CATEGORY_MAP without exposing 2-letter codes.
 */
export function resolveCategoryDisplayName(rawCategory: string | null | undefined): string {
    const trimmed = String(rawCategory || '').trim();
    if (!trimmed) return 'Otros';
    const upper = trimmed.toUpperCase();
    if (CATEGORY_MAP[upper]) return CATEGORY_MAP[upper];
    const matchedFull = Object.values(CATEGORY_MAP).find(
        (label) => label.toLowerCase() === trimmed.toLowerCase()
    );
    if (matchedFull) return matchedFull;
    if (trimmed.length <= 2) return 'Otros';
    return trimmed;
}

/**
 * Resolves chart aggregation granularity from time range and distinct active days.
 */
export function resolveConsumptionGranularity(
    timeRange: B2BConsumptionTimeRange,
    distinctDaysCount: number
): B2BConsumptionGranularity {
    if (distinctDaysCount <= 15 || timeRange === '30days') return 'day';
    if (timeRange === '3months') return 'week';
    return 'month';
}

/**
 * Computes average days between distinct Bogota delivery/order dates.
 * Returns null when fewer than 2 distinct valid dates exist.
 */
export function computeAvgDaysBetweenDates(rawDates: string[]): number | null {
    const uniqueSorted = Array.from(
        new Set(rawDates.map((d) => String(d || '').trim()).filter((d) => DATE_ONLY_RE.test(d)))
    ).sort((a, b) => a.localeCompare(b));

    if (uniqueSorted.length < 2) return null;

    let totalDiff = 0;
    let validPairs = 0;
    for (let i = 1; i < uniqueSorted.length; i++) {
        const diff = diffBogotaDays(uniqueSorted[i - 1], uniqueSorted[i]);
        if (diff !== null && diff > 0) {
            totalDiff += diff;
            validPairs++;
        }
    }
    if (validPairs === 0) return null;
    return Math.round((totalDiff / validPairs) * 10) / 10;
}

function formatDayShort(dateStr: string): string {
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const monthIdx = parseInt(parts[1], 10) - 1;
    return `${parts[2]} ${MONTHS_SHORT_ES[monthIdx] || ''}`.trim();
}

function formatMonthLabel(yearMonth: string, includeYear: boolean): string {
    const parts = yearMonth.split('-');
    if (parts.length !== 2) return yearMonth;
    const monthIdx = parseInt(parts[1], 10) - 1;
    const monthName = MONTHS_SHORT_ES[monthIdx] || parts[1];
    return includeYear ? `${monthName} ${parts[0]}` : monthName;
}

function resolveMondayOfWeekBogota(dateStr: string): string {
    const parsed = parseBogotaDate(dateStr);
    if (!parsed) return dateStr;
    const utcDay = parsed.getUTCDay(); // 0=Sun..6=Sat (12:00-05:00 = 17:00Z same weekday)
    const offsetFromMonday = utcDay === 0 ? -6 : 1 - utcDay;
    return addBogotaDays(dateStr, offsetFromMonday);
}

/**
 * Aggregates daily consumption buckets by day/week/month with unique multi-year keys and outlier detection.
 */
export function aggregateConsumptionHistory(
    dailyBuckets: DailyConsumptionBucket[],
    granularity: B2BConsumptionGranularity
): B2BConsumptionHistoryPoint[] {
    const valid = dailyBuckets
        .filter((b) => DATE_ONLY_RE.test(b.rawDate))
        .sort((a, b) => a.rawDate.localeCompare(b.rawDate));

    if (valid.length === 0) return [];

    const years = new Set(valid.map((b) => b.rawDate.slice(0, 4)));
    const spansMultiYear = years.size > 1;

    const grouped = new Map<
        string,
        { key: string; date: string; rawDate: string; cop: number; kg: number; ordersCount: number; hasBulkImport: boolean }
    >();

    for (const b of valid) {
        let key = b.rawDate;
        let label = formatDayShort(b.rawDate);
        if (spansMultiYear && granularity === 'day') {
            label = `${label} ${b.rawDate.slice(2, 4)}`;
        }

        if (granularity === 'week') {
            const monday = resolveMondayOfWeekBogota(b.rawDate);
            key = `W:${monday}`;
            label = `Sem ${formatDayShort(monday)}`;
            if (spansMultiYear) label = `${label} '${monday.slice(2, 4)}`;
        } else if (granularity === 'month') {
            const ym = b.rawDate.slice(0, 7);
            key = `M:${ym}`;
            label = formatMonthLabel(ym, true);
        }

        const existing = grouped.get(key);
        if (!existing) {
            grouped.set(key, {
                key,
                date: label,
                rawDate: b.rawDate,
                cop: b.cop,
                kg: b.kg,
                ordersCount: b.ordersCount,
                hasBulkImport: b.hasBulkImport,
            });
        } else {
            existing.cop += b.cop;
            existing.kg += b.kg;
            existing.ordersCount += b.ordersCount;
            existing.hasBulkImport = existing.hasBulkImport || b.hasBulkImport;
        }
    }

    const points = Array.from(grouped.values()).sort((a, b) => a.rawDate.localeCompare(b.rawDate));

    let medianCop = 0;
    if (points.length >= 4) {
        const sortedCops = points.map((p) => p.cop).sort((a, b) => a - b);
        const mid = Math.floor(sortedCops.length / 2);
        medianCop =
            sortedCops.length % 2 === 0
                ? (sortedCops[mid - 1] + sortedCops[mid]) / 2
                : sortedCops[mid];
    }

    return points.map((p) => ({
        key: p.key,
        date: p.date,
        rawDate: p.rawDate,
        cop: Math.round(p.cop),
        kg: Math.round(p.kg * 100) / 100,
        ordersCount: p.ordersCount,
        avgPricePerKg: p.kg > 0 ? Math.round(p.cop / p.kg) : 0,
        isOutlier: points.length >= 4 && medianCop > 0 && p.cop > medianCop * 2.5,
        hasBulkImport: p.hasBulkImport,
    }));
}

/**
 * Computes Pareto 80/20 ABC classification using consistent revenue & Kg denominators.
 * Preserves shareQtyPct/cumulativeQtyPct aliases for backwards compatibility.
 */
export function computeParetoAbcProducts(
    items: RawParetoProductInput[],
    totalItemsRevenue: number,
    totalKg: number
): B2BConsumptionParetoItem[] {
    const sorted = [...items].sort(
        (a, b) => b.totalRevenue - a.totalRevenue || b.totalKg - a.totalKg || b.totalQuantity - a.totalQuantity
    );

    const revDenom = totalItemsRevenue > 0 ? totalItemsRevenue : sorted.reduce((s, it) => s + it.totalRevenue, 0);
    const kgDenom = totalKg > 0 ? totalKg : sorted.reduce((s, it) => s + it.totalKg, 0);

    let runningRev = 0;
    let runningKg = 0;

    return sorted.map((p) => {
        runningRev += p.totalRevenue;
        runningKg += p.totalKg;

        const shareRevenuePct = revDenom > 0 ? (p.totalRevenue / revDenom) * 100 : 0;
        const cumulativeRevenuePct = revDenom > 0 ? Math.min(100, (runningRev / revDenom) * 100) : 0;
        const shareKgPct = kgDenom > 0 ? (p.totalKg / kgDenom) * 100 : 0;
        const cumulativeKgPct = kgDenom > 0 ? Math.min(100, (runningKg / kgDenom) * 100) : 0;

        let paretoClass: 'A' | 'B' | 'C' = 'C';
        if (cumulativeRevenuePct <= 80 || shareRevenuePct >= 80) {
            paretoClass = 'A';
        } else if (cumulativeRevenuePct <= 95) {
            paretoClass = 'B';
        }

        return {
            id: p.id,
            accounting_id: p.accounting_id,
            name: p.name,
            image: p.image,
            unit: p.unit,
            categoryCode: p.categoryCode,
            category: resolveCategoryDisplayName(p.categoryCode),
            totalQuantity: p.totalQuantity,
            totalKg: Math.round(p.totalKg * 100) / 100,
            totalRevenue: Math.round(p.totalRevenue),
            avgUnitPrice: p.totalQuantity > 0 ? Math.round(p.totalRevenue / p.totalQuantity) : 0,
            ordersCount: p.ordersCount,
            shareRevenuePct,
            cumulativeRevenuePct,
            shareKgPct,
            cumulativeKgPct,
            shareQtyPct: shareKgPct,
            cumulativeQtyPct: cumulativeKgPct,
            paretoClass,
            product: p.product,
        };
    });
}

/**
 * Generates a smooth monotone cubic Bezier SVG path (Fritsch-Carlson) clamped to baselineY
 * so curves never overshoot below the X axis.
 */
export function buildMonotoneCubicSvgPath(
    points: Array<{ x: number; y: number }>,
    baselineY: number
): string {
    if (points.length === 0) return '';
    if (points.length === 1) {
        return `M ${points[0].x.toFixed(2)} ${Math.min(baselineY, points[0].y).toFixed(2)}`;
    }

    const n = points.length;
    const dx: number[] = new Array(n - 1);
    const slopes: number[] = new Array(n - 1);

    for (let i = 0; i < n - 1; i++) {
        dx[i] = Math.max(1e-6, points[i + 1].x - points[i].x);
        slopes[i] = (points[i + 1].y - points[i].y) / dx[i];
    }

    const tangents: number[] = new Array(n);
    tangents[0] = slopes[0];
    tangents[n - 1] = slopes[n - 2];

    for (let i = 1; i < n - 1; i++) {
        if (slopes[i - 1] * slopes[i] <= 0) {
            tangents[i] = 0;
        } else {
            tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
        }
    }

    for (let i = 0; i < n - 1; i++) {
        if (Math.abs(slopes[i]) < 1e-6) {
            tangents[i] = 0;
            tangents[i + 1] = 0;
        } else {
            const a = tangents[i] / slopes[i];
            const b = tangents[i + 1] / slopes[i];
            const sumSq = a * a + b * b;
            if (sumSq > 9) {
                const scale = 3 / Math.sqrt(sumSq);
                tangents[i] = scale * a * slopes[i];
                tangents[i + 1] = scale * b * slopes[i];
            }
        }
    }

    const clampY = (y: number) => Math.min(baselineY, y);
    let path = `M ${points[0].x.toFixed(2)} ${clampY(points[0].y).toFixed(2)}`;

    for (let i = 0; i < n - 1; i++) {
        const h = dx[i];
        const cp1x = points[i].x + h / 3;
        const cp1y = clampY(points[i].y + (tangents[i] * h) / 3);
        const cp2x = points[i + 1].x - h / 3;
        const cp2y = clampY(points[i + 1].y - (tangents[i + 1] * h) / 3);
        const ex = points[i + 1].x;
        const ey = clampY(points[i + 1].y);
        path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    }

    return path;
}

export interface BulkBillingOrderCheckInput {
    originSource?: string | null;
    status?: string | null;
    hasValidInvoice: boolean;
    itemCount: number;
    createdAt?: string | null;
    effectiveDate: string;
    hasExplicitDeliveryDate?: boolean;
    logisticsData?: Record<string, any> | null;
}

/**
 * Identifies consolidated bulk billing Excel uploads (e.g. FACT_1..4) vs normal daily
 * file_upload orders placed the day before or with fewer items.
 */
export function isConsolidatedBulkBillingOrder(input: BulkBillingOrderCheckInput): boolean {
    if (Boolean(input.logisticsData?.is_bulk_billing_import)) {
        return true;
    }
    if (input.originSource !== 'file_upload') return false;
    if (input.hasValidInvoice !== true) return false;
    if (input.status !== 'pending_approval') return false;
    if (input.itemCount < 40) return false;
    if (input.hasExplicitDeliveryDate === false) return false;

    const effectiveDateTrimmed = (input.effectiveDate || '').trim();
    if (!DATE_ONLY_RE.test(effectiveDateTrimmed)) return false;

    const createdDateBogota = getBogotaDateString(input.createdAt);
    if (!createdDateBogota || createdDateBogota < effectiveDateTrimmed) return false;

    const createdHourBogota = getBogotaHour(input.createdAt);
    if (createdHourBogota === null || createdHourBogota < 12) return false;

    return true;
}
