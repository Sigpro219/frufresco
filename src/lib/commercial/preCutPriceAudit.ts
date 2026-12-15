import { getOrderReplacementInfo } from '@/lib/orderUtils';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import {
    isOrderOpenConsumption,
    type BillingOrderProfileInfo,
    type BillingParentProfileInfo,
} from '@/lib/commercial/billingOrderUtils';

export interface PreCutPriceDiscrepancy {
    orderItemId: string;
    productId: string;
    accountingId: string | number | null;
    productName: string;
    orderUnitPrice: number;
    agreementUnitPrice: number;
    diffAmount: number;
    agreementUpdatedAfterOrder: boolean;
    agreementUpdatedAt: string | null;
}

export interface PreCutPriceAuditState {
    status: 'pending_commercial' | 'approved_by_commercial' | 'aligned_to_agreement';
    discrepancies: PreCutPriceDiscrepancy[];
    approved_prices_snapshot?: Record<string, number>;
    action?: 'align_to_agreement' | 'ratify_special_price' | 'confirm_remission_price';
    justification?: string | null;
    requested_by?: string | null;
    requested_at_bogota?: string | null;
    resolved_by?: string | null;
    resolved_at_bogota?: string | null;
}

export type PreCutSemaphore = 'green' | 'yellow' | 'red' | 'validated_commercial';

export interface PreCutOrderAuditResult {
    orderId: string;
    sequenceId: number | null;
    clientName: string;
    deliveryDate: string | null;
    semaphore: PreCutSemaphore;
    reason: string | null;
    agreementSourceLabel: string | null;
    blockingDiscrepancies: PreCutPriceDiscrepancy[];
    warningDiscrepancies: PreCutPriceDiscrepancy[];
    persistedAudit: PreCutPriceAuditState | null;
    approvalInvalidatedByDrift: boolean;
    orderCreatedAt?: string | null;
}

export interface PreCutAgreementPriceEntry {
    unitPrice: number;
    updatedAt: string | null;
}

export interface EvaluatePreCutOrderInput {
    order: {
        id: string;
        sequence_id?: number | null;
        created_at?: string | null;
        delivery_date?: string | null;
        type?: string | null;
        origin_source?: string | null;
        admin_notes?: string | null;
        logistics_data?: {
            is_gift_remission?: boolean | null;
            is_off_agreement_split?: boolean | null;
            off_agreement_priced?: boolean | null;
            document_type_override?: string | null;
            is_replacement?: boolean | null;
            is_open_consumption?: boolean | null;
            pre_cut_price_audit?: PreCutPriceAuditState | null;
            [key: string]: unknown;
        } | null;
    };
    profile: BillingOrderProfileInfo | null;
    parentProfile: BillingParentProfileInfo | null;
    agreementSourceLabel: string | null;
    agreementPrices: Map<string, PreCutAgreementPriceEntry>;
    items: Array<{
        id: string;
        product_id: string | null;
        product_name?: string | null;
        unit_price?: number | string | null;
        products?: {
            id?: string | null;
            name?: string | null;
            accounting_id?: string | number | null;
        } | null;
    }>;
    toleranceCop?: number;
}

const B2B_NAME_REGEX =
    /(SAS|S\.A|LTDA|BIC|E\.U\.|CORP|COLSUBSIDIO|ALDIMARK|MONSERRATE|TEQUENDAMA|IRCC|COLEGIO|HOTEL|CLINICA|CAJA DE COMPENSACION|FONDO|WOK)/i;

/**
 * Builds a snapshot of current order_items unit prices keyed by orderItemId.
 */
export function buildCurrentPricesSnapshot(
    items: Array<{ id?: string | null; unit_price?: number | string | null }>
): Record<string, number> {
    const snapshot: Record<string, number> = {};
    for (const item of items) {
        if (!item?.id) continue;
        const price = Number(item.unit_price ?? 0);
        snapshot[item.id] = Number.isFinite(price) ? price : 0;
    }
    return snapshot;
}

/**
 * Recalculates contiguous FV-XXXXX projected invoice numbers after excluding discrepant orders.
 */
export function recalculateProjectedInvoiceNumbers<T extends { projectedInvoiceNumber?: string }>(
    orders: T[],
    prefix: string,
    startNumber: number
): T[] {
    return orders.map((order, idx) => ({
        ...order,
        projectedInvoiceNumber: `${prefix}-${startNumber + idx}`,
    }));
}

/**
 * Evaluates a single order against its resolved agreement prices (Escenario 521 F10).
 * Pure function: zero side effects or network calls.
 */
export function evaluateOrderPreCutAudit(input: EvaluatePreCutOrderInput): PreCutOrderAuditResult {
    const {
        order,
        profile,
        parentProfile,
        agreementSourceLabel,
        agreementPrices,
        items,
        toleranceCop = 1,
    } = input;

    const clientName =
        profile?.company_name ||
        profile?.razon_social ||
        parentProfile?.company_name ||
        parentProfile?.razon_social ||
        'Cliente B2B';

    const persistedAudit =
        (order.logistics_data?.pre_cut_price_audit as PreCutPriceAuditState | null | undefined) || null;

    const baseResult = (
        semaphore: PreCutSemaphore,
        reason: string | null,
        blockingDiscrepancies: PreCutPriceDiscrepancy[] = [],
        warningDiscrepancies: PreCutPriceDiscrepancy[] = [],
        approvalInvalidatedByDrift = false
    ): PreCutOrderAuditResult => ({
        orderId: order.id,
        sequenceId: order.sequence_id ?? null,
        clientName,
        deliveryDate: order.delivery_date ?? null,
        semaphore,
        reason,
        agreementSourceLabel,
        blockingDiscrepancies,
        warningDiscrepancies,
        persistedAudit,
        approvalInvalidatedByDrift,
        orderCreatedAt: order.created_at ?? null,
    });

    const isB2B =
        profile?.role === 'b2b_client' ||
        order.type === 'b2b' ||
        Boolean(profile?.parent_id) ||
        Boolean(profile?.is_corporate_parent) ||
        Boolean(profile?.company_name && B2B_NAME_REGEX.test(profile.company_name));

    if (!isB2B) {
        return baseResult('green', 'Exento: Pedido B2C Hogar');
    }

    const isGift = Boolean(
        order.logistics_data?.is_gift_remission ||
            order.logistics_data?.document_type_override === 'gift_remission' ||
            isGiftRemissionProfile(profile, parentProfile)
    );
    if (isGift) {
        return baseResult('green', 'Exento: Obsequio / Muestras');
    }

    const rep = getOrderReplacementInfo(order as Parameters<typeof getOrderReplacementInfo>[0]);
    const isReplacement = Boolean(
        rep.isReplacement ||
            order.origin_source === 'customer_service' ||
            /reposici[oó]n/i.test(order.admin_notes || '')
    );
    if (isReplacement) {
        return baseResult('green', 'Exento: Reposición / Garantía');
    }

    if (isOrderOpenConsumption(order as Parameters<typeof isOrderOpenConsumption>[0])) {
        return baseResult('green', 'Exento: Consumo Abierto');
    }

    if (
        order.logistics_data?.is_off_agreement_split === true &&
        order.logistics_data?.off_agreement_priced === true
    ) {
        return baseResult('green', 'Exento: Remisión fuera de acuerdo valorizada por Comercial');
    }

    if (agreementPrices.size === 0) {
        return baseResult('green', 'Sin lista de acuerdo vigente para comparar');
    }

    const orderCreatedMs = order.created_at ? Date.parse(order.created_at) : NaN;
    const blockingDiscrepancies: PreCutPriceDiscrepancy[] = [];
    const warningDiscrepancies: PreCutPriceDiscrepancy[] = [];

    for (const item of items) {
        const productId = item.product_id || item.products?.id || null;
        if (!productId) continue;

        const orderUnitPrice = Number(item.unit_price ?? 0);
        if (!Number.isFinite(orderUnitPrice) || orderUnitPrice <= 0) {
            // $0 items are governed by F5 / Poka-Yoke $0
            continue;
        }

        const agreementEntry = agreementPrices.get(productId);
        if (!agreementEntry || !Number.isFinite(agreementEntry.unitPrice) || agreementEntry.unitPrice <= 0) {
            continue;
        }

        const diffAmount = Math.round((orderUnitPrice - agreementEntry.unitPrice) * 100) / 100;
        if (Math.abs(diffAmount) <= toleranceCop) {
            continue;
        }

        const agreementUpdatedMs = agreementEntry.updatedAt ? Date.parse(agreementEntry.updatedAt) : NaN;
        const agreementUpdatedAfterOrder =
            Number.isFinite(orderCreatedMs) &&
            Number.isFinite(agreementUpdatedMs) &&
            agreementUpdatedMs > orderCreatedMs;

        const discrepancy: PreCutPriceDiscrepancy = {
            orderItemId: item.id,
            productId,
            accountingId: item.products?.accounting_id ?? null,
            productName: item.products?.name || item.product_name || 'Producto',
            orderUnitPrice,
            agreementUnitPrice: agreementEntry.unitPrice,
            diffAmount,
            agreementUpdatedAfterOrder,
            agreementUpdatedAt: agreementEntry.updatedAt,
        };

        if (agreementUpdatedAfterOrder) {
            warningDiscrepancies.push(discrepancy);
        } else {
            blockingDiscrepancies.push(discrepancy);
        }
    }

    if (blockingDiscrepancies.length === 0) {
        if (warningDiscrepancies.length > 0) {
            if (
                persistedAudit &&
                (persistedAudit.status === 'approved_by_commercial' ||
                    persistedAudit.status === 'aligned_to_agreement') &&
                persistedAudit.approved_prices_snapshot
            ) {
                const snapshot = persistedAudit.approved_prices_snapshot;
                const allWarningsMatchSnapshot = warningDiscrepancies.every((disc) => {
                    const snapped = snapshot[disc.orderItemId];
                    return (
                        typeof snapped === 'number' &&
                        Number.isFinite(snapped) &&
                        Math.abs(disc.orderUnitPrice - snapped) <= toleranceCop
                    );
                });

                if (allWarningsMatchSnapshot) {
                    const resolvedReason =
                        persistedAudit.action === 'confirm_remission_price'
                            ? 'Confirmado por Facturación (precio de remisión)'
                            : persistedAudit.status === 'aligned_to_agreement'
                              ? 'Alineado al acuerdo por Comercial'
                              : 'Precio especial ratificado por Comercial';
                    return baseResult(
                        'validated_commercial',
                        resolvedReason,
                        [],
                        warningDiscrepancies,
                        false
                    );
                }

                return baseResult(
                    'yellow',
                    'Confirmación invalidada: un precio fue modificado después de la validación',
                    [],
                    warningDiscrepancies,
                    true
                );
            }

            return baseResult(
                'yellow',
                persistedAudit?.status === 'pending_commercial'
                    ? 'En revisión por el Área Comercial'
                    : 'Acuerdo modificado después de crear la remisión (requiere decisión de Facturación)',
                [],
                warningDiscrepancies
            );
        }
        return baseResult('green', null);
    }

    // Check Commercial validation + anti-drift snapshot
    if (
        persistedAudit &&
        (persistedAudit.status === 'approved_by_commercial' ||
            persistedAudit.status === 'aligned_to_agreement') &&
        persistedAudit.approved_prices_snapshot
    ) {
        const snapshot = persistedAudit.approved_prices_snapshot;
        const allStillMatchSnapshot = blockingDiscrepancies.every((disc) => {
            const snapped = snapshot[disc.orderItemId];
            return (
                typeof snapped === 'number' &&
                Number.isFinite(snapped) &&
                Math.abs(disc.orderUnitPrice - snapped) <= toleranceCop
            );
        });

        if (allStillMatchSnapshot) {
            return baseResult(
                'validated_commercial',
                persistedAudit.status === 'aligned_to_agreement'
                    ? 'Alineado al acuerdo por Comercial'
                    : 'Precio especial ratificado por Comercial',
                blockingDiscrepancies,
                warningDiscrepancies,
                false
            );
        }

        return baseResult(
            'red',
            'Aprobación comercial invalidada: un precio fue modificado después de la ratificación',
            blockingDiscrepancies,
            warningDiscrepancies,
            true
        );
    }

    return baseResult(
        'red',
        persistedAudit?.status === 'pending_commercial'
            ? 'En revisión por el Área Comercial'
            : 'Discrepancia de precio vs acuerdo vigente',
        blockingDiscrepancies,
        warningDiscrepancies,
        false
    );
}
