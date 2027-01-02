'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Clock,
    DollarSign,
    Download,
    FileSpreadsheet,
    FileText,
    MessageCircle,
    Plus,
    RefreshCw,
    Search,
    X,
    XCircle,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString, formatBogotaDate, diffBogotaDays } from '@/lib/dateUtils';
import { buildWorldOfficeRcCsv, escapeHtmlText, parseWorldOfficeImportCsv } from '@/lib/billing/worldOfficeExport';
import type { PortfolioAgingSummary } from '@/lib/billing/billingPaymentsService';

interface ClientSummary {
    group_profile_id: string;
    client_name: string;
    nit: string | null;
    net_balance: number;
    invoice_count: number;
    cupo_aprobado: number;
}

interface PaymentAllocationRow {
    id: string;
    invoice_id: string;
    amount_applied: number;
    retefuente_amount: number;
    reteica_amount: number;
    reteiva_amount: number;
    cent_adjustment: number;
}

interface BillingPaymentRow {
    id: string;
    profile_id: string | null;
    payment_date: string;
    amount_received: number;
    payment_method: string;
    origin: string;
    bank_name: string | null;
    reference_number: string | null;
    notes: string | null;
    status: 'posted' | 'voided';
    void_reason: string | null;
    billing_payment_allocations?: PaymentAllocationRow[];
}

interface OpenInvoiceItem {
    id: string;
    invoice_number: string;
    due_date: string | null;
    total_final: number;
    net_balance: number;
    derived_payment_status?: 'pending' | 'partial' | 'paid';
    client_name?: string;
    nit?: string | null;
    profile_id: string | null;
    parent_id: string | null;
}

interface PortfolioSubmoduleProps {
    onPaymentChanged?: () => void;
    canEdit?: boolean;
    stickyTopPx?: number;
}

type SortDirection = 'asc' | 'desc';
type ClientSortKey = 'client_name' | 'nit' | 'invoice_count' | 'net_balance' | 'cupo_aprobado';
type InvoiceSortKey = 'invoice_number' | 'client_name' | 'due_date' | 'status' | 'total_final' | 'net_balance';
type PaymentSortKey = 'payment_date' | 'origin' | 'reference_number' | 'amount_received' | 'status';

interface SortState<K extends string> {
    key: K;
    dir: SortDirection;
}

function toggleTriStateSort<K extends string>(
    prev: SortState<K> | null,
    key: K
): SortState<K> | null {
    if (!prev || prev.key !== key) return { key, dir: 'asc' };
    if (prev.dir === 'asc') return { key, dir: 'desc' };
    return null;
}

function compareEsText(a: string | null | undefined, b: string | null | undefined): number {
    return String(a || '').localeCompare(String(b || ''), 'es', { sensitivity: 'base', numeric: true });
}

function compareNumeric(a: number | null | undefined, b: number | null | undefined): number {
    return (Number(a) || 0) - (Number(b) || 0);
}

const DEFAULT_AGING: PortfolioAgingSummary = {
    totalNetPortfolio: 0,
    alDia: 0,
    countAlDia: 0,
    vencido1_15: 0,
    countVencido1_15: 0,
    vencido16_30: 0,
    countVencido16_30: 0,
    vencido30Mas: 0,
    countVencido30Mas: 0,
};

const formatCop = (val: number) =>
    new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0,
    }).format(Number(val || 0));

const MODAL_TH_STYLE: React.CSSProperties = {
    padding: '10px 14px',
    fontSize: '0.65rem',
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#64748B',
    backgroundColor: '#F8FAFC',
    borderBottom: '1px solid #E2E8F0',
    whiteSpace: 'nowrap',
};

const BASE_TH_STYLE: React.CSSProperties = {
    position: 'sticky',
    zIndex: 25,
    padding: '10px 14px',
    fontSize: '0.72rem',
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: '#0F172A',
    backgroundColor: '#F1F5F9',
    borderBottom: '2px solid #CBD5E1',
    whiteSpace: 'nowrap',
};

const SORT_BTN_STYLE: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    background: 'transparent',
    border: 'none',
    padding: 0,
    color: 'inherit',
    font: 'inherit',
    textTransform: 'inherit',
    letterSpacing: 'inherit',
    cursor: 'pointer',
};

const TD_BORDER_STYLE: React.CSSProperties = {
    borderBottom: '1px solid #F1F5F9',
};

export default function PortfolioSubmodule({ onPaymentChanged, canEdit = true, stickyTopPx = 140 }: PortfolioSubmoduleProps) {
    const [loading, setLoading] = useState(true);
    const [errorBanner, setErrorBanner] = useState<string | null>(null);
    const [successBanner, setSuccessBanner] = useState<string | null>(null);
    const [summaries, setSummaries] = useState<ClientSummary[]>([]);
    const [ledgerOpenInvoices, setLedgerOpenInvoices] = useState<OpenInvoiceItem[]>([]);
    const [totalOpenInvoices, setTotalOpenInvoices] = useState(0);
    const [aging, setAging] = useState<PortfolioAgingSummary>(DEFAULT_AGING);
    const [payments, setPayments] = useState<BillingPaymentRow[]>([]);
    const [totalPayments, setTotalPayments] = useState(0);

    const [page, setPage] = useState(1);
    const [invoicesPage, setInvoicesPage] = useState(1);
    const pageSize = 50;
    const [searchQuery, setSearchQuery] = useState('');
    const [viewLevel, setViewLevel] = useState<'clients' | 'invoices' | 'payments'>('clients');
    const [agingFilter, setAgingFilter] = useState<'all' | 'al_dia' | 'vencido_1_15' | 'vencido_16_30' | 'vencido_30_mas'>('all');
    const [selectedClientFilter, setSelectedClientFilter] = useState<{ id: string; name: string } | null>(null);
    const [clientSort, setClientSort] = useState<SortState<ClientSortKey> | null>(null);
    const [invoiceSort, setInvoiceSort] = useState<SortState<InvoiceSortKey> | null>(null);
    const [paymentSort, setPaymentSort] = useState<SortState<PaymentSortKey> | null>(null);

    const [showKpis, setShowKpis] = useState<boolean>(() => {
        if (typeof window === 'undefined') return true;
        return window.localStorage.getItem('billing_portfolio_show_kpis') !== 'false';
    });

    const toggleKpis = () => {
        setShowKpis((prev) => {
            const next = !prev;
            if (typeof window !== 'undefined') {
                window.localStorage.setItem('billing_portfolio_show_kpis', String(next));
            }
            return next;
        });
    };

    const toolbarDockRef = useRef<HTMLDivElement | null>(null);
    const [toolbarHeight, setToolbarHeight] = useState(56);

    useEffect(() => {
        const el = toolbarDockRef.current;
        if (!el) return;
        const measure = () => {
            setToolbarHeight(Math.round(el.getBoundingClientRect().height));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [viewLevel, selectedClientFilter, searchQuery, showKpis]);

    const thStickyTop = stickyTopPx + toolbarHeight;
    const thStyle = useMemo<React.CSSProperties>(
        () => ({ ...BASE_TH_STYLE, top: `${thStickyTop}px` }),
        [thStickyTop]
    );

    // Modal de recaudo multi-factura
    const [payModalClient, setPayModalClient] = useState<ClientSummary | null>(null);
    const [modalClientInvoices, setModalClientInvoices] = useState<OpenInvoiceItem[]>([]);
    const [loadingModalInvoices, setLoadingModalInvoices] = useState(false);
    const [paymentDate, setPaymentDate] = useState(getBogotaDateString());
    const [amountReceived, setAmountReceived] = useState('');
    const [paymentMethod, setPaymentMethod] = useState<'transferencia' | 'efectivo_ruta' | 'cheque' | 'consignacion' | 'otro'>('transferencia');
    const [bankName, setBankName] = useState('');
    const [referenceNumber, setReferenceNumber] = useState('');
    const [paymentNotes, setPaymentNotes] = useState('');
    const [allocMap, setAllocMap] = useState<
        Record<string, { amount_applied: string; retefuente_amount: string; reteica_amount: string; reteiva_amount: string; cent_adjustment: string }>
    >({});
    const [submittingPayment, setSubmittingPayment] = useState(false);

    // Modal cruce World Office
    const [importOpen, setImportOpen] = useState(false);
    const [importCsv, setImportCsv] = useState('');
    const [importPreview, setImportPreview] = useState<{
        matchedCount: number;
        skippedCount: number;
        unmatchedInvoices: string[];
    } | null>(null);
    const [importingWo, setImportingWo] = useState(false);

    const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token
            ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
            : { 'Content-Type': 'application/json' };
    }, []);

    const fetchLedger = useCallback(async (targetPage = page, targetInvPage = invoicesPage) => {
        setLoading(true);
        setErrorBanner(null);
        try {
            const headers = await getAuthHeaders();
            const params = new URLSearchParams({
                page: String(targetPage),
                pageSize: String(pageSize),
                invoicesPage: String(targetInvPage),
                invoicesPageSize: String(pageSize),
                agingFilter,
            });
            if (selectedClientFilter?.id) {
                params.set('profileId', selectedClientFilter.id);
            }
            const res = await fetch(`/api/commercial/billing/payments?${params.toString()}`, {
                headers,
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(json?.error || `Error ${res.status} consultando libro mayor de cartera`);
            }
            setSummaries(Array.isArray(json.clientSummaries) ? json.clientSummaries : []);
            setLedgerOpenInvoices(Array.isArray(json.openInvoices) ? json.openInvoices : []);
            setTotalOpenInvoices(Number(json.totalOpenInvoices || 0));
            setAging(json.aging || DEFAULT_AGING);
            setPayments(Array.isArray(json.payments) ? json.payments : []);
            setTotalPayments(Number(json.totalPayments || 0));
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'No fue posible cargar el libro mayor de cartera.';
            setErrorBanner(msg);
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders, page, invoicesPage, agingFilter, selectedClientFilter]);

    useEffect(() => {
        fetchLedger(page, invoicesPage);
    }, [fetchLedger, page, invoicesPage]);

    const filteredSummaries = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return summaries;
        return summaries.filter(
            (s) =>
                s.client_name.toLowerCase().includes(q) ||
                String(s.nit || '').toLowerCase().includes(q)
        );
    }, [summaries, searchQuery]);

    const filteredOpenInvoices = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return ledgerOpenInvoices;
        return ledgerOpenInvoices.filter(
            (inv) =>
                inv.invoice_number.toLowerCase().includes(q) ||
                String(inv.client_name || '').toLowerCase().includes(q) ||
                String(inv.nit || '').toLowerCase().includes(q)
        );
    }, [ledgerOpenInvoices, searchQuery]);

    const sortedSummaries = useMemo(() => {
        if (!clientSort) return filteredSummaries;
        const factor = clientSort.dir === 'asc' ? 1 : -1;
        return [...filteredSummaries].sort((a, b) => {
            switch (clientSort.key) {
                case 'client_name':
                    return compareEsText(a.client_name, b.client_name) * factor;
                case 'nit':
                    return compareEsText(a.nit, b.nit) * factor;
                case 'invoice_count':
                    return compareNumeric(a.invoice_count, b.invoice_count) * factor;
                case 'net_balance':
                    return compareNumeric(a.net_balance, b.net_balance) * factor;
                case 'cupo_aprobado':
                    return compareNumeric(a.cupo_aprobado, b.cupo_aprobado) * factor;
            }
        });
    }, [filteredSummaries, clientSort]);

    const hasSearch = searchQuery.trim().length > 0;

    const fetchClientOpenInvoices = useCallback(async (groupProfileId: string): Promise<OpenInvoiceItem[]> => {
        const headers = await getAuthHeaders();
        const collected: OpenInvoiceItem[] = [];
        for (let nextPage = 1; nextPage <= 20; nextPage++) {
            const params = new URLSearchParams({
                profileId: groupProfileId,
                invoicesPage: String(nextPage),
                invoicesPageSize: '500',
                page: '1',
                pageSize: '10',
            });
            const res = await fetch(`/api/commercial/billing/payments?${params.toString()}`, { headers });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(json?.error || `Error ${res.status} consultando facturas del cliente`);
            }
            const batch: OpenInvoiceItem[] = Array.isArray(json.openInvoices) ? json.openInvoices : [];
            collected.push(...batch);
            const total = Number(json.totalOpenInvoices || 0);
            if (batch.length < 500 || (total > 0 && collected.length >= total)) {
                break;
            }
        }
        return collected;
    }, [getAuthHeaders]);

    const clientInvoices = useMemo(() => {
        if (!payModalClient) return [];
        const gid = payModalClient.group_profile_id;
        return modalClientInvoices
            .filter((inv) => (inv.parent_id || inv.profile_id) === gid && Number(inv.net_balance ?? inv.total_final) > 0)
            .sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')));
    }, [payModalClient, modalClientInvoices]);

    const openPayModal = async (client: ClientSummary) => {
        setPayModalClient(client);
        setModalClientInvoices([]);
        setLoadingModalInvoices(true);
        setPaymentDate(getBogotaDateString());
        setAmountReceived('');
        setBankName('');
        setReferenceNumber('');
        setPaymentNotes('');
        setAllocMap({});
        try {
            const fullList = await fetchClientOpenInvoices(client.group_profile_id);
            setModalClientInvoices(fullList);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'No se pudieron cargar todas las facturas del cliente.';
            setErrorBanner(msg);
        } finally {
            setLoadingModalInvoices(false);
        }
    };

    const handleSuggestFifo = () => {
        let remaining = Number(amountReceived || 0);
        if (!Number.isFinite(remaining) || remaining <= 0) return;
        const next: typeof allocMap = {};
        for (const inv of clientInvoices) {
            if (remaining <= 0) break;
            const bal = Number(inv.net_balance ?? inv.total_final ?? 0);
            if (bal <= 0) continue;
            const apply = Math.min(remaining, bal);
            next[inv.id] = {
                amount_applied: String(Math.round(apply * 100) / 100),
                retefuente_amount: '0',
                reteica_amount: '0',
                reteiva_amount: '0',
                cent_adjustment: '0',
            };
            remaining = Math.round((remaining - apply) * 100) / 100;
        }
        setAllocMap(next);
    };

    const handleSubmitPayment = async () => {
        if (!payModalClient) return;
        const allocations = Object.entries(allocMap)
            .map(([invoice_id, vals]) => ({
                invoice_id,
                amount_applied: Number(vals.amount_applied || 0),
                retefuente_amount: Number(vals.retefuente_amount || 0),
                reteica_amount: Number(vals.reteica_amount || 0),
                reteiva_amount: Number(vals.reteiva_amount || 0),
                cent_adjustment: Number(vals.cent_adjustment || 0),
            }))
            .filter((a) => a.amount_applied + a.retefuente_amount + a.reteica_amount + a.reteiva_amount + a.cent_adjustment > 0);

        if (allocations.length === 0) {
            setErrorBanner('Asigna al menos una factura antes de registrar el recaudo.');
            return;
        }

        setSubmittingPayment(true);
        setErrorBanner(null);
        setSuccessBanner(null);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/commercial/billing/payments', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    profile_id: payModalClient.group_profile_id,
                    payment_date: paymentDate,
                    amount_received: Number(amountReceived || 0),
                    payment_method: paymentMethod,
                    bank_name: bankName || null,
                    reference_number: referenceNumber || null,
                    notes: paymentNotes || null,
                    allocations,
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json?.error || 'Error registrando recaudo');

            setSuccessBanner(`Recaudo registrado para ${payModalClient.client_name}.`);
            setPayModalClient(null);
            await fetchLedger(page, invoicesPage);
            onPaymentChanged?.();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Fallo al registrar el recaudo.';
            setErrorBanner(msg);
        } finally {
            setSubmittingPayment(false);
        }
    };

    const handleVoidPayment = async (paymentId: string) => {
        const reason = window.prompt('Motivo de anulación del recaudo (mínimo 5 caracteres):');
        if (!reason || reason.trim().length < 5) return;
        setErrorBanner(null);
        setSuccessBanner(null);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/commercial/billing/payments', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ payment_id: paymentId, void_reason: reason.trim() }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json?.error || 'Error anulando recaudo');
            setSuccessBanner('Recaudo anulado y saldos recalculados.');
            await fetchLedger(page, invoicesPage);
            onPaymentChanged?.();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'No se pudo anular el recaudo.';
            setErrorBanner(msg);
        }
    };

    const handleRunImportWo = async (dryRun: boolean) => {
        const rows = parseWorldOfficeImportCsv(importCsv, getBogotaDateString());
        if (rows.length === 0) {
            setErrorBanner('Pega al menos una fila válida: FACTURA,YYYY-MM-DD,MONTO,REFERENCIA');
            return;
        }
        setImportingWo(true);
        setErrorBanner(null);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/commercial/billing/payments/import-wo', {
                method: 'POST',
                headers,
                body: JSON.stringify({ dryRun, rows }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json?.error || 'Error en importación World Office');
            if (dryRun) {
                setImportPreview({
                    matchedCount: Number(json.matchedCount || 0),
                    skippedCount: Number(json.skippedCount || 0),
                    unmatchedInvoices: Array.isArray(json.unmatchedInvoices) ? json.unmatchedInvoices : [],
                });
            } else {
                setSuccessBanner(`Importación World Office aplicada (${json.createdPaymentIds?.length || 0} recaudos creados).`);
                setImportOpen(false);
                setImportPreview(null);
                setImportCsv('');
                await fetchLedger(1, 1);
                onPaymentChanged?.();
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error importando pagos World Office.';
            setErrorBanner(msg);
        } finally {
            setImportingWo(false);
        }
    };

    const handleExportRcCsv = () => {
        const csv = buildWorldOfficeRcCsv(payments);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', `Recibos_Caja_WorldOffice_${getBogotaDateString()}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const handlePrintClientStatement = async (client: ClientSummary) => {
        const win = window.open('', '_blank', 'width=900,height=700');
        if (!win) return;
        win.opener = null;
        let rows: OpenInvoiceItem[] = [];
        try {
            rows = await fetchClientOpenInvoices(client.group_profile_id);
        } catch (err: unknown) {
            win.close();
            setErrorBanner(
                err instanceof Error ? err.message : 'No se pudo cargar el estado de cuenta completo del cliente.'
            );
            return;
        }
        const today = getBogotaDateString();
        const safeClientName = escapeHtmlText(client.client_name);
        const safeNit = escapeHtmlText(client.nit || '—');
        const rowsHtml = rows
            .map((inv) => {
                const diff = inv.due_date ? diffBogotaDays(inv.due_date, today) : 0;
                const statusLabel = diff > 0 ? `Vencida ${diff}d` : 'Vigente';
                return `<tr>
                    <td style="padding:8px;border-bottom:1px solid #E2E8F0;font-family:monospace;font-weight:700;">${escapeHtmlText(inv.invoice_number)}</td>
                    <td style="padding:8px;border-bottom:1px solid #E2E8F0;">${escapeHtmlText(inv.due_date || '—')}</td>
                    <td style="padding:8px;border-bottom:1px solid #E2E8F0;">${escapeHtmlText(statusLabel)}</td>
                    <td style="padding:8px;border-bottom:1px solid #E2E8F0;text-align:right;">${escapeHtmlText(formatCop(inv.total_final))}</td>
                    <td style="padding:8px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:800;">${escapeHtmlText(formatCop(inv.net_balance))}</td>
                </tr>`;
            })
            .join('');
        win.document.write(`<!doctype html><html><head><title>Estado de Cuenta - ${safeClientName}</title></head>
            <body style="font-family:Inter,system-ui,sans-serif;padding:32px;color:#0F172A;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0D7A57;padding-bottom:14px;margin-bottom:20px;">
                    <div>
                        <div style="font-size:12px;font-weight:800;color:#0D7A57;text-transform:uppercase;letter-spacing:0.06em;">FruFresco · OnFRU Operational OS</div>
                        <h1 style="margin:4px 0 0 0;font-size:20px;">Estado de Cuenta de Cartera</h1>
                        <div style="font-size:13px;color:#475569;margin-top:4px;"><strong>Cliente:</strong> ${safeClientName} &nbsp;|&nbsp; <strong>NIT:</strong> ${safeNit}</div>
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:11px;color:#64748B;text-transform:uppercase;">Fecha Corte</div>
                        <div style="font-size:13px;font-weight:700;">${escapeHtmlText(today)}</div>
                        <div style="font-size:18px;font-weight:900;color:#0D7A57;margin-top:4px;">${escapeHtmlText(formatCop(client.net_balance))}</div>
                    </div>
                </div>
                <table style="width:100%;border-collapse:collapse;font-size:12px;">
                    <thead>
                        <tr style="background:#F8FAFC;text-align:left;color:#64748B;text-transform:uppercase;font-size:10px;">
                            <th style="padding:8px;border-bottom:1px solid #E2E8F0;">Factura</th>
                            <th style="padding:8px;border-bottom:1px solid #E2E8F0;">Vencimiento</th>
                            <th style="padding:8px;border-bottom:1px solid #E2E8F0;">Estado</th>
                            <th style="padding:8px;border-bottom:1px solid #E2E8F0;text-align:right;">Total Original</th>
                            <th style="padding:8px;border-bottom:1px solid #E2E8F0;text-align:right;">Saldo Neto</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
                <script>window.onload=function(){window.print();}</script>
            </body></html>`);
        win.document.close();
    };

    const todayStr = getBogotaDateString();
    const modalSummaryTotals = useMemo(() => {
        let sumApplied = 0;
        let sumWh = 0;
        for (const vals of Object.values(allocMap)) {
            sumApplied += Number(vals.amount_applied || 0);
            sumWh +=
                Number(vals.retefuente_amount || 0) +
                Number(vals.reteica_amount || 0) +
                Number(vals.reteiva_amount || 0) +
                Number(vals.cent_adjustment || 0);
        }
        return {
            sumApplied: Math.round(sumApplied * 100) / 100,
            sumWh: Math.round(sumWh * 100) / 100,
        };
    }, [allocMap]);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {errorBanner && (
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        borderRadius: '10px',
                        border: '1px solid #FECACA',
                        backgroundColor: '#FEF2F2',
                        padding: '10px 14px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        color: '#DC2626',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <AlertTriangle size={15} color="#DC2626" />
                        <span>{errorBanner}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setErrorBanner(null)}
                        aria-label="Cerrar error"
                        style={{ background: 'transparent', border: 'none', color: '#DC2626', padding: '2px', display: 'inline-flex' }}
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {successBanner && (
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        borderRadius: '10px',
                        border: '1px solid #BBF7D0',
                        backgroundColor: '#ECFDF5',
                        padding: '10px 14px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        color: '#065F46',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <CheckCircle2 size={15} color="#0D7A57" />
                        <span>{successBanner}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setSuccessBanner(null)}
                        aria-label="Cerrar aviso"
                        style={{ background: 'transparent', border: 'none', color: '#065F46', padding: '2px', display: 'inline-flex' }}
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* Arquetipo 1 (DESIGN_SYSTEM_MANUAL): Cinta Métrica Docked 42px Colapsable */}
            {showKpis && (
                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '8px',
                        height: '42px',
                        alignItems: 'center',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                    }}
                >
                    {[
                        { key: 'al_dia' as const, label: 'Al Día', val: aging.alDia, count: aging.countAlDia, color: '#065F46', icon: <CheckCircle2 size={13} color="#0D7A57" /> },
                        { key: 'vencido_1_15' as const, label: '1–15 Días', val: aging.vencido1_15, count: aging.countVencido1_15, color: '#92400E', icon: <Clock size={13} color="#D97706" /> },
                        { key: 'vencido_16_30' as const, label: '16–30 Días', val: aging.vencido16_30, count: aging.countVencido16_30, color: '#B45309', icon: <AlertTriangle size={13} color="#EA580C" /> },
                        { key: 'vencido_30_mas' as const, label: '> 30 Días', val: aging.vencido30Mas, count: aging.countVencido30Mas, color: '#DC2626', icon: <AlertTriangle size={13} color="#DC2626" /> },
                    ].map((cell, idx) => {
                        const active = agingFilter === cell.key;
                        return (
                            <button
                                key={cell.key}
                                type="button"
                                onClick={() => {
                                    setAgingFilter((prev) => (prev === cell.key ? 'all' : cell.key));
                                    setViewLevel('invoices');
                                    setInvoicesPage(1);
                                }}
                                style={{
                                    height: '100%',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                    border: 'none',
                                    borderRight: idx < 3 ? '1px solid #F1F5F9' : 'none',
                                    backgroundColor: active ? '#ECFDF5' : 'transparent',
                                    padding: '0 10px',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                }}
                            >
                                {cell.icon}
                                <span style={{ fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#64748B' }}>
                                    {cell.label}
                                </span>
                                <span style={{ fontSize: '0.84rem', fontWeight: 900, color: cell.color, fontVariantNumeric: 'tabular-nums' }}>
                                    {formatCop(cell.val)}
                                </span>
                                <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B', fontVariantNumeric: 'tabular-nums' }}>
                                    ({cell.count})
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Nivel 2 Toolbar Sticky-Ready + Micro-Telemetría */}
            <div
                ref={toolbarDockRef}
                style={{
                    position: 'sticky',
                    top: `${stickyTopPx}px`,
                    zIndex: 35,
                    backgroundColor: 'rgba(248, 250, 252, 0.96)',
                    backdropFilter: 'blur(12px)',
                    padding: '6px 0',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        padding: '10px 14px',
                        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.03)',
                    }}
                >
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                        {(
                            [
                                { id: 'clients', label: `Por Cliente (${hasSearch ? `${filteredSummaries.length}/${summaries.length}` : summaries.length})` },
                                { id: 'invoices', label: `Facturas Abiertas (${hasSearch ? `${filteredOpenInvoices.length}/${totalOpenInvoices}` : totalOpenInvoices})` },
                                { id: 'payments', label: `Historial Recaudos (${totalPayments})` },
                            ] as const
                        ).map((tab) => {
                        const active = viewLevel === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setViewLevel(tab.id)}
                                style={{
                                    borderRadius: '8px',
                                    padding: '6px 12px',
                                    fontSize: '0.76rem',
                                    fontWeight: 800,
                                    whiteSpace: 'nowrap',
                                    border: active ? '1px solid #0A5F43' : '1px solid #E2E8F0',
                                    backgroundColor: active ? '#0D7A57' : '#F1F5F9',
                                    color: active ? '#FFFFFF' : '#475569',
                                }}
                            >
                                {tab.label}
                            </button>
                        );
                    })}

                    <span
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            height: '28px',
                            padding: '0 10px',
                            borderRadius: '6px',
                            backgroundColor: '#ECFDF5',
                            border: '1px solid #BBF7D0',
                            fontSize: '0.75rem',
                            fontWeight: 900,
                            color: '#065F46',
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        Saldo Neto: {formatCop(aging.totalNetPortfolio)}
                    </span>

                    {selectedClientFilter && (
                        <button
                            type="button"
                            onClick={() => {
                                setSelectedClientFilter(null);
                                setInvoicesPage(1);
                            }}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                height: '28px',
                                padding: '0 8px',
                                borderRadius: '6px',
                                border: '1px solid #BFDBFE',
                                backgroundColor: '#EFF6FF',
                                color: '#1D4ED8',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <span>Cliente: {selectedClientFilter.name}</span>
                            <X size={12} />
                        </button>
                    )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <Search size={14} color="#94A3B8" style={{ position: 'absolute', left: '10px', pointerEvents: 'none' }} />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Buscar cliente, NIT o FV..."
                            style={{
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                padding: '6px 10px 6px 30px',
                                fontSize: '0.78rem',
                                color: '#0F172A',
                                backgroundColor: '#FFFFFF',
                                width: '205px',
                                outline: 'none',
                            }}
                        />
                    </div>

                    <button
                        type="button"
                        onClick={toggleKpis}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            borderRadius: '8px',
                            border: '1px solid #E2E8F0',
                            backgroundColor: '#F8FAFC',
                            padding: '6px 10px',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            color: '#475569',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {showKpis ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        {showKpis ? 'Ocultar KPIs' : 'Ver KPIs'}
                    </button>

                    {canEdit && (
                        <button
                            type="button"
                            onClick={() => setImportOpen(true)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                padding: '6px 10px',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                color: '#0F172A',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <FileSpreadsheet size={14} color="#0D7A57" />
                            Cruce World Office
                        </button>
                    )}

                    {viewLevel === 'payments' && (
                        <button
                            type="button"
                            onClick={handleExportRcCsv}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                padding: '6px 10px',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                color: '#0F172A',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <Download size={14} color="#0D7A57" />
                            Exportar RC
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => fetchLedger(page, invoicesPage)}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            padding: '6px 10px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            color: '#475569',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <RefreshCw size={13} />
                        Actualizar
                    </button>
                </div>
                </div>
            </div>

            {viewLevel === 'clients' && (
                <div style={{ overflow: 'visible', borderRadius: '12px', border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                        <thead>
                            <tr>
                                {(
                                    [
                                        { key: 'client_name', label: 'Cliente / Grupo', align: 'left', first: true },
                                        { key: 'nit', label: 'NIT', align: 'left', first: false },
                                        { key: 'invoice_count', label: 'Facturas', align: 'right', first: false },
                                        { key: 'net_balance', label: 'Saldo Neto', align: 'right', first: false },
                                        { key: 'cupo_aprobado', label: 'Cupo Aprobado', align: 'right', first: false },
                                    ] as const
                                ).map((col) => {
                                    const isActive = clientSort?.key === col.key;
                                    const dir = isActive ? clientSort.dir : null;
                                    return (
                                        <th
                                            key={col.key}
                                            aria-sort={isActive ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                                            style={{
                                                ...thStyle,
                                                textAlign: col.align,
                                                borderTopLeftRadius: col.first ? '12px' : undefined,
                                            }}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setClientSort((prev) => toggleTriStateSort(prev, col.key))}
                                                style={{
                                                    ...SORT_BTN_STYLE,
                                                    justifyContent: col.align === 'right' ? 'flex-end' : 'flex-start',
                                                    width: col.align === 'right' ? '100%' : undefined,
                                                }}
                                            >
                                                <span>{col.label}</span>
                                                {dir === 'asc' ? (
                                                    <ArrowUp size={13} color="#0D7A57" />
                                                ) : dir === 'desc' ? (
                                                    <ArrowDown size={13} color="#0D7A57" />
                                                ) : (
                                                    <ArrowUpDown size={12} color="#94A3B8" />
                                                )}
                                            </button>
                                        </th>
                                    );
                                })}
                                <th style={{ ...thStyle, textAlign: 'right', borderTopRightRadius: '12px' }}>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sortedSummaries.map((c) => {
                                const ratio = c.cupo_aprobado > 0 ? Math.round((c.net_balance / c.cupo_aprobado) * 100) : 0;
                                const waText = encodeURIComponent(
                                    `Hola ${c.client_name}, te saludamos de Cartera FruFresco. Tu saldo neto pendiente actual es ${formatCop(c.net_balance)} (${c.invoice_count} factura(s)).`
                                );
                                return (
                                    <tr key={c.group_profile_id}>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.80rem', fontWeight: 800, color: '#0F172A' }}>
                                            {c.client_name}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.68rem', fontWeight: 600, color: '#64748B', fontFamily: 'monospace' }}>
                                            {c.nit || '—'}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right' }}>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedClientFilter({ id: c.group_profile_id, name: c.client_name });
                                                    setViewLevel('invoices');
                                                    setInvoicesPage(1);
                                                }}
                                                style={{
                                                    borderRadius: '6px',
                                                    border: '1px solid #E2E8F0',
                                                    backgroundColor: '#F8FAFC',
                                                    padding: '2px 8px',
                                                    fontSize: '0.74rem',
                                                    fontWeight: 800,
                                                    color: '#0D7A57',
                                                    fontVariantNumeric: 'tabular-nums',
                                                }}
                                            >
                                                {c.invoice_count}
                                            </button>
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right', fontSize: '0.84rem', fontWeight: 900, color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>
                                            {formatCop(c.net_balance)}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right', fontSize: '0.75rem', fontWeight: 700, color: ratio >= 90 ? '#DC2626' : '#475569', fontVariantNumeric: 'tabular-nums' }}>
                                            {c.cupo_aprobado > 0 ? `${formatCop(c.cupo_aprobado)} (${ratio}%)` : 'Sin cupo'}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right' }}>
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                {canEdit && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openPayModal(c)}
                                                        style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px',
                                                            borderRadius: '7px',
                                                            border: '1px solid #0A5F43',
                                                            backgroundColor: '#0D7A57',
                                                            padding: '5px 10px',
                                                            fontSize: '0.72rem',
                                                            fontWeight: 800,
                                                            color: '#FFFFFF',
                                                            whiteSpace: 'nowrap',
                                                        }}
                                                    >
                                                        <Plus size={13} />
                                                        Registrar Recaudo
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handlePrintClientStatement(c)}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        borderRadius: '7px',
                                                        border: '1px solid #CBD5E1',
                                                        backgroundColor: '#F8FAFC',
                                                        padding: '5px 9px',
                                                        fontSize: '0.72rem',
                                                        fontWeight: 700,
                                                        color: '#334155',
                                                        whiteSpace: 'nowrap',
                                                    }}
                                                >
                                                    <FileText size={13} />
                                                    Estado
                                                </button>
                                                <a
                                                    href={`https://wa.me/?text=${waText}`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        borderRadius: '7px',
                                                        border: '1px solid #A7F3D0',
                                                        backgroundColor: '#ECFDF5',
                                                        padding: '5px 9px',
                                                        fontSize: '0.72rem',
                                                        fontWeight: 800,
                                                        color: '#047857',
                                                        whiteSpace: 'nowrap',
                                                    }}
                                                >
                                                    <MessageCircle size={13} />
                                                    Cobro
                                                </a>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {!loading && sortedSummaries.length === 0 && (
                                <tr>
                                    <td colSpan={6} style={{ padding: '28px 16px', textAlign: 'center', fontSize: '0.82rem', color: '#64748B' }}>
                                        No hay saldos pendientes en el libro mayor.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {viewLevel === 'invoices' && (
                <div style={{ overflow: 'visible', borderRadius: '12px', border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                        <thead>
                            <tr>
                                {(
                                    [
                                        { key: 'invoice_number', label: 'Factura', align: 'left', first: true, last: false },
                                        { key: 'client_name', label: 'Cliente', align: 'left', first: false, last: false },
                                        { key: 'due_date', label: 'Vencimiento', align: 'left', first: false, last: false },
                                        { key: 'status', label: 'Estado', align: 'left', first: false, last: false },
                                        { key: 'total_final', label: 'Total Original', align: 'right', first: false, last: false },
                                        { key: 'net_balance', label: 'Saldo Neto Vivo', align: 'right', first: false, last: true },
                                    ] as const
                                ).map((col) => {
                                    const isActive = invoiceSort?.key === col.key;
                                    const dir = isActive ? invoiceSort.dir : null;
                                    return (
                                        <th
                                            key={col.key}
                                            aria-sort={isActive ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                                            style={{
                                                ...thStyle,
                                                textAlign: col.align,
                                                borderTopLeftRadius: col.first ? '12px' : undefined,
                                                borderTopRightRadius: col.last ? '12px' : undefined,
                                            }}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setInvoiceSort((prev) => toggleTriStateSort(prev, col.key))}
                                                style={{
                                                    ...SORT_BTN_STYLE,
                                                    justifyContent: col.align === 'right' ? 'flex-end' : 'flex-start',
                                                    width: col.align === 'right' ? '100%' : undefined,
                                                }}
                                            >
                                                <span>{col.label}</span>
                                                {dir === 'asc' ? (
                                                    <ArrowUp size={13} color="#0D7A57" />
                                                ) : dir === 'desc' ? (
                                                    <ArrowDown size={13} color="#0D7A57" />
                                                ) : (
                                                    <ArrowUpDown size={12} color="#94A3B8" />
                                                )}
                                            </button>
                                        </th>
                                    );
                                })}
                            </tr>
                        </thead>
                        <tbody>
                            {(invoiceSort
                                ? [...filteredOpenInvoices].sort((a, b) => {
                                      const factor = invoiceSort.dir === 'asc' ? 1 : -1;
                                      const getStatusLabel = (inv: OpenInvoiceItem) => {
                                          if (inv.derived_payment_status === 'partial') return 'Parcial';
                                          const d = inv.due_date ? diffBogotaDays(inv.due_date, todayStr) : 0;
                                          return Number.isFinite(d) && d > 0 ? 'Vencida' : 'Pendiente';
                                      };
                                      switch (invoiceSort.key) {
                                          case 'invoice_number':
                                              return compareEsText(a.invoice_number, b.invoice_number) * factor;
                                          case 'client_name':
                                              return compareEsText(a.client_name, b.client_name) * factor;
                                          case 'due_date':
                                              return compareEsText(a.due_date, b.due_date) * factor;
                                          case 'status':
                                              return compareEsText(getStatusLabel(a), getStatusLabel(b)) * factor;
                                          case 'total_final':
                                              return compareNumeric(a.total_final, b.total_final) * factor;
                                          case 'net_balance':
                                              return compareNumeric(a.net_balance, b.net_balance) * factor;
                                      }
                                  })
                                : filteredOpenInvoices
                            ).map((inv) => {
                                const diff = inv.due_date ? diffBogotaDays(inv.due_date, todayStr) : 0;
                                const overdue = Number.isFinite(diff) && diff > 0;
                                return (
                                    <tr key={inv.id}>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', fontFamily: 'monospace' }}>
                                            {inv.invoice_number}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.78rem', fontWeight: 700, color: '#0F172A' }}>
                                            {inv.client_name || '—'}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.72rem', fontWeight: 600, color: overdue ? '#DC2626' : '#64748B', fontFamily: 'monospace' }}>
                                            {inv.due_date || '—'} {overdue ? `(+${diff}d)` : ''}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px' }}>
                                            <span
                                                style={{
                                                    display: 'inline-block',
                                                    borderRadius: '6px',
                                                    padding: '2px 8px',
                                                    fontSize: '0.68rem',
                                                    fontWeight: 800,
                                                    backgroundColor: inv.derived_payment_status === 'partial' ? '#EFF6FF' : overdue ? '#FEF2F2' : '#FFFBEB',
                                                    border: inv.derived_payment_status === 'partial' ? '1px solid #BFDBFE' : overdue ? '1px solid #FECACA' : '1px solid #FDE68A',
                                                    color: inv.derived_payment_status === 'partial' ? '#1D4ED8' : overdue ? '#DC2626' : '#92400E',
                                                }}
                                            >
                                                {inv.derived_payment_status === 'partial' ? 'Parcial' : overdue ? 'Vencida' : 'Pendiente'}
                                            </span>
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right', fontSize: '0.78rem', fontWeight: 600, color: '#64748B', fontVariantNumeric: 'tabular-nums' }}>
                                            {formatCop(inv.total_final)}
                                        </td>
                                        <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right', fontSize: '0.84rem', fontWeight: 900, color: '#0D7A57', fontVariantNumeric: 'tabular-nums' }}>
                                            {formatCop(inv.net_balance)}
                                        </td>
                                    </tr>
                                );
                            })}
                            {!loading && filteredOpenInvoices.length === 0 && (
                                <tr>
                                    <td colSpan={6} style={{ padding: '28px 16px', textAlign: 'center', fontSize: '0.82rem', color: '#64748B' }}>
                                        No hay facturas abiertas para el filtro actual.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            borderTop: '1px solid #E2E8F0',
                            padding: '10px 14px',
                            fontSize: '0.74rem',
                            color: '#475569',
                            backgroundColor: '#F8FAFC',
                        }}
                    >
                        <span>Página {invoicesPage} · Total {totalOpenInvoices} facturas abiertas</span>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                                type="button"
                                disabled={invoicesPage <= 1}
                                onClick={() => setInvoicesPage((p) => Math.max(1, p - 1))}
                                style={{
                                    borderRadius: '7px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '4px 10px',
                                    fontWeight: 700,
                                    color: '#334155',
                                    opacity: invoicesPage <= 1 ? 0.45 : 1,
                                    cursor: invoicesPage <= 1 ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Anterior
                            </button>
                            <button
                                type="button"
                                disabled={invoicesPage * pageSize >= totalOpenInvoices}
                                onClick={() => setInvoicesPage((p) => p + 1)}
                                style={{
                                    borderRadius: '7px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '4px 10px',
                                    fontWeight: 700,
                                    color: '#334155',
                                    opacity: invoicesPage * pageSize >= totalOpenInvoices ? 0.45 : 1,
                                    cursor: invoicesPage * pageSize >= totalOpenInvoices ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Siguiente
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {viewLevel === 'payments' && (
                <div style={{ overflow: 'visible', borderRadius: '12px', border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                        <thead>
                            <tr>
                                {(
                                    [
                                        { key: 'payment_date', label: 'Fecha', align: 'left', first: true },
                                        { key: 'origin', label: 'Origen / Método', align: 'left', first: false },
                                        { key: 'reference_number', label: 'Referencia', align: 'left', first: false },
                                        { key: 'amount_received', label: 'Recibido', align: 'right', first: false },
                                        { key: 'status', label: 'Estado', align: 'left', first: false },
                                    ] as const
                                ).map((col) => {
                                    const isActive = paymentSort?.key === col.key;
                                    const dir = isActive ? paymentSort.dir : null;
                                    return (
                                        <th
                                            key={col.key}
                                            aria-sort={isActive ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                                            style={{
                                                ...thStyle,
                                                textAlign: col.align,
                                                borderTopLeftRadius: col.first ? '12px' : undefined,
                                            }}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setPaymentSort((prev) => toggleTriStateSort(prev, col.key))}
                                                style={{
                                                    ...SORT_BTN_STYLE,
                                                    justifyContent: col.align === 'right' ? 'flex-end' : 'flex-start',
                                                    width: col.align === 'right' ? '100%' : undefined,
                                                }}
                                            >
                                                <span>{col.label}</span>
                                                {dir === 'asc' ? (
                                                    <ArrowUp size={13} color="#0D7A57" />
                                                ) : dir === 'desc' ? (
                                                    <ArrowDown size={13} color="#0D7A57" />
                                                ) : (
                                                    <ArrowUpDown size={12} color="#94A3B8" />
                                                )}
                                            </button>
                                        </th>
                                    );
                                })}
                                <th style={{ ...thStyle, textAlign: 'right', borderTopRightRadius: '12px' }}>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(paymentSort
                                ? [...payments].sort((a, b) => {
                                      const factor = paymentSort.dir === 'asc' ? 1 : -1;
                                      switch (paymentSort.key) {
                                          case 'payment_date':
                                              return compareEsText(a.payment_date, b.payment_date) * factor;
                                          case 'origin':
                                              return compareEsText(`${a.origin} ${a.payment_method}`, `${b.origin} ${b.payment_method}`) * factor;
                                          case 'reference_number':
                                              return compareEsText(a.reference_number, b.reference_number) * factor;
                                          case 'amount_received':
                                              return compareNumeric(a.amount_received, b.amount_received) * factor;
                                          case 'status':
                                              return compareEsText(a.status, b.status) * factor;
                                      }
                                  })
                                : payments
                            ).map((p) => (
                                <tr key={p.id}>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.76rem', fontWeight: 700, color: '#0F172A', fontFamily: 'monospace' }}>
                                        {formatBogotaDate(p.payment_date, { day: '2-digit', month: '2-digit', year: 'numeric' })}
                                    </td>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.78rem', color: '#475569' }}>
                                        <span style={{ fontWeight: 800, color: '#0F172A' }}>{p.origin}</span> · {p.payment_method}
                                    </td>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', fontSize: '0.75rem', color: '#64748B', fontFamily: 'monospace' }}>
                                        {p.reference_number || '—'}
                                    </td>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right', fontSize: '0.84rem', fontWeight: 900, color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>
                                        {formatCop(p.amount_received)}
                                    </td>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px' }}>
                                        <span
                                            style={{
                                                display: 'inline-block',
                                                borderRadius: '6px',
                                                padding: '2px 8px',
                                                fontSize: '0.68rem',
                                                fontWeight: 800,
                                                backgroundColor: p.status === 'posted' ? '#ECFDF5' : '#FEF2F2',
                                                border: p.status === 'posted' ? '1px solid #BBF7D0' : '1px solid #FECACA',
                                                color: p.status === 'posted' ? '#065F46' : '#DC2626',
                                            }}
                                        >
                                            {p.status === 'posted' ? 'Aplicado' : 'Anulado'}
                                        </span>
                                    </td>
                                    <td style={{ ...TD_BORDER_STYLE, padding: '10px 14px', textAlign: 'right' }}>
                                        {canEdit && p.status === 'posted' && (
                                            <button
                                                type="button"
                                                onClick={() => handleVoidPayment(p.id)}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    borderRadius: '7px',
                                                    border: '1px solid #FECACA',
                                                    backgroundColor: '#FEF2F2',
                                                    padding: '4px 9px',
                                                    fontSize: '0.72rem',
                                                    fontWeight: 800,
                                                    color: '#DC2626',
                                                    whiteSpace: 'nowrap',
                                                }}
                                            >
                                                <XCircle size={13} />
                                                Anular
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {!loading && payments.length === 0 && (
                                <tr>
                                    <td colSpan={6} style={{ padding: '28px 16px', textAlign: 'center', fontSize: '0.82rem', color: '#64748B' }}>
                                        Aún no hay recaudos registrados en el libro mayor.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            borderTop: '1px solid #E2E8F0',
                            padding: '10px 14px',
                            fontSize: '0.74rem',
                            color: '#475569',
                            backgroundColor: '#F8FAFC',
                        }}
                    >
                        <span>Página {page} · Total {totalPayments} recaudos</span>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                                type="button"
                                disabled={page <= 1}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                style={{
                                    borderRadius: '7px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '4px 10px',
                                    fontWeight: 700,
                                    color: '#334155',
                                    opacity: page <= 1 ? 0.45 : 1,
                                    cursor: page <= 1 ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Anterior
                            </button>
                            <button
                                type="button"
                                disabled={page * pageSize >= totalPayments}
                                onClick={() => setPage((p) => p + 1)}
                                style={{
                                    borderRadius: '7px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '4px 10px',
                                    fontWeight: 700,
                                    color: '#334155',
                                    opacity: page * pageSize >= totalPayments ? 0.45 : 1,
                                    cursor: page * pageSize >= totalPayments ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Siguiente
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Maestro 5 Capas (DESIGN_SYSTEM_MANUAL §6): Registrar Recaudo Multi-Factura */}
            {payModalClient && (
                <div
                    style={{
                        position: 'fixed',
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        zIndex: 1000,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(6px)',
                        padding: '16px',
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            maxHeight: '92vh',
                            width: '100%',
                            maxWidth: '940px',
                            overflow: 'hidden',
                            borderRadius: '20px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #E2E8F0',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.28)',
                        }}
                    >
                        {/* Capa 1: Header Maestro */}
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                backgroundColor: '#F8FAFC',
                                borderBottom: '1px solid #E2E8F0',
                                padding: '16px 22px',
                            }}
                        >
                            <div>
                                <div style={{ fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B' }}>
                                    Libro Mayor de Cartera · Recaudo Multi-Factura
                                </div>
                                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.05rem', fontWeight: 900, color: '#0D7A57', margin: '2px 0 0 0' }}>
                                    <DollarSign size={18} color="#0D7A57" />
                                    {payModalClient.client_name}
                                </h3>
                                <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '2px', fontFamily: 'monospace' }}>
                                    NIT: {payModalClient.nit || '—'} · Saldo Neto: {formatCop(payModalClient.net_balance)}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPayModalClient(null)}
                                aria-label="Cerrar modal de recaudo"
                                style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', color: '#475569', padding: '6px', display: 'inline-flex' }}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {/* Capa 2: Cuadrícula Superior de Controles */}
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                                gap: '10px',
                                backgroundColor: '#F8FAFC',
                                borderBottom: '1px solid #E2E8F0',
                                padding: '14px 22px',
                            }}
                        >
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', color: '#64748B' }}>
                                Fecha Bancaria
                                <input
                                    type="date"
                                    value={paymentDate}
                                    onChange={(e) => setPaymentDate(e.target.value)}
                                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '7px 10px', fontSize: '0.82rem', color: '#0F172A', backgroundColor: '#FFFFFF' }}
                                />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', color: '#64748B' }}>
                                Monto Recibido (COP)
                                <input
                                    type="number"
                                    min="0"
                                    value={amountReceived}
                                    onChange={(e) => setAmountReceived(e.target.value)}
                                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '7px 10px', fontSize: '0.82rem', color: '#0F172A', backgroundColor: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}
                                />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', color: '#64748B' }}>
                                Método
                                <select
                                    value={paymentMethod}
                                    onChange={(e) => setPaymentMethod(e.target.value as 'transferencia' | 'efectivo_ruta' | 'cheque' | 'consignacion' | 'otro')}
                                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '7px 10px', fontSize: '0.82rem', color: '#0F172A', backgroundColor: '#FFFFFF' }}
                                >
                                    <option value="transferencia">Transferencia</option>
                                    <option value="consignacion">Consignación</option>
                                    <option value="efectivo_ruta">Efectivo Ruta</option>
                                    <option value="cheque">Cheque</option>
                                    <option value="otro">Otro</option>
                                </select>
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', color: '#64748B' }}>
                                Banco
                                <input
                                    type="text"
                                    value={bankName}
                                    onChange={(e) => setBankName(e.target.value)}
                                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '7px 10px', fontSize: '0.82rem', color: '#0F172A', backgroundColor: '#FFFFFF' }}
                                />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', color: '#64748B' }}>
                                Referencia / Comprobante
                                <input
                                    type="text"
                                    value={referenceNumber}
                                    onChange={(e) => setReferenceNumber(e.target.value)}
                                    style={{ width: '100%', borderRadius: '8px', border: '1px solid #CBD5E1', padding: '7px 10px', fontSize: '0.82rem', color: '#0F172A', backgroundColor: '#FFFFFF' }}
                                />
                            </label>
                            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                                <button
                                    type="button"
                                    onClick={handleSuggestFifo}
                                    style={{
                                        width: '100%',
                                        borderRadius: '8px',
                                        border: '1px solid #0F172A',
                                        backgroundColor: '#0F172A',
                                        padding: '8px 12px',
                                        fontSize: '0.78rem',
                                        fontWeight: 800,
                                        color: '#FFFFFF',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    Sugerir FIFO
                                </button>
                            </div>
                        </div>

                        {/* Capa 3: Cinta de Sección */}
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                backgroundColor: '#FFFFFF',
                                borderBottom: '1px solid #E2E8F0',
                                padding: '8px 22px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                color: '#0F172A',
                            }}
                        >
                            <span>
                                Distribución por Factura Abierta (
                                {loadingModalInvoices ? 'Cargando facturas...' : `${clientInvoices.length} facturas`})
                            </span>
                            <span style={{ color: '#64748B', fontVariantNumeric: 'tabular-nums' }}>
                                Aplicado: {formatCop(modalSummaryTotals.sumApplied)} · Retenciones/Ajuste: {formatCop(modalSummaryTotals.sumWh)}
                            </span>
                        </div>

                        {/* Capa 4: Scrollbox Dedicado con Thead Congelado */}
                        <div style={{ flex: 1, overflowY: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.76rem' }}>
                                <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                                    <tr>
                                        <th style={MODAL_TH_STYLE}>Factura</th>
                                        <th style={MODAL_TH_STYLE}>Saldo</th>
                                        <th style={MODAL_TH_STYLE}>Abono</th>
                                        <th style={MODAL_TH_STYLE}>ReteFuente</th>
                                        <th style={MODAL_TH_STYLE}>ReteICA</th>
                                        <th style={MODAL_TH_STYLE}>ReteIVA</th>
                                        <th style={MODAL_TH_STYLE}>Ajuste (±$100)</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {clientInvoices.map((inv) => {
                                        const cur = allocMap[inv.id] || {
                                            amount_applied: '',
                                            retefuente_amount: '',
                                            reteica_amount: '',
                                            reteiva_amount: '0',
                                            cent_adjustment: '0',
                                        };
                                        const updateField = (field: keyof typeof cur, value: string) =>
                                            setAllocMap((prev) => ({ ...prev, [inv.id]: { ...cur, [field]: value } }));
                                        return (
                                            <tr key={inv.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                                <td style={{ padding: '8px 14px', fontWeight: 800, color: '#0F172A', fontFamily: 'monospace' }}>{inv.invoice_number}</td>
                                                <td style={{ padding: '8px 14px', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#475569' }}>
                                                    {formatCop(inv.net_balance ?? inv.total_final)}
                                                </td>
                                                <td style={{ padding: '8px 14px' }}>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        value={cur.amount_applied}
                                                        onChange={(e) => updateField('amount_applied', e.target.value)}
                                                        style={{ width: '98px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '5px 8px', fontSize: '0.76rem' }}
                                                    />
                                                </td>
                                                <td style={{ padding: '8px 14px' }}>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        value={cur.retefuente_amount}
                                                        onChange={(e) => updateField('retefuente_amount', e.target.value)}
                                                        style={{ width: '82px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '5px 8px', fontSize: '0.76rem' }}
                                                    />
                                                </td>
                                                <td style={{ padding: '8px 14px' }}>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        value={cur.reteica_amount}
                                                        onChange={(e) => updateField('reteica_amount', e.target.value)}
                                                        style={{ width: '82px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '5px 8px', fontSize: '0.76rem' }}
                                                    />
                                                </td>
                                                <td style={{ padding: '8px 14px' }}>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        value={cur.reteiva_amount}
                                                        onChange={(e) => updateField('reteiva_amount', e.target.value)}
                                                        style={{ width: '82px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '5px 8px', fontSize: '0.76rem' }}
                                                    />
                                                </td>
                                                <td style={{ padding: '8px 14px' }}>
                                                    <input
                                                        type="number"
                                                        min="-100"
                                                        max="100"
                                                        value={cur.cent_adjustment}
                                                        onChange={(e) => updateField('cent_adjustment', e.target.value)}
                                                        style={{ width: '82px', borderRadius: '6px', border: '1px solid #CBD5E1', padding: '5px 8px', fontSize: '0.76rem' }}
                                                    />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Capa 5: Footer Sticky Docked */}
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                backgroundColor: '#F8FAFC',
                                borderTop: '1px solid #E2E8F0',
                                padding: '12px 22px',
                            }}
                        >
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', fontVariantNumeric: 'tabular-nums' }}>
                                Recibido: {formatCop(Number(amountReceived || 0))} · Efecto Total: {formatCop(modalSummaryTotals.sumApplied + modalSummaryTotals.sumWh)}
                            </span>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                    type="button"
                                    onClick={() => setPayModalClient(null)}
                                    style={{
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#FFFFFF',
                                        padding: '8px 14px',
                                        fontSize: '0.8rem',
                                        fontWeight: 700,
                                        color: '#475569',
                                    }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    disabled={submittingPayment}
                                    onClick={handleSubmitPayment}
                                    style={{
                                        borderRadius: '8px',
                                        border: '1px solid #0A5F43',
                                        backgroundColor: '#0D7A57',
                                        padding: '8px 16px',
                                        fontSize: '0.8rem',
                                        fontWeight: 800,
                                        color: '#FFFFFF',
                                        opacity: submittingPayment ? 0.5 : 1,
                                        cursor: submittingPayment ? 'not-allowed' : 'pointer',
                                    }}
                                >
                                    {submittingPayment ? 'Guardando...' : 'Aplicar Recaudo'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal Maestro 5 Capas: Importación Histórica World Office */}
            {importOpen && (
                <div
                    style={{
                        position: 'fixed',
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        zIndex: 1000,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(6px)',
                        padding: '16px',
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            width: '100%',
                            maxWidth: '640px',
                            maxHeight: '92vh',
                            overflow: 'hidden',
                            borderRadius: '20px',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #E2E8F0',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.28)',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                backgroundColor: '#F8FAFC',
                                borderBottom: '1px solid #E2E8F0',
                                padding: '14px 20px',
                            }}
                        >
                            <div>
                                <div style={{ fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B' }}>
                                    Puerta 4 · Día Cero & Conciliación Contable
                                </div>
                                <h3 style={{ fontSize: '1.02rem', fontWeight: 900, color: '#0D7A57', margin: '2px 0 0 0' }}>
                                    Importación Histórica World Office
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setImportOpen(false)}
                                aria-label="Cerrar importador"
                                style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', color: '#475569', padding: '6px', display: 'inline-flex' }}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div style={{ padding: '16px 20px', overflowY: 'auto' }}>
                            <p style={{ marginBottom: '8px', fontSize: '0.75rem', color: '#475569' }}>
                                Pega filas con formato: <code>FACTURA,YYYY-MM-DD,MONTO,REFERENCIA</code>
                            </p>
                            <textarea
                                rows={6}
                                value={importCsv}
                                onChange={(e) => setImportCsv(e.target.value)}
                                placeholder="FV-1001,2026-12-28,450000,RC-901"
                                style={{
                                    width: '100%',
                                    borderRadius: '10px',
                                    border: '1px solid #CBD5E1',
                                    padding: '12px',
                                    fontFamily: 'monospace',
                                    fontSize: '0.76rem',
                                    color: '#0F172A',
                                }}
                            />
                            {importPreview && (
                                <div
                                    style={{
                                        marginTop: '12px',
                                        borderRadius: '10px',
                                        border: '1px solid #E2E8F0',
                                        backgroundColor: '#F8FAFC',
                                        padding: '10px 12px',
                                        fontSize: '0.76rem',
                                        color: '#0F172A',
                                    }}
                                >
                                    Coincidentes: <strong>{importPreview.matchedCount}</strong> · Omitidas:{' '}
                                    <strong>{importPreview.skippedCount}</strong> · Sin cruce:{' '}
                                    <strong>{importPreview.unmatchedInvoices.length}</strong>
                                </div>
                            )}
                        </div>

                        <div
                            style={{
                                display: 'flex',
                                justifyContent: 'flex-end',
                                gap: '8px',
                                backgroundColor: '#F8FAFC',
                                borderTop: '1px solid #E2E8F0',
                                padding: '12px 20px',
                            }}
                        >
                            <button
                                type="button"
                                onClick={() => setImportOpen(false)}
                                style={{
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '8px 14px',
                                    fontSize: '0.8rem',
                                    fontWeight: 700,
                                    color: '#475569',
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                disabled={importingWo}
                                onClick={() => handleRunImportWo(true)}
                                style={{
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    padding: '8px 14px',
                                    fontSize: '0.8rem',
                                    fontWeight: 700,
                                    color: '#0F172A',
                                    opacity: importingWo ? 0.5 : 1,
                                    cursor: importingWo ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Previsualizar (Dry-Run)
                            </button>
                            <button
                                type="button"
                                disabled={importingWo || !importPreview || importPreview.matchedCount === 0}
                                onClick={() => handleRunImportWo(false)}
                                style={{
                                    borderRadius: '8px',
                                    border: '1px solid #0A5F43',
                                    backgroundColor: '#0D7A57',
                                    padding: '8px 14px',
                                    fontSize: '0.8rem',
                                    fontWeight: 800,
                                    color: '#FFFFFF',
                                    opacity: importingWo || !importPreview || importPreview.matchedCount === 0 ? 0.5 : 1,
                                    cursor: importingWo || !importPreview || importPreview.matchedCount === 0 ? 'not-allowed' : 'pointer',
                                }}
                            >
                                Confirmar Importación
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
