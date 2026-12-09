import { diffBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';

const DATE_ONLY_EXACT_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_WITH_TZ_RE =
    /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?)$/i;

export const LOCKED_STATUSES_FOR_DELIVERY_DATE_RATIFICATION = [
    'picking',
    'shipped',
    'in_transit',
    'delivered',
    'cancelled',
    'rejected',
] as const;

export interface DeliveryDateLockMeta {
    status?: string | null;
    invoice_id?: string | null;
    billing_cut_id?: string | null;
}

function isValidGregorianDate(yyyyMmDd: string): boolean {
    if (!DATE_ONLY_EXACT_RE.test(yyyyMmDd)) return false;
    const year = Number(yyyyMmDd.slice(0, 4));
    const month = Number(yyyyMmDd.slice(5, 7));
    const day = Number(yyyyMmDd.slice(8, 10));
    if (!Number.isInteger(year) || year < 1970 || year > 2199 || month < 1 || month > 12 || day < 1) {
        return false;
    }
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const daysByMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysByMonth[month - 1];
}

export function normalizeDateOnly(value?: string | null): string | null {
    if (!value || typeof value !== 'string') return null;
    const trimmed = value.trim();
    const prefix = trimmed.slice(0, 10);
    if (!isValidGregorianDate(prefix)) return null;
    if (DATE_ONLY_EXACT_RE.test(trimmed)) return trimmed;
    if (!ISO_TIMESTAMP_WITH_TZ_RE.test(trimmed)) return null;
    const bogotaDate = getBogotaDateString(trimmed);
    return isValidGregorianDate(bogotaDate) ? bogotaDate : null;
}

export function isOrderLockedForDeliveryDateRatification(
    meta?: DeliveryDateLockMeta | null
): boolean {
    if (!meta) return false;
    if (meta.invoice_id || meta.billing_cut_id) return true;
    const status = typeof meta.status === 'string' ? meta.status.trim().toLowerCase() : '';
    return (LOCKED_STATUSES_FOR_DELIVERY_DATE_RATIFICATION as readonly string[]).includes(status);
}

export function shouldPromptDeliveryDateRatificationOnPrint(
    deliveryDate?: string | null,
    todayBogota: string = getBogotaDateString(),
    lockMeta?: DeliveryDateLockMeta | null
): boolean {
    if (isOrderLockedForDeliveryDateRatification(lockMeta)) return false;
    const normDelivery = normalizeDateOnly(deliveryDate);
    const normToday = normalizeDateOnly(todayBogota);
    if (!normDelivery || !normToday) return false;
    const diff = diffBogotaDays(normToday, normDelivery);
    return Number.isFinite(diff) && diff > 0;
}

export function hasNonWorkingDayJump(
    deliveryDate?: string | null,
    todayBogota: string = getBogotaDateString()
): boolean {
    const normDelivery = normalizeDateOnly(deliveryDate);
    const normToday = normalizeDateOnly(todayBogota);
    if (!normDelivery || !normToday) return false;
    const diff = diffBogotaDays(normToday, normDelivery);
    return Number.isFinite(diff) && diff >= 2;
}

export function formatShortDeliveryDateLabel(deliveryDate?: string | null): string {
    const norm = normalizeDateOnly(deliveryDate);
    if (!norm) return '';
    const raw = formatBogotaDate(
        norm,
        { weekday: 'short', day: '2-digit', month: 'short' },
        ''
    );
    if (!raw) return '';
    const cleaned = raw.replace(/\./g, '').replace(',', '').replace(/\s+/g, ' ').trim();
    return cleaned
        .split(' ')
        .filter((part) => part.toLowerCase() !== 'de')
        .map((part) => (part.length > 0 && /^[a-záéíóúñ]/i.test(part) ? part[0].toUpperCase() + part.slice(1) : part))
        .join(' ');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function applyDeliveryDateChangeSpaceReset<T extends Record<string, unknown>>(
    effectiveUpdates: T,
    existingLogistics?: Record<string, unknown> | null
): T & { warehouse_spaces: never[]; logistics_data: Record<string, unknown> } {
    const safeExisting = isPlainRecord(existingLogistics) ? existingLogistics : {};
    const safeIncoming = isPlainRecord(effectiveUpdates.logistics_data) ? effectiveUpdates.logistics_data : {};
    const baseLog: Record<string, unknown> = {
        ...safeExisting,
        ...safeIncoming,
    };
    if (safeExisting.dispatch_snapshot !== undefined && safeIncoming.dispatch_snapshot === undefined) {
        baseLog.dispatch_snapshot = safeExisting.dispatch_snapshot;
    }
    delete baseLog.spaces_locked_at;
    delete baseLog.spaces_locked_reason;
    delete baseLog.assigned_space_label;
    return {
        ...effectiveUpdates,
        warehouse_spaces: [],
        logistics_data: baseLog,
    };
}
