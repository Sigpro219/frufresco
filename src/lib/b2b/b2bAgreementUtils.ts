import { CATEGORY_MAP } from '@/lib/constants';
import { diffBogotaDays, formatBogotaDate } from '@/lib/dateUtils';

export type AgreementLifecycle = 'active' | 'grace_30d' | 'expired_over_30d' | 'future';

export interface AgreementLifecycleInfo {
    lifecycle: AgreementLifecycle;
    isActive: boolean;
    isExpiringSoon: boolean;
    daysRemaining: number | null;
    daysExpired: number;
    label: string;
    tone: 'emerald' | 'amber' | 'red' | 'slate';
}

export interface ParsedAgreementTitle {
    cleanName: string;
    commercialDiscountPct: number | null;
}

export interface B2BClientBillingMeta {
    billingWeightUnit: 'lb' | 'kg';
    agreementDiscountPct: number | null;
}

export interface B2BAgreementItemView {
    id: string;
    product_id: string;
    accounting_id: number | string | null;
    name: string;
    name_en?: string | null;
    unit: string;
    categoryCode: string;
    categoryLabel: string;
    unit_price: number;
    iva_rate: number;
    image_url: string | null;
    options_config?: any;
}

function toDateOnly(value?: string | null): string | null {
    if (!value) return null;
    const raw = String(value).trim();
    if (!raw) return null;
    const datePart = raw.split('T')[0];
    return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : null;
}

export function resolveAgreementLifecycle(
    agreement: {
        start_date?: string | null;
        valid_until?: string | null;
        status?: string | null;
    },
    todayBogota: string
): AgreementLifecycleInfo {
    const startDate = toDateOnly(agreement?.start_date);
    const validUntil = toDateOnly(agreement?.valid_until);

    if (startDate && startDate > todayBogota) {
        const formattedStart = formatBogotaDate(startDate, undefined, startDate);
        return {
            lifecycle: 'future',
            isActive: false,
            isExpiringSoon: false,
            daysRemaining: null,
            daysExpired: 0,
            label: `Inicia el ${formattedStart}`,
            tone: 'slate',
        };
    }

    if (validUntil && validUntil < todayBogota) {
        const daysExpired = Math.max(1, diffBogotaDays(validUntil, todayBogota));
        if (daysExpired <= 30) {
            return {
                lifecycle: 'grace_30d',
                isActive: false,
                isExpiringSoon: false,
                daysRemaining: 0,
                daysExpired,
                label: `Vencido (gracia · hace ${daysExpired} ${daysExpired === 1 ? 'día' : 'días'})`,
                tone: 'amber',
            };
        }
        return {
            lifecycle: 'expired_over_30d',
            isActive: false,
            isExpiringSoon: false,
            daysRemaining: 0,
            daysExpired,
            label: `Vencido (hace ${daysExpired} días)`,
            tone: 'red',
        };
    }

    if (!validUntil) {
        return {
            lifecycle: 'active',
            isActive: true,
            isExpiringSoon: false,
            daysRemaining: null,
            daysExpired: 0,
            label: 'Renovación automática',
            tone: 'emerald',
        };
    }

    const daysRemaining = Math.max(0, diffBogotaDays(todayBogota, validUntil));
    const isExpiringSoon = daysRemaining <= 15;
    if (isExpiringSoon) {
        return {
            lifecycle: 'active',
            isActive: true,
            isExpiringSoon: true,
            daysRemaining,
            daysExpired: 0,
            label: daysRemaining === 0 ? 'Vence hoy' : `Vence pronto · ${daysRemaining} ${daysRemaining === 1 ? 'día' : 'días'}`,
            tone: 'amber',
        };
    }

    return {
        lifecycle: 'active',
        isActive: true,
        isExpiringSoon: false,
        daysRemaining,
        daysExpired: 0,
        label: `Vigente · ${daysRemaining} días`,
        tone: 'emerald',
    };
}

export function mapLifecycleToneToLetterheadBadge(
    tone: AgreementLifecycleInfo['tone']
): 'dark' | 'light' | 'emerald' | 'amber' {
    if (tone === 'emerald') return 'emerald';
    if (tone === 'amber') return 'amber';
    if (tone === 'red') return 'dark';
    return 'light';
}

export function parseAgreementSnapshotName(
    rawName?: string | null,
    profileDiscountPct?: number | null
): ParsedAgreementTitle {
    const raw = String(rawName || '').trim();
    const match = raw.match(/\[DTO_COMERCIAL:\s*(\d+(?:[.,]\d+)?)\s*%\]/i);
    const cleanName = raw
        .replace(/\[DTO_COMERCIAL:\s*\d+(?:[.,]\d+)?\s*%\]/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim() || 'Acuerdo Comercial Institucional';

    let commercialDiscountPct: number | null = null;
    if (match?.[1]) {
        const parsed = Number(match[1].replace(',', '.'));
        if (Number.isFinite(parsed) && parsed > 0) {
            commercialDiscountPct = parsed;
        }
    }
    if (commercialDiscountPct === null && profileDiscountPct !== undefined && profileDiscountPct !== null) {
        const profNum = Number(profileDiscountPct);
        if (Number.isFinite(profNum) && profNum > 0) {
            commercialDiscountPct = profNum;
        }
    }

    return { cleanName, commercialDiscountPct };
}

export function filterAndNormalizeAgreementItems(quoteItems: any[]): B2BAgreementItemView[] {
    if (!Array.isArray(quoteItems)) return [];
    const normalized: B2BAgreementItemView[] = [];

    for (let i = 0; i < quoteItems.length; i++) {
        const it = quoteItems[i];
        const p = Array.isArray(it?.products) ? it.products[0] : it?.products;
        if (p && p.is_active === false) continue;

        const categoryCode = String(p?.category || '').trim().toUpperCase();
        const categoryLabel =
            (categoryCode && CATEGORY_MAP[categoryCode]) ||
            (categoryCode || 'Sin categoría');

        const rawIva = it?.iva_rate ?? p?.iva_rate ?? 0;
        const ivaRate = Number.isFinite(Number(rawIva)) ? Number(rawIva) : 0;

        normalized.push({
            id: String(it?.id || p?.id || `item_${i}`),
            product_id: String(it?.product_id || p?.id || ''),
            accounting_id: p?.accounting_id ?? null,
            name: String(it?.product_name || p?.name || 'Producto').trim(),
            name_en: p?.name_en ?? null,
            unit: String(p?.unit_of_measure || 'Kg').trim(),
            categoryCode: categoryCode || 'OT',
            categoryLabel,
            unit_price: Number(it?.unit_price || 0),
            iva_rate: ivaRate,
            image_url: p?.image_url ?? null,
            options_config: p?.options_config ?? null,
        });
    }

    return normalized;
}

export function normalizePhoneticAgreementQuery(input: string): string {
    return String(input || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ce/g, 'se')
        .replace(/ci/g, 'si')
        .replace(/z/g, 's')
        .replace(/\s+/g, ' ')
        .trim();
}

export function matchesAgreementOmnibox(item: B2BAgreementItemView, query: string): boolean {
    const trimmed = String(query || '').trim();
    if (!trimmed) return true;

    const orClauses = trimmed
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

    if (orClauses.length === 0) return true;

    const normName = normalizePhoneticAgreementQuery(item.name);
    const normNameEn = normalizePhoneticAgreementQuery(item.name_en || '');
    const normCat = normalizePhoneticAgreementQuery(item.categoryLabel);
    const normUnit = normalizePhoneticAgreementQuery(item.unit);
    const accIdStr = item.accounting_id !== null && item.accounting_id !== undefined ? String(item.accounting_id) : '';
    const haystack = `${normName} ${normNameEn} ${normCat} ${normUnit} ${accIdStr}`;

    return orClauses.some((clause) => {
        const tokens = clause.split(/\s+/).filter(Boolean);
        return tokens.every((tok) => {
            if (tok.startsWith('#') && tok.length > 1) {
                const exactId = tok.slice(1).trim();
                return accIdStr !== '' && accIdStr === exactId;
            }
            const normTok = normalizePhoneticAgreementQuery(tok);
            if (!normTok) return true;
            return haystack.includes(normTok);
        });
    });
}
