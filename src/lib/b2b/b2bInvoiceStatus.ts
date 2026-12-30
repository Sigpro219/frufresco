import { getOrderReplacementInfo } from '@/lib/orderUtils';
import {
    isOrderOpenConsumption,
    isOrderUnpricedOffAgreement,
    type BillingOrderRecordLike,
} from '@/lib/commercial/billingOrderUtils';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import { getBogotaDateString } from '@/lib/dateUtils';
import type { B2BSelfServiceEditMeta } from '@/lib/b2b/b2bSelfServiceEditGuard';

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
    due_date?: string | null;
    net_balance?: number;
    derived_payment_status?: 'pending' | 'partial' | 'paid' | 'remission_only';
    self_service_edit?: B2BSelfServiceEditMeta;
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

export type B2BInvoicesSortField = 'document' | 'branch' | 'date' | 'amount';
export type B2BInvoicesSortDir = 'asc' | 'desc';

export interface B2BInvoicesPillCounts {
    all: number;
    invoice: number;
    remission: number;
    remission_zero: number;
    credit_note: number;
    other: number;
    pqr: number;
}

export interface B2BInvoicesFacetTelemetry {
    totals: B2BInvoicesPillCounts;
    filtered: B2BInvoicesPillCounts;
}

export interface B2BInvoicesQueryParams {
    page: number;
    pageSize: number;
    q: string;
    docType: 'all' | 'invoice' | 'remission' | 'remission_zero' | 'credit_note' | 'other' | 'pqr';
    from: string;
    to: string;
    sortBy?: B2BInvoicesSortField | null;
    sortDir?: B2BInvoicesSortDir | null;
}

export const DEFAULT_B2B_INVOICES_PILL_COUNTS: B2BInvoicesPillCounts = {
    all: 0,
    invoice: 0,
    remission: 0,
    remission_zero: 0,
    credit_note: 0,
    other: 0,
    pqr: 0,
};

export const DEFAULT_B2B_INVOICES_FACETS: B2BInvoicesFacetTelemetry = {
    totals: { ...DEFAULT_B2B_INVOICES_PILL_COUNTS },
    filtered: { ...DEFAULT_B2B_INVOICES_PILL_COUNTS },
};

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
    sortBy: null,
    sortDir: null,
};

/**
 * Normalización fonética latinoamericana + NFD sin tildes para Omnibox B2B.
 */
export function normalizeB2BPhoneticText(raw: string | null | undefined): string {
    return String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ce/g, 'se')
        .replace(/ci/g, 'si')
        .replace(/z/g, 's')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Superbuscador Omnibox B2B: soporta OR con `,`, AND multi-token por espacios,
 * prefijo `#ID`, prefijo `@tag` (@pqr, @nc, @cero, @factura, @remision, @reposicion)
 * y matching fonético NFD sin diacríticos.
 */
export function matchesB2BInvoiceOmnibox(row: B2BInvoiceListRow, rawQuery: string): boolean {
    const trimmed = String(rawQuery || '').trim();
    if (!trimmed) return true;

    const docLabelEs = getDocumentKindBadge(row.document_kind, 'es').label;
    const docLabelEn = getDocumentKindBadge(row.document_kind, 'en').label;
    const ncNumbers = (row.credit_notes || [])
        .map((nc) => nc.number || '')
        .filter(Boolean)
        .join(' ');

    const haystack = normalizeB2BPhoneticText(
        [
            row.friendly_id,
            row.sequence_id != null ? String(row.sequence_id) : '',
            row.invoice_number || '',
            row.purchase_order_number || '',
            row.branch_name || '',
            row.shipping_address || '',
            docLabelEs,
            docLabelEn,
            ncNumbers,
        ].join(' ')
    );

    const idHaystack = normalizeB2BPhoneticText(
        [
            row.friendly_id,
            row.sequence_id != null ? String(row.sequence_id) : '',
            row.invoice_number || '',
            row.purchase_order_number || '',
        ].join(' ')
    );

    const orClauses = trimmed
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
    if (orClauses.length === 0) return true;

    return orClauses.some((clause) => {
        const tokens = clause.split(/\s+/).filter(Boolean);
        return tokens.every((token) => {
            if (token.startsWith('#')) {
                const needle = normalizeB2BPhoneticText(token.slice(1));
                return !needle || idHaystack.includes(needle);
            }
            if (token.startsWith('@')) {
                const tag = normalizeB2BPhoneticText(token.slice(1));
                if (!tag) return true;
                if (tag === 'pqr' || tag === 'pqrs' || tag === 'novedad' || tag === 'alerta') {
                    return row.pqr_open_count > 0 || row.pqr_count > 0;
                }
                if (tag === 'nc' || tag === 'credito') {
                    return row.credit_notes.length > 0 || row.document_kind === 'credit_note';
                }
                if (tag === 'sero' || tag === 'sinpresio' || tag === '0') {
                    return row.document_kind === 'remission_zero' || row.is_unpriced_off_agreement;
                }
                if (tag === 'factura' || tag === 'fv') {
                    return row.document_kind === 'invoice';
                }
                if (tag === 'remision') {
                    return row.document_kind === 'remission' || row.document_kind === 'remission_zero';
                }
                if (tag === 'reposision' || tag === 'otros') {
                    return row.document_kind === 'replacement' || row.document_kind === 'gift';
                }
                return haystack.includes(tag);
            }
            const normToken = normalizeB2BPhoneticText(token);
            return !normToken || haystack.includes(normToken);
        });
    });
}

/**
 * Ordenamiento determinista tri-estado sobre el universo filtrado completo.
 */
export function sortB2BInvoiceRows(
    rows: B2BInvoiceListRow[],
    sortBy?: B2BInvoicesSortField | null,
    sortDir?: B2BInvoicesSortDir | null
): B2BInvoiceListRow[] {
    const copy = [...rows];
    if (!sortBy || !sortDir) {
        return copy.sort(
            (a, b) =>
                b.effective_date.localeCompare(a.effective_date) ||
                (b.sequence_id ?? 0) - (a.sequence_id ?? 0)
        );
    }

    const factor = sortDir === 'asc' ? 1 : -1;
    return copy.sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'document') {
            const docA = String(a.invoice_number || a.friendly_id || '');
            const docB = String(b.invoice_number || b.friendly_id || '');
            cmp = docA.localeCompare(docB, 'es', { sensitivity: 'base', numeric: true });
        } else if (sortBy === 'branch') {
            const brA = String(a.branch_name || '');
            const brB = String(b.branch_name || '');
            cmp = brA.localeCompare(brB, 'es', { sensitivity: 'base', numeric: true });
        } else if (sortBy === 'date') {
            cmp = a.effective_date.localeCompare(b.effective_date);
        } else if (sortBy === 'amount') {
            cmp = (Number(a.net_total) || 0) - (Number(b.net_total) || 0);
        }

        if (cmp !== 0) return cmp * factor;
        return (
            b.effective_date.localeCompare(a.effective_date) ||
            (b.sequence_id ?? 0) - (a.sequence_id ?? 0)
        );
    });
}

/**
 * Calcula contadores reactivos para cada píldora de filtro documental.
 */
export function computeB2BInvoicePillCounts(rows: B2BInvoiceListRow[]): B2BInvoicesPillCounts {
    const counts: B2BInvoicesPillCounts = { ...DEFAULT_B2B_INVOICES_PILL_COUNTS };
    for (const row of rows) {
        counts.all += 1;
        if (row.document_kind === 'invoice') counts.invoice += 1;
        else if (row.document_kind === 'remission') counts.remission += 1;
        else if (row.document_kind === 'remission_zero') counts.remission_zero += 1;
        else if (row.document_kind === 'replacement' || row.document_kind === 'gift') counts.other += 1;

        if (row.credit_notes.length > 0 || row.document_kind === 'credit_note') {
            counts.credit_note += 1;
        }
        if (row.pqr_open_count > 0) {
            counts.pqr += 1;
        }
    }
    return counts;
}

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

export interface LiveInvoiceBalanceRow {
    id: string;
    net_balance: number | null;
    derived_payment_status: string | null;
}

export type BalanceChunkQueryFn = (
    ids: string[]
) => PromiseLike<{
    data: LiveInvoiceBalanceRow[] | null;
    error: { message: string; code?: string } | null;
}>;

export async function fetchInvoiceBalancesStrict(
    queryChunk: BalanceChunkQueryFn,
    invoiceIds: string[],
    chunkSize: number = 150
): Promise<LiveInvoiceBalanceRow[]> {
    if (invoiceIds.length === 0) return [];
    const chunks: string[][] = [];
    for (let i = 0; i < invoiceIds.length; i += chunkSize) {
        chunks.push(invoiceIds.slice(i, i + chunkSize));
    }
    const results = await Promise.all(
        chunks.map(async (chunk) => {
            const { data, error } = await queryChunk(chunk);
            if (error) {
                throw new Error(
                    `[v_billing_invoice_balances] ${error.code ? `${error.code}: ` : ''}${error.message}`
                );
            }
            return data || [];
        })
    );
    return results.flat();
}
