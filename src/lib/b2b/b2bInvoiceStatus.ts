import { getOrderReplacementInfo } from '@/lib/orderUtils';
import {
    isOrderOpenConsumption,
    isOrderUnpricedOffAgreement,
    type BillingOrderRecordLike,
} from '@/lib/commercial/billingOrderUtils';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import { getBogotaDateString } from '@/lib/dateUtils';

export type B2BDocumentKind =
    | 'invoice'
    | 'remission'
    | 'remission_zero'
    | 'credit_note'
    | 'replacement'
    | 'gift';

export interface B2BHumanStatus {
    code: string;
    labelEs: string;
    labelEn: string;
    bg: string;
    color: string;
    border: string;
    canReportNovelty: boolean;
    step: 0 | 1 | 2 | 3 | 4;
}

export interface B2BInvoiceCreditNoteSummary {
    number: string | null;
    amount: number;
    status: string;
}

export interface B2BInvoiceListRow {
    id: string;
    sequence_id: number | null;
    friendly_id: string;
    profile_id: string;
    branch_name: string | null;
    created_at: string;
    delivery_date: string | null;
    effective_date: string;
    status: string;
    payment_status: string | null;
    purchase_order_number: string | null;
    shipping_address: string | null;
    subtotal: number;
    tax: number;
    total: number;
    document_kind: B2BDocumentKind;
    invoice_number: string | null;
    invoice_id: string | null;
    is_consolidated_invoice: boolean;
    credit_notes: B2BInvoiceCreditNoteSummary[];
    credit_note_total: number;
    net_total: number;
    pqr_count: number;
    pqr_open_count: number;
    is_unpriced_off_agreement: boolean;
    can_report_novelty: boolean;
    items_count: number;
    document_url: string | null;
}

export interface B2BInvoicesSummaryKpis {
    totalBilledCop: number;
    totalCreditNotesCop: number;
    netTotalCop: number;
    totalCount: number;
    invoicedCount: number;
    pendingInvoiceCount: number;
    otherDocsCount: number;
    openNoveltiesCount: number;
    pqrOrdersCount: number;
}

export interface B2BInvoicesQueryParams {
    page: number;
    pageSize: number;
    q: string;
    docType: 'all' | 'invoice' | 'remission' | 'remission_zero' | 'credit_note' | 'other' | 'pqr';
    from: string;
    to: string;
}

export const DEFAULT_B2B_INVOICES_SUMMARY: B2BInvoicesSummaryKpis = {
    totalBilledCop: 0,
    totalCreditNotesCop: 0,
    netTotalCop: 0,
    totalCount: 0,
    invoicedCount: 0,
    pendingInvoiceCount: 0,
    otherDocsCount: 0,
    openNoveltiesCount: 0,
    pqrOrdersCount: 0,
};

export const DEFAULT_B2B_INVOICES_QUERY: B2BInvoicesQueryParams = {
    page: 1,
    pageSize: 25,
    q: '',
    docType: 'all',
    from: '',
    to: '',
};

/**
 * Determina elegibilidad real de radicación de novedades/PQRS en modo híbrido
 * (operación manual + digital): cualquier pedido no cancelado que esté en ruta/entregado,
 * ya tenga factura emitida o cuya fecha de entrega en Bogotá ya sea vigente (<= hoy).
 */
export function isB2BOrderEligibleForNovelty(params: {
    status?: string | null;
    effectiveDate?: string | null;
    hasInvoice?: boolean;
    todayBogota?: string;
}): boolean {
    const code = String(params.status || '').trim().toLowerCase();
    if (code === 'cancelled') return false;

    if (resolveB2BHumanStatus(code).canReportNovelty) return true;
    if (params.hasInvoice === true) return true;

    const eff = String(params.effectiveDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(eff)) {
        const today = params.todayBogota || getBogotaDateString();
        if (eff <= today) return true;
    }

    return false;
}

/**
 * Diccionario humano de estados operativos B2B con colores WCAG >= 4.5:1.
 * Controla también cuándo está habilitada la radicación de novedades/PQRS.
 */
export function resolveB2BHumanStatus(rawStatus: string | null | undefined): B2BHumanStatus {
    const code = String(rawStatus || '').trim().toLowerCase();

    if (code === 'pending' || code === 'pending_approval') {
        return {
            code: code || 'pending',
            labelEs: 'Recibido',
            labelEn: 'Received',
            bg: '#FEF3C7',
            color: '#92400E',
            border: '#FCD34D',
            canReportNovelty: false,
            step: 1,
        };
    }

    if (
        code === 'approved' ||
        code === 'para_compra' ||
        code === 'picking' ||
        code === 'in_preparation' ||
        code === 'packed' ||
        code === 'ready_for_dispatch'
    ) {
        return {
            code,
            labelEs: 'En alistamiento',
            labelEn: 'In preparation',
            bg: '#E0F2FE',
            color: '#075985',
            border: '#7DD3FC',
            canReportNovelty: false,
            step: 2,
        };
    }

    if (code === 'shipped' || code === 'in_transit' || code === 'in_route') {
        return {
            code,
            labelEs: 'En ruta',
            labelEn: 'In transit',
            bg: '#DBEAFE',
            color: '#1E40AF',
            border: '#93C5FD',
            canReportNovelty: true,
            step: 3,
        };
    }

    if (code === 'delivered' || code === 'billing_only') {
        return {
            code,
            labelEs: 'Entregado',
            labelEn: 'Delivered',
            bg: '#DCFCE7',
            color: '#166534',
            border: '#86EFAC',
            canReportNovelty: true,
            step: 4,
        };
    }

    if (code === 'cancelled') {
        return {
            code,
            labelEs: 'Cancelado',
            labelEn: 'Cancelled',
            bg: '#FEE2E2',
            color: '#991B1B',
            border: '#FCA5A5',
            canReportNovelty: false,
            step: 0,
        };
    }

    return {
        code: code || 'in_process',
        labelEs: 'En proceso',
        labelEn: 'In progress',
        bg: '#F1F5F9',
        color: '#334155',
        border: '#CBD5E1',
        canReportNovelty: false,
        step: 1,
    };
}

/**
 * Clasifica el tipo documental B2B (Factura, Remisión, Remisión $0, Reposición, Obsequio)
 * adaptando singular `profile` -> plural `profiles` para reutilizar `billingOrderUtils`.
 */
export function classifyB2BDocumentKind(
    order: (BillingOrderRecordLike & { profile?: any; subtotal?: number | null }) | null | undefined,
    invoiceNumber: string | null
): { documentKind: B2BDocumentKind; isUnpricedOffAgreement: boolean } {
    if (!order) {
        return { documentKind: 'remission', isUnpricedOffAgreement: false };
    }

    const adaptedOrder: BillingOrderRecordLike = {
        ...order,
        profiles: order.profiles ?? order.profile ?? null,
    };

    const repInfo = getOrderReplacementInfo(adaptedOrder as Parameters<typeof getOrderReplacementInfo>[0]);
    if (repInfo.isReplacement || order.origin_source === 'customer_service') {
        return { documentKind: 'replacement', isUnpricedOffAgreement: false };
    }

    const profObj = Array.isArray(adaptedOrder.profiles)
        ? adaptedOrder.profiles[0]
        : adaptedOrder.profiles;
    const isExplicitGift = Boolean(
        order.logistics_data?.is_gift_remission ||
            order.logistics_data?.document_type_override === 'gift_remission' ||
            isGiftRemissionProfile(profObj || null, null)
    );
    if (isExplicitGift) {
        return { documentKind: 'gift', isUnpricedOffAgreement: false };
    }

    const isOpenCons = isOrderOpenConsumption(adaptedOrder);
    const unpricedFlag = isOrderUnpricedOffAgreement(adaptedOrder);
    const numericTotal = Number(order.total ?? order.total_amount ?? order.subtotal ?? 0);

    if (unpricedFlag || (!isOpenCons && numericTotal <= 0)) {
        return { documentKind: 'remission_zero', isUnpricedOffAgreement: true };
    }

    if (invoiceNumber && invoiceNumber.trim().length > 0) {
        return { documentKind: 'invoice', isUnpricedOffAgreement: false };
    }

    return { documentKind: 'remission', isUnpricedOffAgreement: false };
}

/**
 * Deduplica Notas Crédito entre `billing_invoices` (`is_credit_note = true`) y `billing_returns`
 * evitando doble descuento cuando ambas tablas registran el mismo `credit_note_number`.
 */
export function computeOrderCreditNotesAndNet(
    orderTotal: number,
    billingCreditNotes: Array<{ id?: string; invoice_number?: string | null; total_final?: number | null }>,
    billingReturns: Array<{
        status?: string | null;
        credit_note_number?: string | null;
        calculated_amount?: number | null;
    }>
): {
    creditNotes: B2BInvoiceCreditNoteSummary[];
    creditNoteTotal: number;
    netTotal: number;
} {
    const creditNotes: B2BInvoiceCreditNoteSummary[] = [];
    const seenInvoiceKeys = new Set<string>();
    const knownNcNumbers = new Set<string>();

    for (const inv of billingCreditNotes || []) {
        const rawNum = inv.invoice_number ? String(inv.invoice_number).trim() : '';
        const normNum = rawNum.toUpperCase();
        const dedupKey = normNum || String(inv.id || '');
        if (dedupKey && seenInvoiceKeys.has(dedupKey)) continue;
        if (dedupKey) seenInvoiceKeys.add(dedupKey);
        if (normNum) knownNcNumbers.add(normNum);

        const amount = Math.abs(Number(inv.total_final || 0));
        if (amount > 0 || rawNum) {
            creditNotes.push({
                number: rawNum || null,
                amount,
                status: 'issued',
            });
        }
    }

    for (const ret of billingReturns || []) {
        const st = String(ret.status || '').trim().toLowerCase();
        if (st === 'rejected') continue;
        const amount = Math.abs(Number(ret.calculated_amount || 0));
        if (amount <= 0) continue;

        const rawNum = ret.credit_note_number ? String(ret.credit_note_number).trim() : '';
        const normNum = rawNum.toUpperCase();
        if (normNum && knownNcNumbers.has(normNum)) {
            continue;
        }
        if (normNum) knownNcNumbers.add(normNum);

        creditNotes.push({
            number: rawNum || null,
            amount,
            status: st || 'pending_review',
        });
    }

    const creditNoteTotal = creditNotes.reduce((sum, nc) => sum + Math.abs(Number(nc.amount || 0)), 0);
    const safeOrderTotal = Math.max(0, Number(orderTotal || 0));
    const netTotal = Math.max(0, safeOrderTotal - creditNoteTotal);

    return { creditNotes, creditNoteTotal, netTotal };
}

export function getDocumentKindBadge(
    kind: B2BDocumentKind,
    locale: string = 'es'
): { label: string; bg: string; color: string; border: string } {
    const isEn = locale === 'en';
    switch (kind) {
        case 'invoice':
            return {
                label: isEn ? 'Invoice' : 'Factura',
                bg: '#ECFDF5',
                color: '#065F46',
                border: '#A7F3D0',
            };
        case 'remission_zero':
            return {
                label: isEn ? 'Remission $0' : 'Remisión $0',
                bg: '#FEF3C7',
                color: '#92400E',
                border: '#FCD34D',
            };
        case 'credit_note':
            return {
                label: isEn ? 'Credit Note' : 'Nota Crédito',
                bg: '#FEE2E2',
                color: '#991B1B',
                border: '#FCA5A5',
            };
        case 'replacement':
            return {
                label: isEn ? 'Warranty Repl.' : 'Reposición',
                bg: '#E0F2FE',
                color: '#075985',
                border: '#7DD3FC',
            };
        case 'gift':
            return {
                label: isEn ? 'Courtesy' : 'Obsequio',
                bg: '#F3E8FF',
                color: '#6B21A8',
                border: '#D8B4FE',
            };
        case 'remission':
        default:
            return {
                label: isEn ? 'Remission' : 'Remisión',
                bg: '#F1F5F9',
                color: '#334155',
                border: '#CBD5E1',
            };
    }
}
