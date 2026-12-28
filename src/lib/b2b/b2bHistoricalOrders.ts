import { formatBogotaDate, getBogotaDateString, parseBogotaDate } from '../dateUtils';

export type WeekdayFilterKey = 'ALL' | 1 | 2 | 3 | 4 | 5 | 6 | 0;

export interface BogotaWeekdayMeta {
    key: Exclude<WeekdayFilterKey, 'ALL'>;
    shortEs: string;
    shortEn: string;
    fullEs: string;
    fullEn: string;
}

export const BOGOTA_WEEKDAYS: ReadonlyArray<BogotaWeekdayMeta> = [
    { key: 1, shortEs: 'Lun', shortEn: 'Mon', fullEs: 'Lunes', fullEn: 'Monday' },
    { key: 2, shortEs: 'Mar', shortEn: 'Tue', fullEs: 'Martes', fullEn: 'Tuesday' },
    { key: 3, shortEs: 'Mié', shortEn: 'Wed', fullEs: 'Miércoles', fullEn: 'Wednesday' },
    { key: 4, shortEs: 'Jue', shortEn: 'Thu', fullEs: 'Jueves', fullEn: 'Thursday' },
    { key: 5, shortEs: 'Vie', shortEn: 'Fri', fullEs: 'Viernes', fullEn: 'Friday' },
    { key: 6, shortEs: 'Sáb', shortEn: 'Sat', fullEs: 'Sábado', fullEn: 'Saturday' },
    { key: 0, shortEs: 'Dom', shortEn: 'Sun', fullEs: 'Domingo', fullEn: 'Sunday' },
];

const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface HistoricalOrderProductRaw {
    id?: string;
    accounting_id?: string | number | null;
    name?: string | null;
    name_en?: string | null;
    unit_of_measure?: string | null;
    weight_kg?: number | null;
    image_url?: string | null;
}

export interface HistoricalOrderItemRaw {
    id?: string;
    product_id?: string | null;
    quantity?: number | string | null;
    unit_price?: number | string | null;
    unit?: string | null;
    nickname?: string | null;
    product_name?: string | null;
    product_name_en?: string | null;
    products?: HistoricalOrderProductRaw | HistoricalOrderProductRaw[] | null;
}

export interface HistoricalOrderRaw {
    id: string;
    sequence_id?: number | string | null;
    sequence_number?: number | string | null;
    profile_id?: string | null;
    created_at?: string | null;
    delivery_date?: string | null;
    subtotal?: number | string | null;
    total?: number | string | null;
    status?: string | null;
    order_items?: HistoricalOrderItemRaw[] | null;
}

export interface HistoricalOrderSummary {
    id: string;
    orderNumberLabel: string;
    effectiveDateIso: string;
    weekday: Exclude<WeekdayFilterKey, 'ALL'> | null;
    weekdayShort: string;
    dateShort: string;
    itemCount: number;
    totalCop: number;
    previewNames: string[];
    remainingNamesCount: number;
    isZeroTotal: boolean;
    order: HistoricalOrderRaw;
}

function resolveValidBogotaWeekday(dateIso: string): Exclude<WeekdayFilterKey, 'ALL'> | null {
    if (!DATE_ONLY_REGEX.test(dateIso)) return null;
    const parsed = parseBogotaDate(dateIso);
    if (Number.isNaN(parsed.getTime())) return null;
    if (getBogotaDateString(parsed) !== dateIso) return null;
    return parsed.getUTCDay() as Exclude<WeekdayFilterKey, 'ALL'>;
}

function formatDateShort(dateIso: string, weekday: Exclude<WeekdayFilterKey, 'ALL'> | null, isEn: boolean): string {
    if (weekday === null) return '';
    if (!isEn) {
        return formatBogotaDate(dateIso, { day: 'numeric', month: 'short' }, '');
    }
    const match = dateIso.match(DATE_ONLY_REGEX);
    if (!match) return '';
    const monthIndex = Number(match[2]) - 1;
    const dayNum = Number(match[3]);
    const monthLabel = MONTH_SHORT_EN[monthIndex];
    if (!monthLabel || !Number.isFinite(dayNum)) return '';
    return `${dayNum} ${monthLabel}`;
}

export function summarizeHistoricalOrder(
    ord: HistoricalOrderRaw,
    fallbackIndex: number,
    locale: string = 'es'
): HistoricalOrderSummary {
    const isEn = locale === 'en';
    const orderNumberLabel = `#${ord.sequence_id || ord.sequence_number || fallbackIndex}`;

    const rawDelivery = typeof ord.delivery_date === 'string' ? ord.delivery_date.trim() : '';
    const rawCreated = typeof ord.created_at === 'string' ? ord.created_at.trim() : '';
    const rawDate = rawDelivery || rawCreated;
    const effectiveDateIso = rawDate ? getBogotaDateString(rawDate) : '';

    const weekday = resolveValidBogotaWeekday(effectiveDateIso);
    const weekdayMeta = weekday !== null ? BOGOTA_WEEKDAYS.find((w) => w.key === weekday) : undefined;
    const weekdayShort = weekdayMeta ? (isEn ? weekdayMeta.shortEn : weekdayMeta.shortEs) : '';
    const dateShort = formatDateShort(effectiveDateIso, weekday, isEn);

    const rawItems = Array.isArray(ord.order_items) ? ord.order_items : [];
    const positiveItems = rawItems.filter((it) => Number(it?.quantity || 0) > 0);
    const itemCount = positiveItems.length > 0 ? positiveItems.length : rawItems.length;

    const rawTotal = Number(ord.total ?? ord.subtotal ?? 0);
    const totalCop =
        Number.isFinite(rawTotal) && rawTotal > 0
            ? rawTotal
            : rawItems.reduce((acc, it) => {
                  const q = Number(it?.quantity || 0);
                  const p = Number(it?.unit_price || 0);
                  const line = q * p;
                  return Number.isFinite(line) && line > 0 ? acc + line : acc;
              }, 0);
    const isZeroTotal = !Number.isFinite(totalCop) || totalCop <= 0;

    const nameSourceItems = positiveItems.length > 0 ? positiveItems : rawItems;
    const seen = new Set<string>();
    const uniqueNames: string[] = [];

    for (const it of nameSourceItems) {
        const p = Array.isArray(it?.products) ? it.products[0] : it?.products;
        const candidate = isEn
            ? p?.name_en || p?.name || it?.product_name_en || it?.product_name || it?.nickname || ''
            : p?.name || it?.product_name || it?.nickname || '';
        const clean = typeof candidate === 'string' ? candidate.trim() : '';
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueNames.push(clean);
    }

    const previewNames = uniqueNames.slice(0, 3);
    const remainingNamesCount = Math.max(0, uniqueNames.length - previewNames.length);

    return {
        id: String(ord.id || ''),
        orderNumberLabel,
        effectiveDateIso,
        weekday,
        weekdayShort,
        dateShort,
        itemCount,
        totalCop: Number.isFinite(totalCop) ? totalCop : 0,
        previewNames,
        remainingNamesCount,
        isZeroTotal,
        order: ord,
    };
}

export function buildHistoricalOrderSummaries(
    orders: HistoricalOrderRaw[],
    locale: string = 'es'
): HistoricalOrderSummary[] {
    if (!Array.isArray(orders)) return [];
    const filtered = orders.filter((ord) => String(ord?.status || '').toLowerCase() !== 'cancelled');
    return filtered.map((ord, idx) => summarizeHistoricalOrder(ord, filtered.length - idx, locale));
}

export function getAvailableWeekdays(
    summaries: HistoricalOrderSummary[],
    locale: string = 'es'
): Array<{ key: Exclude<WeekdayFilterKey, 'ALL'>; label: string; count: number }> {
    const isEn = locale === 'en';
    const counts = new Map<Exclude<WeekdayFilterKey, 'ALL'>, number>();
    for (const summary of summaries) {
        if (summary.weekday === null) continue;
        counts.set(summary.weekday, (counts.get(summary.weekday) || 0) + 1);
    }
    return BOGOTA_WEEKDAYS.filter((w) => (counts.get(w.key) || 0) > 0).map((w) => ({
        key: w.key,
        label: isEn ? w.shortEn : w.shortEs,
        count: counts.get(w.key) || 0,
    }));
}

export function filterHistoricalOrdersByWeekday(
    summaries: HistoricalOrderSummary[],
    weekdayFilter: WeekdayFilterKey
): HistoricalOrderSummary[] {
    if (weekdayFilter === 'ALL') return summaries;
    return summaries.filter((s) => s.weekday === weekdayFilter);
}
