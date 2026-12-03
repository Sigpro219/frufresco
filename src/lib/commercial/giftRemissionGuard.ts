import { FAMILIA_CORTES_CORPORATIVO_ID } from '@/lib/pricingUtils';

export interface GiftRemissionProfileLike {
    document_type?: string | null;
    pricing_model_id?: string | null;
    logistics_data?: {
        is_gift_remission?: boolean | null;
    } | null;
}

/**
 * Canonical predicate for corporate gift / courtesy remission profiles ($0 COP).
 * Centralizes all 3 signals (document_type, logistics_data flag, and Corporativo model).
 */
export function isGiftRemissionProfile(profile: GiftRemissionProfileLike | null | undefined): boolean {
    if (!profile) return false;
    return (
        profile.document_type === 'gift_remission' ||
        profile.logistics_data?.is_gift_remission === true ||
        profile.pricing_model_id === FAMILIA_CORTES_CORPORATIVO_ID
    );
}
