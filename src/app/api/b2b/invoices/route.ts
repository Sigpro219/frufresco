import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getLaunchCutoffSettingKey } from '@/lib/orders/dispatchSnapshot';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';
import {
    evaluateB2BSelfServiceEditability,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
} from '@/lib/b2b/b2bSelfServiceEditGuard';
import {
    calculateStandardMinDeliveryDate,
    parseStoreVacationConfig,
} from '@/lib/colombianHolidays';
import {
    classifyB2BDocumentKind,
    computeB2BInvoicePillCounts,
    computeOrderCreditNotesAndNet,
    DEFAULT_B2B_INVOICES_FACETS,
    DEFAULT_B2B_INVOICES_SUMMARY,
    fetchInvoiceBalancesStrict,
    isB2BOrderEligibleForNovelty,
    matchesB2BInvoiceOmnibox,
    sortB2BInvoiceRows,
    type B2BInvoiceListRow,
    type B2BInvoicesSortDir,
    type B2BInvoicesSortField,
    type B2BInvoicesSummaryKpis,
} from '@/lib/b2b/b2bInvoiceStatus';

export const dynamic = 'force-dynamic';

const CHUNK_SIZE = 200;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function chunkArray<T>(arr: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
        out.push(arr.slice(i, i + size));
    }
    return out;
}

async function fetchInChunks<T = any>(
    supabaseAdmin: SupabaseClient,
    table: string,
    selectCols: string,
    inCol: string,
    ids: string[]
): Promise<T[]> {
    if (ids.length === 0) return [];
    const chunks = chunkArray(ids, CHUNK_SIZE);
    const results = await Promise.all(
        chunks.map(async (chunk) => {
            const { data, error } = await supabaseAdmin
                .from(table)
                .select(selectCols)
                .in(inCol, chunk);
            if (error) {
                console.warn(`[b2b/invoices] Error querying ${table}:`, error.message);
                return [] as T[];
            }
            return (data || []) as T[];
        })
    );
    return results.flat();
}

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const pageRaw = parseInt(searchParams.get('page') || '1', 10);
        const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;

        const pageSizeRaw = parseInt(searchParams.get('pageSize') || '25', 10);
        const pageSize = Number.isFinite(pageSizeRaw)
            ? Math.min(50, Math.max(1, pageSizeRaw))
            : 25;

        const q = (searchParams.get('q') || '').trim();
        const docType = (searchParams.get('docType') || 'all').trim().toLowerCase();
        const exportAll = searchParams.get('export') === 'all';
        const rawSortBy = (searchParams.get('sortBy') || '').trim().toLowerCase();
        const rawSortDir = (searchParams.get('sortDir') || '').trim().toLowerCase();
        const sortBy: B2BInvoicesSortField | null =
            rawSortBy === 'document' || rawSortBy === 'branch' || rawSortBy === 'date' || rawSortBy === 'amount'
                ? rawSortBy
                : null;
        const sortDir: B2BInvoicesSortDir | null =
            rawSortDir === 'asc' || rawSortDir === 'desc' ? rawSortDir : null;
        const rawFrom = (searchParams.get('from') || '').trim();
        const rawTo = (searchParams.get('to') || '').trim();
        const fromDate = DATE_ONLY_REGEX.test(rawFrom) ? rawFrom : '';
        const toDate = DATE_ONLY_REGEX.test(rawTo) ? rawTo : '';

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json(
                {
                    error: access.error,
                    invoices: [],
                    totalCount: 0,
                    page,
                    pageSize,
                    hasMore: false,
                    summary: DEFAULT_B2B_INVOICES_SUMMARY,
                    facets: DEFAULT_B2B_INVOICES_FACETS,
                    isMultiBranchScope: false,
                },
                { status: access.status }
            );
        }

        const { data: orders, error } = await access.supabaseAdmin
            .from('orders')
            .select(`
                id,
                sequence_id,
                profile_id,
                created_at,
                delivery_date,
                status,
                type,
                origin_source,
                payment_status,
                purchase_order_number,
                shipping_address,
                subtotal,
                tax,
                total,
                invoice_id,
                billing_cut_id,
                assigned_route_id,
                payment_method,
                admin_notes,
                logistics_data,
                document_url,
                profile:profiles(id, company_name, nit, address, role, document_type, parent_id, is_corporate_parent),
                order_items(count)
            `)
            .in('profile_id', access.targetProfileIds)
            .neq('status', 'cancelled')
            .order('created_at', { ascending: false })
            .limit(1000);

        if (error) {
            console.error('Error fetching B2B invoices:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const rawOrders = orders || [];
        if (rawOrders.length === 0) {
            return NextResponse.json({
                invoices: [],
                totalCount: 0,
                page,
                pageSize,
                hasMore: false,
                summary: DEFAULT_B2B_INVOICES_SUMMARY,
                facets: DEFAULT_B2B_INVOICES_FACETS,
                isMultiBranchScope: access.targetProfileIds.length > 1,
            });
        }

        const orderIds = rawOrders.map((o: any) => o.id).filter(Boolean);
        const linkedInvoiceIds = Array.from(
            new Set(rawOrders.map((o: any) => o.invoice_id).filter(Boolean))
        ) as string[];
        const todayBogota = getBogotaDateString();
        const futureDates = Array.from(
            new Set(
                rawOrders
                    .map((o: any) =>
                        o.delivery_date && DATE_ONLY_REGEX.test(String(o.delivery_date).trim())
                            ? String(o.delivery_date).trim()
                            : getBogotaDateString(o.created_at)
                    )
                    .filter((d: string) => d >= todayBogota)
            )
        );
        const launchSettingKeys = futureDates.map((d) => getLaunchCutoffSettingKey(d));
        const settingsKeysToFetch = [
            'enable_cutoff_rules',
            'cutoff_hour_public',
            'allow_sunday_deliveries',
            'allow_holiday_deliveries',
            'store_vacation_config',
            ...launchSettingKeys,
        ];

        const [invoicesByOrder, invoicesById, returnsRows, pqrRows, settingsRes, splitRes] = await Promise.all([
            fetchInChunks<any>(
                access.supabaseAdmin,
                'billing_invoices',
                'id, order_id, invoice_number, is_credit_note, total_base, total_tax, total_final, created_at, due_date, payment_status',
                'order_id',
                orderIds
            ),
            fetchInChunks<any>(
                access.supabaseAdmin,
                'billing_invoices',
                'id, order_id, invoice_number, is_credit_note, total_base, total_tax, total_final, created_at, due_date, payment_status',
                'id',
                linkedInvoiceIds
            ),
            fetchInChunks<any>(
                access.supabaseAdmin,
                'billing_returns',
                'id, order_id, status, credit_note_number, calculated_amount',
                'order_id',
                orderIds
            ),
            fetchInChunks<any>(
                access.supabaseAdmin,
                'customer_service_pqrs',
                'id, order_id, status',
                'order_id',
                orderIds
            ),
            access.supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', settingsKeysToFetch),
            access.supabaseAdmin
                .from('orders')
                .select('id, logistics_data')
                .in('profile_id', access.targetProfileIds)
                .neq('status', 'cancelled')
                .eq('logistics_data->>is_off_agreement_split', 'true'),
        ]);

        const settingsMap: Record<string, string> = {};
        (settingsRes.data || []).forEach((r: any) => {
            settingsMap[r.key] = r.value;
        });
        const cutoffEnabled = settingsMap.enable_cutoff_rules !== 'false';
        const cutoffHour = parseB2BCutoffHour(settingsMap.cutoff_hour_public);
        const allowSundays = settingsMap.allow_sunday_deliveries === 'true';
        const allowHolidays = settingsMap.allow_holiday_deliveries === 'true';
        const vacationConfig = parseStoreVacationConfig(settingsMap.store_vacation_config);
        const minDeliveryDate = calculateStandardMinDeliveryDate(
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig
        );

        const linkedSplitParentIds = new Set<string>();
        for (const cand of splitRes.data || []) {
            const parentId = getSplitParentOrderId(cand.logistics_data);
            if (parentId) linkedSplitParentIds.add(parentId);
        }

        const allCandidateInvoiceIds = Array.from(
            new Set([
                ...(invoicesByOrder || []).filter((bi: { id?: string | null; is_credit_note?: boolean | null }) => !bi.is_credit_note).map((bi: { id?: string | null; is_credit_note?: boolean | null }) => bi.id),
                ...(invoicesById || []).filter((bi: { id?: string | null; is_credit_note?: boolean | null }) => !bi.is_credit_note).map((bi: { id?: string | null; is_credit_note?: boolean | null }) => bi.id),
            ].filter(Boolean))
        ) as string[];

        const invoiceBalanceMap = new Map<string, { net_balance: number; derived_payment_status: 'pending' | 'partial' | 'paid' }>();
        if (allCandidateInvoiceIds.length > 0) {
            try {
                const balRows = await fetchInvoiceBalancesStrict(
                    (ids) =>
                        access.supabaseAdmin
                            .from('v_billing_invoice_balances')
                            .select('id, net_balance, derived_payment_status')
                            .in('id', ids),
                    allCandidateInvoiceIds
                );
                for (const b of balRows) {
                    invoiceBalanceMap.set(b.id, {
                        net_balance: Number(b.net_balance || 0),
                        derived_payment_status:
                            b.derived_payment_status === 'paid'
                                ? 'paid'
                                : b.derived_payment_status === 'partial'
                                    ? 'partial'
                                    : 'pending',
                    });
                }
            } catch (balErr: unknown) {
                await reportServerErrorToBlackBox({
                    source: 'api',
                    module: 'b2b_invoices',
                    route: '/api/b2b/invoices',
                    error: balErr,
                    metadata: { candidateCount: allCandidateInvoiceIds.length },
                });
                return NextResponse.json(
                    { error: 'Error consultando saldos vivos de facturas.' },
                    { status: 500 }
                );
            }
        }

        const invoicesByOrderMap = new Map<string, any[]>();
        for (const bi of invoicesByOrder) {
            if (!bi.order_id) continue;
            const list = invoicesByOrderMap.get(bi.order_id) || [];
            list.push(bi);
            invoicesByOrderMap.set(bi.order_id, list);
        }

        const invoicesByIdMap = new Map<string, any>();
        for (const bi of invoicesById) {
            if (bi.id) invoicesByIdMap.set(bi.id, bi);
        }

        const returnsByOrderMap = new Map<string, any[]>();
        for (const ret of returnsRows) {
            if (!ret.order_id) continue;
            const list = returnsByOrderMap.get(ret.order_id) || [];
            list.push(ret);
            returnsByOrderMap.set(ret.order_id, list);
        }

        const pqrsByOrderMap = new Map<string, any[]>();
        for (const pqr of pqrRows) {
            if (!pqr.order_id) continue;
            const list = pqrsByOrderMap.get(pqr.order_id) || [];
            list.push(pqr);
            pqrsByOrderMap.set(pqr.order_id, list);
        }

        const allRows: B2BInvoiceListRow[] = rawOrders.map((ord: any) => {
            const profObj = Array.isArray(ord.profile) ? ord.profile[0] : ord.profile;
            const orderInvoices = invoicesByOrderMap.get(ord.id) || [];
            const linkedInvoice = ord.invoice_id ? invoicesByIdMap.get(ord.invoice_id) || null : null;

            const primaryOrderFv = orderInvoices.find(
                (bi) => bi.is_credit_note !== true && bi.invoice_number && String(bi.invoice_number).trim().length > 0
            );
            const fallbackLinkedFv =
                linkedInvoice && linkedInvoice.is_credit_note !== true && linkedInvoice.invoice_number
                    ? linkedInvoice
                    : null;

            const invoiceNumberRaw =
                primaryOrderFv?.invoice_number || fallbackLinkedFv?.invoice_number || null;
            const invoiceNumber = invoiceNumberRaw ? String(invoiceNumberRaw).trim() : null;
            const isConsolidatedInvoice = Boolean(!primaryOrderFv && fallbackLinkedFv);

            const billingCreditNotes = orderInvoices.filter((bi) => bi.is_credit_note === true);
            const orderReturns = returnsByOrderMap.get(ord.id) || [];
            const orderPqrs = pqrsByOrderMap.get(ord.id) || [];

            const orderTotal = Number(ord.total ?? ord.subtotal ?? 0);
            const { creditNotes, creditNoteTotal, netTotal } = computeOrderCreditNotesAndNet(
                orderTotal,
                billingCreditNotes,
                orderReturns
            );

            const { documentKind, isUnpricedOffAgreement } = classifyB2BDocumentKind(
                {
                    ...ord,
                    profile: profObj,
                },
                invoiceNumber
            );

            const effectiveDate =
                ord.delivery_date && DATE_ONLY_REGEX.test(String(ord.delivery_date).trim())
                    ? String(ord.delivery_date).trim()
                    : getBogotaDateString(ord.created_at);

            const pqrOpenCount = orderPqrs.filter((p) => {
                const st = String(p.status || '').toLowerCase();
                return st === 'pending' || st === 'in_progress';
            }).length;

            const itemsCountRaw = Array.isArray(ord.order_items)
                ? ord.order_items[0]?.count
                : ord.order_items?.count;

            const hasLaunchCutoff = isOperationalLaunchCutoffActive(
                settingsMap[getLaunchCutoffSettingKey(effectiveDate)]
            );
            const selfServiceEdit = evaluateB2BSelfServiceEditability(
                {
                    id: ord.id,
                    sequence_id: ord.sequence_id != null ? Number(ord.sequence_id) : null,
                    status: ord.status,
                    origin_source: ord.origin_source,
                    delivery_date: ord.delivery_date || null,
                    created_at: ord.created_at,
                    invoice_id: ord.invoice_id || primaryOrderFv?.id || null,
                    billing_cut_id: ord.billing_cut_id || null,
                    assigned_route_id: ord.assigned_route_id || null,
                    payment_method: ord.payment_method || null,
                    payment_status: ord.payment_status || null,
                    logistics_data: ord.logistics_data || null,
                },
                {
                    canOrder: access.canOrder,
                    isStaffInspector: access.isStaffInspector,
                    todayBogota,
                    minDeliveryDate,
                    cutoffEnabled,
                    cutoffHour,
                    allowSundays,
                    allowHolidays,
                    vacationConfig,
                    hasOperationalLaunchCutoff: hasLaunchCutoff,
                    hasLinkedSplitOrder: linkedSplitParentIds.has(ord.id),
                }
            );

            const activeFv = primaryOrderFv || fallbackLinkedFv || null;
            const dueDate = activeFv?.due_date ? String(activeFv.due_date) : null;
            const viewBal = activeFv?.id ? invoiceBalanceMap.get(activeFv.id) : undefined;
            const derivedPaymentStatus: 'pending' | 'partial' | 'paid' | 'remission_only' = !activeFv
                ? 'remission_only'
                : viewBal
                    ? viewBal.derived_payment_status
                    : activeFv.payment_status === 'paid'
                        ? 'paid'
                        : activeFv.payment_status === 'partial'
                            ? 'partial'
                            : 'pending';
            const netBalance = !activeFv || derivedPaymentStatus === 'paid'
                ? 0
                : viewBal
                    ? viewBal.net_balance
                    : Math.max(0, netTotal);

            return {
                id: ord.id,
                sequence_id: ord.sequence_id != null ? Number(ord.sequence_id) : null,
                friendly_id: getFriendlyOrderId(ord),
                profile_id: ord.profile_id,
                branch_name: profObj?.company_name || null,
                created_at: ord.created_at,
                delivery_date: ord.delivery_date || null,
                effective_date: effectiveDate,
                status: ord.status,
                payment_status: ord.payment_status || null,
                purchase_order_number: ord.purchase_order_number || null,
                shipping_address: ord.shipping_address || profObj?.address || null,
                subtotal: Number(ord.subtotal || 0),
                tax: Number(ord.tax || 0),
                total: orderTotal,
                document_kind: documentKind,
                invoice_number: invoiceNumber,
                invoice_id: ord.invoice_id || primaryOrderFv?.id || null,
                is_consolidated_invoice: isConsolidatedInvoice,
                credit_notes: creditNotes,
                credit_note_total: creditNoteTotal,
                net_total: netTotal,
                pqr_count: orderPqrs.length,
                pqr_open_count: pqrOpenCount,
                is_unpriced_off_agreement: isUnpricedOffAgreement,
                can_report_novelty: isB2BOrderEligibleForNovelty({
                    status: ord.status,
                    effectiveDate,
                    hasInvoice: Boolean(invoiceNumber),
                }),
                items_count: Number(itemsCountRaw || 0),
                document_url: ord.document_url || null,
                due_date: dueDate,
                net_balance: netBalance,
                derived_payment_status: derivedPaymentStatus,
                self_service_edit: selfServiceEdit,
            };
        });

        const totals = computeB2BInvoicePillCounts(allRows);

        const baseFilteredRows = allRows.filter((row) => {
            if (fromDate && row.effective_date < fromDate) return false;
            if (toDate && row.effective_date > toDate) return false;
            if (q && !matchesB2BInvoiceOmnibox(row, q)) return false;
            return true;
        });

        const filteredFacets = computeB2BInvoicePillCounts(baseFilteredRows);

        const filteredRows = baseFilteredRows.filter((row) => {
            if (docType === 'invoice' && row.document_kind !== 'invoice') return false;
            if (docType === 'remission' && row.document_kind !== 'remission') return false;
            if (docType === 'remission_zero' && row.document_kind !== 'remission_zero') return false;
            if (
                docType === 'credit_note' &&
                row.credit_notes.length === 0 &&
                row.document_kind !== 'credit_note'
            ) {
                return false;
            }
            if (
                docType === 'other' &&
                row.document_kind !== 'replacement' &&
                row.document_kind !== 'gift'
            ) {
                return false;
            }
            if (docType === 'pqr' && row.pqr_open_count <= 0) {
                return false;
            }
            return true;
        });

        const sortedRows = sortB2BInvoiceRows(filteredRows, sortBy, sortDir);

        const summary: B2BInvoicesSummaryKpis = sortedRows.reduce<B2BInvoicesSummaryKpis>(
            (acc, row) => {
                acc.totalBilledCop += row.total;
                acc.totalCreditNotesCop += row.credit_note_total;
                acc.netTotalCop += row.net_total;
                acc.totalCount += 1;
                if (row.document_kind === 'invoice') {
                    acc.invoicedCount += 1;
                } else if (row.document_kind === 'remission' || row.document_kind === 'remission_zero') {
                    acc.pendingInvoiceCount += 1;
                } else {
                    acc.otherDocsCount += 1;
                }
                acc.openNoveltiesCount += row.pqr_open_count;
                if (row.pqr_open_count > 0) acc.pqrOrdersCount += 1;
                return acc;
            },
            { ...DEFAULT_B2B_INVOICES_SUMMARY }
        );

        const totalCount = sortedRows.length;
        const startIdx = (page - 1) * pageSize;
        const pagedRows = exportAll ? sortedRows : sortedRows.slice(startIdx, startIdx + pageSize);
        const hasMore = exportAll ? false : startIdx + pagedRows.length < totalCount;

        return NextResponse.json({
            invoices: pagedRows,
            totalCount,
            page,
            pageSize,
            hasMore,
            summary,
            facets: {
                totals,
                filtered: filteredFacets,
            },
            isMultiBranchScope: access.targetProfileIds.length > 1,
        });
    } catch (err: any) {
        console.error('B2B Invoices API exception:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
