import { FAMILIA_CORTES_CORPORATIVO_ID } from '@/lib/pricingUtils';

export interface GiftRemissionProfileLike {
    company_name?: string | null;
    razon_social?: string | null;
    document_type?: string | null;
    pricing_model_id?: string | null;
    logistics_data?: {
        is_gift_remission?: boolean | null;
    } | null;
}

function matchesSingleGiftSignal(p: GiftRemissionProfileLike | null | undefined): boolean {
    if (!p) return false;
    const name = `${p.company_name || ''} ${p.razon_social || ''}`;
    return (
        p.document_type === 'gift_remission' ||
        p.logistics_data?.is_gift_remission === true ||
        p.pricing_model_id === FAMILIA_CORTES_CORPORATIVO_ID ||
        /MATRIZ\s+OBSEQUIOS/i.test(name) ||
        /\bOBSEQUIO\b/i.test(name) ||
        /\bMUESTRAS?\b/i.test(name)
    );
}

/**
 * Canonical predicate for corporate gift / courtesy / sample remission profiles ($0 COP).
 * Evaluates both the branch/client profile and optional parent matrix profile.
 */
export function isGiftRemissionProfile(
    profile: GiftRemissionProfileLike | null | undefined,
    parentProfile?: GiftRemissionProfileLike | null
): boolean {
    return matchesSingleGiftSignal(profile) || matchesSingleGiftSignal(parentProfile);
}
