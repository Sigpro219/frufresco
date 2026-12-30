'use client';

import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
    FileText,
    FileSpreadsheet,
    ShieldCheck,
    Eye,
    RotateCcw,
    ShoppingCart,
    Search,
    MoreHorizontal,
    Printer,
    ChevronLeft,
    ChevronRight,
    ChevronDown,
    AlertTriangle,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
    Loader2,
    Calendar,
    SlidersHorizontal,
    X,
    Edit3,
    PackageX,
    Lock,
    Clock,
    MessageCircle,
} from 'lucide-react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import { THEME } from '@/lib/adminTheme';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import { addBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import {
    DEFAULT_B2B_INVOICES_FACETS,
    getDocumentKindBadge,
    isB2BOrderEligibleForNovelty,
    type B2BInvoiceListRow,
    type B2BInvoicesFacetTelemetry,
    type B2BInvoicesPillCounts,
    type B2BInvoicesQueryParams,
    type B2BInvoicesSortField,
    type B2BInvoicesSummaryKpis,
} from '@/lib/b2b/b2bInvoiceStatus';
import { B2BTab } from '@/hooks/useB2BDashboardData';

interface B2BInvoicesTabProps {
    t: any;
    locale: string;
    invoices: B2BInvoiceListRow[];
    isLoadingInvoices: boolean;
    canOrder?: boolean;
    isUnpricedNoAgreement?: boolean;
    hasActiveCartItems?: boolean;
    query: B2BInvoicesQueryParams;
    onQueryChange: (next: Partial<B2BInvoicesQueryParams>) => void;
    totalCount: number;
    hasMore: boolean;
    summary: B2BInvoicesSummaryKpis;
    facets?: B2BInvoicesFacetTelemetry;
    isMultiBranchScope: boolean;
    onExportAllInvoices?: () => Promise<B2BInvoiceListRow[]>;
    onPrefetchInvoice?: (orderId: string) => void;
    onViewInvoice: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onReportNovelty: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onReorder: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onEditOrder?: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onCancelOrder?: (inv: B2BInvoiceListRow) => void;
    setActiveTab: (tab: B2BTab) => void;
}

type PeriodPreset = 'all' | 'this_month' | 'last_month' | 'last_30_days' | 'custom';

interface DocFilterOption {
    key: B2BInvoicesQueryParams['docType'];
    facetKey: keyof B2BInvoicesPillCounts;
    labelEs: string;
    labelEn: string;
}

const MAIN_DOC_FILTERS: DocFilterOption[] = [
    { key: 'all', facetKey: 'all', labelEs: 'Todos', labelEn: 'All' },
    { key: 'invoice', facetKey: 'invoice', labelEs: 'Facturas', labelEn: 'Invoices' },
    { key: 'remission', facetKey: 'remission', labelEs: 'Remisiones', labelEn: 'Remissions' },
];

const SECONDARY_DOC_FILTERS: DocFilterOption[] = [
    { key: 'other', facetKey: 'other', labelEs: 'Reposiciones de garantía', labelEn: 'Warranty replacements' },
    { key: 'credit_note', facetKey: 'credit_note', labelEs: 'Con Nota Crédito', labelEn: 'With Credit Note' },
    { key: 'pqr', facetKey: 'pqr', labelEs: 'Con Novedad abierta', labelEn: 'With open claim' },
    { key: 'remission_zero', facetKey: 'remission_zero', labelEs: 'Pendientes de precio', labelEn: 'Pending pricing' },
];

export default function B2BInvoicesTab({
    t,
    locale,
    invoices,
    isLoadingInvoices,
    canOrder = true,
    isUnpricedNoAgreement = false,
    hasActiveCartItems = false,
    query,
    onQueryChange,
    totalCount,
    hasMore,
    summary,
    facets = DEFAULT_B2B_INVOICES_FACETS,
    isMultiBranchScope,
    onExportAllInvoices,
    onPrefetchInvoice,
    onViewInvoice,
    onReportNovelty,
    onReorder,
    onEditOrder,
    onCancelOrder,
    setActiveTab,
}: B2BInvoicesTabProps) {
    const isEn = locale === 'en';
    const [searchInput, setSearchInput] = useState(query.q || '');
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [lockedModalInv, setLockedModalInv] = useState<B2BInvoiceListRow | null>(null);
    const [isMoreFiltersOpen, setIsMoreFiltersOpen] = useState(false);
    const [periodPreset, setPeriodPreset] = useState<PeriodPreset>(() =>
        query.from || query.to ? 'custom' : 'all'
    );
    const [pendingReorderInv, setPendingReorderInv] = useState<B2BInvoiceListRow | null>(null);
    const [isReordering, setIsReordering] = useState(false);
    const [isExportingExcel, setIsExportingExcel] = useState(false);
    const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null);
    const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const moreFiltersRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!cardEl || !toolbarEl) return;
        const updateHeight = () => {
            const h = toolbarEl.getBoundingClientRect().height;
            cardEl.style.setProperty('--b2b-invoices-toolbar-height', `${h}px`);
        };
        updateHeight();
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(updateHeight);
            observer.observe(toolbarEl);
        }
        return () => {
            observer?.disconnect();
            cardEl.style.removeProperty('--b2b-invoices-toolbar-height');
        };
    }, [cardEl, toolbarEl]);

    useEffect(() => {
        const handleSlashShortcut = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (
                tag === 'INPUT' ||
                tag === 'TEXTAREA' ||
                tag === 'SELECT' ||
                target?.isContentEditable
            ) {
                return;
            }
            e.preventDefault();
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
        };
        document.addEventListener('keydown', handleSlashShortcut);
        return () => document.removeEventListener('keydown', handleSlashShortcut);
    }, []);

    useEffect(() => {
        setSearchInput(query.q || '');
    }, [query.q]);

    useEffect(() => {
        const trimmed = searchInput.trim();
        if (trimmed === (query.q || '').trim()) return;
        const timer = setTimeout(() => {
            onQueryChange({ q: trimmed, page: 1 });
        }, 300);
        return () => clearTimeout(timer);
    }, [searchInput]);

    useEffect(() => {
        if (!openMenuId) return;
        const handleOutside = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
                setOpenMenuId(null);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, [openMenuId]);

    useEffect(() => {
        if (!isMoreFiltersOpen) return;
        const handleOutside = (e: MouseEvent) => {
            if (moreFiltersRef.current && !moreFiltersRef.current.contains(e.target as Node)) {
                setIsMoreFiltersOpen(false);
            }
        };
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsMoreFiltersOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [isMoreFiltersOpen]);

    useEffect(() => {
        if (!query.from && !query.to && periodPreset !== 'all' && periodPreset !== 'custom') {
            setPeriodPreset('all');
        }
    }, [query.from, query.to, periodPreset]);

    const handleTriggerReorder = async (inv: B2BInvoiceListRow) => {
        if (!canOrder || isUnpricedNoAgreement) return;
        setOpenMenuId(null);
        if (hasActiveCartItems) {
            setPendingReorderInv(inv);
            return;
        }
        setIsReordering(true);
        try {
            await onReorder(inv);
        } finally {
            setIsReordering(false);
        }
    };

    const handleConfirmReorder = async () => {
        if (!pendingReorderInv) return;
        const target = pendingReorderInv;
        setPendingReorderInv(null);
        setIsReordering(true);
        try {
            await onReorder(target);
        } finally {
            setIsReordering(false);
        }
    };

    const handleExportExcel = async () => {
        if (isExportingExcel || summary.totalCount === 0) return;
        setIsExportingExcel(true);
        try {
            const exportRows = onExportAllInvoices ? await onExportAllInvoices() : invoices;
            if (!exportRows || exportRows.length === 0) return;
            const rows = exportRows.map((inv) => {
                const docBadge = getDocumentKindBadge(inv.document_kind, locale);
                return {
                    'Fecha Entrega': inv.effective_date,
                    Tipo: docBadge.label,
                    'Factura / Ref': inv.invoice_number || inv.friendly_id,
                    Pedido: inv.friendly_id,
                    '#OC': inv.purchase_order_number || '',
                    Sede: inv.branch_name || '',
                    'PQRS Abiertas': inv.pqr_open_count,
                    Subtotal: Math.round(inv.subtotal),
                    IVA: Math.round(inv.tax),
                    'Notas Crédito': Math.round(inv.credit_note_total),
                    'Valor Neto': Math.round(inv.net_total),
                };
            });
            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Documentos_B2B');
            const fromTag = query.from || 'historico';
            const toTag = query.to || getBogotaDateString();
            XLSX.writeFile(wb, `Centro_Documental_B2B_${fromTag}_${toTag}.xlsx`);
        } finally {
            setIsExportingExcel(false);
        }
    };

    const handlePeriodPresetChange = (next: PeriodPreset) => {
        setPeriodPreset(next);
        if (next === 'all') {
            onQueryChange({ from: '', to: '', page: 1 });
            return;
        }
        if (next === 'custom') {
            return;
        }

        const todayStr = getBogotaDateString();
        if (next === 'last_30_days') {
            onQueryChange({
                from: addBogotaDays(todayStr, -29),
                to: todayStr,
                page: 1,
            });
            return;
        }

        const [yearStr, monthStr] = todayStr.split('-');
        const yearNum = parseInt(yearStr, 10);
        const monthNum = parseInt(monthStr, 10);

        if (next === 'this_month') {
            onQueryChange({
                from: `${yearStr}-${monthStr}-01`,
                to: todayStr,
                page: 1,
            });
            return;
        }

        const prevYear = monthNum === 1 ? yearNum - 1 : yearNum;
        const prevMonth = monthNum === 1 ? 12 : monthNum - 1;
        const prevMonthPadded = String(prevMonth).padStart(2, '0');
        const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
        onQueryChange({
            from: `${prevYear}-${prevMonthPadded}-01`,
            to: `${prevYear}-${prevMonthPadded}-${String(lastDay).padStart(2, '0')}`,
            page: 1,
        });
    };

    const availableSecondaryFilters = SECONDARY_DOC_FILTERS.filter(
        (f) => (facets.totals[f.facetKey] ?? 0) > 0 || query.docType === f.key
    );
    const activeSecondaryFilter =
        SECONDARY_DOC_FILTERS.find((f) => f.key === query.docType) || null;

    const hasOmniboxOrDateFilter = Boolean(query.q.trim() || query.from || query.to);

    const handleCycleSort = (field: B2BInvoicesSortField) => {
        if (query.sortBy !== field) {
            onQueryChange({ sortBy: field, sortDir: 'asc', page: 1 });
        } else if (query.sortDir === 'asc') {
            onQueryChange({ sortBy: field, sortDir: 'desc', page: 1 });
        } else {
            onQueryChange({ sortBy: null, sortDir: null, page: 1 });
        }
    };

    const renderSortIcon = (field: B2BInvoicesSortField) => {
        if (query.sortBy !== field || !query.sortDir) {
            return <ArrowUpDown size={13} color="#64748B" />;
        }
        return query.sortDir === 'asc' ? (
            <ArrowUp size={13} color="#0D7A57" strokeWidth={2.5} />
        ) : (
            <ArrowDown size={13} color="#0D7A57" strokeWidth={2.5} />
        );
    };

    const periodSubtitle =
        query.from || query.to
            ? `${query.from || '...'} – ${query.to || (isEn ? 'Today' : 'Hoy')}`
            : isEn
              ? 'All time'
              : 'Histórico';

    const hasActiveFilters = Boolean(query.q || query.docType !== 'all' || query.from || query.to);
    const startItem = totalCount === 0 ? 0 : (query.page - 1) * query.pageSize + 1;
    const endItem = Math.min(totalCount, query.page * query.pageSize);

    return (
        <div
            ref={setCardEl}
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '1.75rem 2rem',
                boxShadow: 'var(--shadow-lg)',
                border: '1px solid #E2E8F0',
            }}
        >
            {/* Header + Export */}
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    flexWrap: 'wrap',
                    gap: '1rem',
                    marginBottom: '1.25rem',
                }}
            >
                <div>
                    <h2
                        style={{
                            fontFamily: 'var(--font-outfit), sans-serif',
                            fontWeight: 900,
                            fontSize: '1.45rem',
                            margin: 0,
                            color: '#0F172A',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                        }}
                    >
                        <FileText size={24} color="var(--primary)" strokeWidth={2.4} /> {t.b2b.dashboard.invoiceHistory}
                    </h2>
                    <p style={{ color: '#475569', margin: '0.3rem 0 0', fontSize: '0.9rem', fontWeight: 500 }}>
                        {t.b2b.dashboard.invoiceDesc}
                    </p>
                </div>

                <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={summary.totalCount === 0 || isExportingExcel}
                    title={isEn ? 'Export filtered period to Excel (.xlsx)' : 'Exportar período filtrado a Excel (.xlsx)'}
                    aria-label={isEn ? 'Export filtered period to Excel' : 'Exportar período filtrado a Excel'}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '0.5rem 0.75rem',
                        borderRadius: THEME.radius.md,
                        border: '1px solid #CBD5E1',
                        backgroundColor: summary.totalCount === 0 ? '#F8FAFC' : '#FFFFFF',
                        color: summary.totalCount === 0 ? '#64748B' : '#0F172A',
                        fontWeight: 700,
                        fontSize: '0.8rem',
                        cursor: summary.totalCount === 0 ? 'not-allowed' : isExportingExcel ? 'wait' : 'pointer',
                        minHeight: '38px',
                        flexShrink: 0,
                        whiteSpace: 'nowrap',
                    }}
                >
                    {isExportingExcel ? (
                        <Loader2 size={16} strokeWidth={2.2} className="animate-spin" />
                    ) : (
                        <FileSpreadsheet size={16} strokeWidth={2.2} color="#0D7A57" />
                    )}
                    <span>.xlsx</span>
                </button>
            </div>

            {/* 4 KPI Strip (Clickable & Reconciled) */}
            <div
                className="b2b-invoices-kpi-grid"
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gap: '0.75rem',
                    marginBottom: '1.15rem',
                }}
            >
                <button
                    type="button"
                    onClick={() => onQueryChange({ docType: 'all', page: 1 })}
                    style={{
                        textAlign: 'left',
                        backgroundColor: query.docType === 'all' ? '#F0FDF4' : '#F8FAFC',
                        border: `1.5px solid ${query.docType === 'all' ? '#0D7A57' : '#E2E8F0'}`,
                        borderRadius: '12px',
                        padding: '0.85rem 1rem',
                        cursor: 'pointer',
                        transition: 'border-color 0.15s, background-color 0.15s',
                    }}
                >
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Net Billed' : 'Neto Periodo'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#065F46', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        ${formatB2BPrice(summary.netTotalCop)}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {summary.totalCount} {summary.totalCount === 1 ? (isEn ? 'document' : 'documento') : (isEn ? 'documents' : 'documentos')} · {periodSubtitle}
                    </div>
                </button>

                <button
                    type="button"
                    onClick={() =>
                        onQueryChange({
                            docType: query.docType === 'credit_note' ? 'all' : 'credit_note',
                            page: 1,
                        })
                    }
                    style={{
                        textAlign: 'left',
                        backgroundColor: query.docType === 'credit_note' ? '#FEF2F2' : '#F8FAFC',
                        border: `1.5px solid ${query.docType === 'credit_note' ? '#DC2626' : '#E2E8F0'}`,
                        borderRadius: '12px',
                        padding: '0.85rem 1rem',
                        cursor: 'pointer',
                        transition: 'border-color 0.15s, background-color 0.15s',
                    }}
                >
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Credit Notes' : 'Notas Crédito'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: summary.totalCreditNotesCop > 0 ? '#991B1B' : '#0F172A', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.totalCreditNotesCop > 0 ? `-$${formatB2BPrice(summary.totalCreditNotesCop)}` : '$0'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'Adjustments applied' : 'Ajustes aplicados'}
                    </div>
                </button>

                <button
                    type="button"
                    onClick={() =>
                        onQueryChange({
                            docType:
                                query.docType === 'invoice'
                                    ? 'remission'
                                    : query.docType === 'remission'
                                      ? 'all'
                                      : 'invoice',
                            page: 1,
                        })
                    }
                    style={{
                        textAlign: 'left',
                        backgroundColor:
                            query.docType === 'invoice' || query.docType === 'remission' ? '#EFF6FF' : '#F8FAFC',
                        border: `1.5px solid ${
                            query.docType === 'invoice' || query.docType === 'remission' ? '#2563EB' : '#E2E8F0'
                        }`,
                        borderRadius: '12px',
                        padding: '0.85rem 1rem',
                        cursor: 'pointer',
                        transition: 'border-color 0.15s, background-color 0.15s',
                    }}
                >
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Invoiced / Remissions' : 'Facturados / Remisiones'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#0F172A', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.invoicedCount}{' '}
                        <span style={{ fontSize: '0.85rem', color: '#475569', fontWeight: 700 }}>
                            / {summary.pendingInvoiceCount}
                        </span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'FV issued / Pending' : 'Con FV / Por facturar'}
                        {summary.otherDocsCount > 0
                            ? isEn
                                ? ` · +${summary.otherDocsCount} other`
                                : ` · +${summary.otherDocsCount} rep./otros`
                            : ''}
                    </div>
                </button>

                <button
                    type="button"
                    onClick={() =>
                        onQueryChange({
                            docType: query.docType === 'pqr' ? 'all' : 'pqr',
                            page: 1,
                        })
                    }
                    style={{
                        textAlign: 'left',
                        backgroundColor: query.docType === 'pqr' ? '#FFFBEB' : '#F8FAFC',
                        border: `1.5px solid ${query.docType === 'pqr' ? '#D97706' : '#E2E8F0'}`,
                        borderRadius: '12px',
                        padding: '0.85rem 1rem',
                        cursor: 'pointer',
                        transition: 'border-color 0.15s, background-color 0.15s',
                    }}
                >
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Open Claims' : 'Novedades Abiertas'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: summary.openNoveltiesCount > 0 ? '#92400E' : '#065F46', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.openNoveltiesCount}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'Active PQRS' : 'PQRS en trámite'}
                    </div>
                </button>
            </div>

            {/* Sticky Search & Filter Toolbar (Capa 2 Docked, Gap = 0px) */}
            <div
                ref={setToolbarEl}
                className="b2b-invoices-sticky-toolbar"
                style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.55rem',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.7rem 0.75rem',
                    border: '1px solid #E2E8F0',
                }}
            >
                <div style={{ position: 'relative', flex: '1 1 220px', minWidth: '190px' }}>
                    <Search
                        size={15}
                        color="#475569"
                        style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                    />
                    <input
                        ref={searchInputRef}
                        type="text"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder={
                            isEn
                                ? 'Search by invoice, order or PO...'
                                : 'Buscar por factura, pedido u orden de compra...'
                        }
                        style={{
                            width: '100%',
                            padding: '0.48rem 2.2rem 0.48rem 2rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            fontSize: '0.84rem',
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            boxSizing: 'border-box',
                            minHeight: '38px',
                        }}
                    />
                    <kbd
                        title={isEn ? 'Press / to search' : 'Pulsa / para buscar'}
                        style={{
                            position: 'absolute',
                            right: '8px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            padding: '1px 6px',
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            color: '#475569',
                            backgroundColor: '#F1F5F9',
                            border: '1px solid #CBD5E1',
                            borderRadius: '5px',
                            pointerEvents: 'none',
                            fontFamily: 'monospace',
                        }}
                    >
                        /
                    </kbd>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
                    {MAIN_DOC_FILTERS.map((f) => {
                        const active = query.docType === f.key;
                        const totalVal = facets.totals[f.facetKey] ?? 0;
                        const filteredVal = facets.filtered[f.facetKey] ?? 0;
                        const countText = hasOmniboxOrDateFilter
                            ? `(${filteredVal}/${totalVal})`
                            : `(${totalVal})`;
                        return (
                            <button
                                key={f.key}
                                type="button"
                                onClick={() => onQueryChange({ docType: f.key, page: 1 })}
                                style={{
                                    padding: '0.38rem 0.7rem',
                                    borderRadius: '999px',
                                    border: `1px solid ${active ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: active ? '#ECFDF5' : '#FFFFFF',
                                    color: active ? '#065F46' : '#334155',
                                    fontWeight: active ? 800 : 600,
                                    fontSize: '0.75rem',
                                    cursor: 'pointer',
                                    minHeight: '34px',
                                    flexShrink: 0,
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                }}
                            >
                                <span>{isEn ? f.labelEn : f.labelEs}</span>
                                <span style={{ fontSize: '0.7rem', opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}>
                                    {countText}
                                </span>
                            </button>
                        );
                    })}

                    {activeSecondaryFilter && (() => {
                        const totalVal = facets.totals[activeSecondaryFilter.facetKey] ?? 0;
                        const filteredVal = facets.filtered[activeSecondaryFilter.facetKey] ?? 0;
                        const countText = hasOmniboxOrDateFilter
                            ? `(${filteredVal}/${totalVal})`
                            : `(${totalVal})`;
                        return (
                            <span
                                style={{
                                    padding: '0.32rem 0.55rem 0.32rem 0.7rem',
                                    borderRadius: '999px',
                                    border: '1px solid #0D7A57',
                                    backgroundColor: '#ECFDF5',
                                    color: '#065F46',
                                    fontWeight: 800,
                                    fontSize: '0.75rem',
                                    minHeight: '34px',
                                    flexShrink: 0,
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                }}
                            >
                                <span>{isEn ? activeSecondaryFilter.labelEn : activeSecondaryFilter.labelEs}</span>
                                <span style={{ fontSize: '0.7rem', opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}>
                                    {countText}
                                </span>
                                <button
                                    type="button"
                                    aria-label={isEn ? 'Clear secondary filter' : 'Quitar filtro'}
                                    onClick={() => onQueryChange({ docType: 'all', page: 1 })}
                                    style={{
                                        border: 'none',
                                        background: 'transparent',
                                        color: '#065F46',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '2px',
                                        borderRadius: '999px',
                                    }}
                                >
                                    <X size={13} />
                                </button>
                            </span>
                        );
                    })()}

                    {availableSecondaryFilters.length > 0 && (
                        <div ref={moreFiltersRef} style={{ position: 'relative', flexShrink: 0 }}>
                            <button
                                type="button"
                                aria-expanded={isMoreFiltersOpen}
                                onClick={() => setIsMoreFiltersOpen((prev) => !prev)}
                                style={{
                                    padding: '0.38rem 0.7rem',
                                    borderRadius: '999px',
                                    border: `1px solid ${isMoreFiltersOpen || activeSecondaryFilter ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: isMoreFiltersOpen ? '#F1F5F9' : '#FFFFFF',
                                    color: '#334155',
                                    fontWeight: 700,
                                    fontSize: '0.75rem',
                                    cursor: 'pointer',
                                    minHeight: '34px',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                }}
                            >
                                <SlidersHorizontal size={14} />
                                <span>{isEn ? 'More filters' : 'Más filtros'}</span>
                                <ChevronDown size={14} />
                            </button>

                            {isMoreFiltersOpen && (
                                <div
                                    role="menu"
                                    style={{
                                        position: 'absolute',
                                        top: 'calc(100% + 6px)',
                                        left: 0,
                                        minWidth: '230px',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '10px',
                                        boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                                        padding: '0.35rem',
                                        zIndex: 60,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '2px',
                                    }}
                                >
                                    {availableSecondaryFilters.map((f) => {
                                        const active = query.docType === f.key;
                                        const totalVal = facets.totals[f.facetKey] ?? 0;
                                        const filteredVal = facets.filtered[f.facetKey] ?? 0;
                                        const countText = hasOmniboxOrDateFilter
                                            ? `(${filteredVal}/${totalVal})`
                                            : `(${totalVal})`;
                                        return (
                                            <button
                                                key={f.key}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                    setIsMoreFiltersOpen(false);
                                                    onQueryChange({
                                                        docType: active ? 'all' : f.key,
                                                        page: 1,
                                                    });
                                                }}
                                                style={{
                                                    width: '100%',
                                                    textAlign: 'left',
                                                    padding: '0.5rem 0.65rem',
                                                    borderRadius: '7px',
                                                    border: 'none',
                                                    backgroundColor: active ? '#ECFDF5' : 'transparent',
                                                    color: active ? '#065F46' : '#0F172A',
                                                    fontWeight: active ? 800 : 600,
                                                    fontSize: '0.78rem',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '10px',
                                                }}
                                            >
                                                <span>{isEn ? f.labelEn : f.labelEs}</span>
                                                <span style={{ fontSize: '0.72rem', color: active ? '#065F46' : '#475569', fontVariantNumeric: 'tabular-nums' }}>
                                                    {countText}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <div
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '0 0.55rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            minHeight: '36px',
                            flexShrink: 0,
                        }}
                    >
                        <Calendar size={14} color="#475569" />
                        <select
                            aria-label={isEn ? 'Period' : 'Período'}
                            value={periodPreset}
                            onChange={(e) => handlePeriodPresetChange(e.target.value as PeriodPreset)}
                            style={{
                                border: 'none',
                                background: 'transparent',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                color: '#0F172A',
                                outline: 'none',
                                cursor: 'pointer',
                                paddingRight: '4px',
                            }}
                        >
                            <option value="all">{isEn ? 'All history' : 'Todo el historial'}</option>
                            <option value="this_month">{isEn ? 'This month' : 'Este mes'}</option>
                            <option value="last_month">{isEn ? 'Last month' : 'Mes pasado'}</option>
                            <option value="last_30_days">{isEn ? 'Last 30 days' : 'Últimos 30 días'}</option>
                            <option value="custom">{isEn ? 'Custom range...' : 'Rango personalizado...'}</option>
                        </select>
                    </div>
                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={() => {
                                setSearchInput('');
                                setPeriodPreset('all');
                                setIsMoreFiltersOpen(false);
                                onQueryChange({ q: '', docType: 'all', from: '', to: '', page: 1 });
                            }}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '0.4rem 0.65rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: '#334155',
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                minHeight: '36px',
                            }}
                        >
                            <X size={13} /> {isEn ? 'Clear' : 'Limpiar'}
                        </button>
                    )}
                </div>

                {periodPreset === 'custom' && (
                    <div
                        style={{
                            flexBasis: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            gap: '6px',
                            flexWrap: 'wrap',
                            paddingTop: '0.35rem',
                            borderTop: '1px dashed #E2E8F0',
                        }}
                    >
                        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569' }}>
                            {isEn ? 'Range:' : 'Rango:'}
                        </span>
                        <input
                            type="date"
                            aria-label={isEn ? 'From date' : 'Desde'}
                            value={query.from}
                            onChange={(e) => onQueryChange({ from: e.target.value, page: 1 })}
                            style={{
                                padding: '0.35rem 0.55rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                fontSize: '0.78rem',
                                color: '#0F172A',
                                backgroundColor: '#FFFFFF',
                                minHeight: '34px',
                            }}
                        />
                        <span style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 700 }}>–</span>
                        <input
                            type="date"
                            aria-label={isEn ? 'To date' : 'Hasta'}
                            value={query.to}
                            onChange={(e) => onQueryChange({ to: e.target.value, page: 1 })}
                            style={{
                                padding: '0.35rem 0.55rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                fontSize: '0.78rem',
                                color: '#0F172A',
                                backgroundColor: '#FFFFFF',
                                minHeight: '34px',
                            }}
                        />
                        <button
                            type="button"
                            aria-label={isEn ? 'Close custom range' : 'Cerrar rango personalizado'}
                            onClick={() => handlePeriodPresetChange('all')}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: '30px',
                                height: '30px',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: '#475569',
                                cursor: 'pointer',
                            }}
                        >
                            <X size={13} />
                        </button>
                    </div>
                )}
            </div>

            {/* Inline 2-step Reorder Confirmation (Zero-Alert Dogma) */}
            {pendingReorderInv && (
                <div
                    style={{
                        backgroundColor: '#FFFBEB',
                        border: '1.5px solid #F59E0B',
                        borderRadius: '12px',
                        padding: '0.85rem 1.1rem',
                        marginBottom: '1rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        flexWrap: 'wrap',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#78350F', fontSize: '0.84rem', fontWeight: 700 }}>
                        <AlertTriangle size={18} color="#B45309" style={{ flexShrink: 0 }} />
                        <span>
                            {isEn
                                ? `Replace your current cart with items from ${pendingReorderInv.invoice_number || pendingReorderInv.friendly_id}?`
                                : `¿Reemplazar los productos actuales de tu canasta con el pedido ${pendingReorderInv.invoice_number || pendingReorderInv.friendly_id}?`}
                        </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                            type="button"
                            onClick={() => setPendingReorderInv(null)}
                            style={{
                                padding: '0.45rem 0.9rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: '#334155',
                                fontWeight: 700,
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                            }}
                        >
                            {isEn ? 'Cancel' : 'Cancelar'}
                        </button>
                        <button
                            type="button"
                            disabled={isReordering}
                            onClick={handleConfirmReorder}
                            style={{
                                padding: '0.45rem 0.9rem',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: '#0D7A57',
                                color: '#FFFFFF',
                                fontWeight: 800,
                                fontSize: '0.8rem',
                                cursor: isReordering ? 'wait' : 'pointer',
                            }}
                        >
                            {isEn ? 'Yes, replace' : 'Sí, reemplazar'}
                        </button>
                    </div>
                </div>
            )}

            {isLoadingInvoices ? (
                <div style={{ padding: '3rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.25rem' }}></div>
                    <p style={{ color: '#475569', fontWeight: 600 }}>{t.b2b.dashboard.loadingInvoices}</p>
                </div>
            ) : invoices.length > 0 ? (
                <>
                    {/* Desktop Editorial Table (>= 768px) */}
                    <div className="b2b-invoices-desktop-table b2b-invoices-table-wrap">
                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                            <thead>
                                <tr
                                    style={{
                                        textAlign: 'left',
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.05em',
                                    }}
                                >
                                    <th className="b2b-invoices-sticky-th" style={{ padding: '0.7rem 0.85rem' }}>
                                        <button
                                            type="button"
                                            onClick={() => handleCycleSort('document')}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                background: 'transparent',
                                                border: 'none',
                                                padding: 0,
                                                color: '#0F172A',
                                                fontWeight: 800,
                                                fontSize: '0.72rem',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <span>{isEn ? 'Document' : 'Documento'}</span>
                                            {renderSortIcon('document')}
                                        </button>
                                    </th>
                                    {isMultiBranchScope && (
                                        <th className="b2b-invoices-sticky-th" style={{ padding: '0.7rem 0.85rem' }}>
                                            <button
                                                type="button"
                                                onClick={() => handleCycleSort('branch')}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    background: 'transparent',
                                                    border: 'none',
                                                    padding: 0,
                                                    color: '#0F172A',
                                                    fontWeight: 800,
                                                    fontSize: '0.72rem',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '0.05em',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <span>{isEn ? 'Branch' : 'Sede'}</span>
                                                {renderSortIcon('branch')}
                                            </button>
                                        </th>
                                    )}
                                    <th className="b2b-invoices-sticky-th" style={{ padding: '0.7rem 0.85rem' }}>
                                        <button
                                            type="button"
                                            onClick={() => handleCycleSort('date')}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                background: 'transparent',
                                                border: 'none',
                                                padding: 0,
                                                color: '#0F172A',
                                                fontWeight: 800,
                                                fontSize: '0.72rem',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <span>{isEn ? 'Delivery Date' : 'Fecha Entrega'}</span>
                                            {renderSortIcon('date')}
                                        </button>
                                    </th>
                                    <th className="b2b-invoices-sticky-th" style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>
                                        <button
                                            type="button"
                                            onClick={() => handleCycleSort('amount')}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                background: 'transparent',
                                                border: 'none',
                                                padding: 0,
                                                color: '#0F172A',
                                                fontWeight: 800,
                                                fontSize: '0.72rem',
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.05em',
                                                cursor: 'pointer',
                                                marginLeft: 'auto',
                                            }}
                                        >
                                            <span>{isEn ? 'Net Amount' : 'Valor Neto'}</span>
                                            {renderSortIcon('amount')}
                                        </button>
                                    </th>
                                    <th className="b2b-invoices-sticky-th" style={{ padding: '0.7rem 0.85rem', textAlign: 'right', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem' }}>
                                        {t.b2b.dashboard.actions}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {invoices.map((inv, idx) => {
                                    const docBadge = getDocumentKindBadge(inv.document_kind, locale);
                                    const canNovelty =
                                        canOrder &&
                                        (inv.can_report_novelty ??
                                            isB2BOrderEligibleForNovelty({
                                                status: inv.status,
                                                effectiveDate: inv.effective_date,
                                                hasInvoice: Boolean(inv.invoice_number),
                                            }));
                                    const canReorderRow = canOrder && !isUnpricedNoAgreement;
                                    const itemsLabel =
                                        inv.items_count === 1
                                            ? isEn
                                                ? '1 item'
                                                : '1 ítem'
                                            : isEn
                                              ? `${inv.items_count} items`
                                              : `${inv.items_count} ítems`;
                                    const openMenuUp = idx >= invoices.length - 2 && invoices.length > 2;
                                    const editMeta = inv.self_service_edit;
                                    const isEditableRow = editMeta?.uiVisibility === 'editable';
                                    const isLockedRecentRow = editMeta?.uiVisibility === 'locked_recent';

                                    return (
                                        <tr
                                            key={inv.id}
                                            onClick={() => onViewInvoice(inv)}
                                            onMouseEnter={() => onPrefetchInvoice?.(inv.id)}
                                            style={{
                                                backgroundColor: '#FFFFFF',
                                                transition: 'background-color 0.15s',
                                                cursor: 'pointer',
                                            }}
                                            onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#F8FAFC')}
                                            onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#FFFFFF')}
                                        >
                                            <td
                                                style={{
                                                    padding: '0.85rem',
                                                    borderBottom: '1px solid #E2E8F0',
                                                    borderLeft: isEditableRow ? '3px solid #0D7A57' : undefined,
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                    <span
                                                        style={{
                                                            padding: '2px 7px',
                                                            borderRadius: '6px',
                                                            fontSize: '0.7rem',
                                                            fontWeight: 800,
                                                            backgroundColor: docBadge.bg,
                                                            color: docBadge.color,
                                                            border: `1px solid ${docBadge.border}`,
                                                        }}
                                                    >
                                                        {docBadge.label}
                                                    </span>
                                                    <span style={{ fontWeight: 900, color: '#0F172A', fontFamily: 'monospace', fontSize: '0.88rem' }}>
                                                        {inv.invoice_number || inv.friendly_id}
                                                    </span>
                                                    {inv.pqr_count > 0 && (
                                                        <span
                                                            style={{
                                                                padding: '2px 6px',
                                                                borderRadius: '6px',
                                                                fontSize: '0.68rem',
                                                                fontWeight: 800,
                                                                backgroundColor: inv.pqr_open_count > 0 ? '#FEF3C7' : '#F1F5F9',
                                                                color: inv.pqr_open_count > 0 ? '#92400E' : '#334155',
                                                                border: `1px solid ${inv.pqr_open_count > 0 ? '#FCD34D' : '#CBD5E1'}`,
                                                            }}
                                                        >
                                                            PQRS ({inv.pqr_count})
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '3px', fontWeight: 600 }}>
                                                    {inv.invoice_number ? `Pedido ${inv.friendly_id} · ${itemsLabel}` : itemsLabel}
                                                    {inv.purchase_order_number ? ` · OC ${inv.purchase_order_number}` : ''}
                                                    {inv.derived_payment_status === 'paid' && ' · Pagada'}
                                                    {inv.derived_payment_status === 'partial' && ' · Abono parcial'}
                                                    {inv.due_date && inv.derived_payment_status !== 'paid' && ` · Vence ${inv.due_date}`}
                                                </div>
                                                {isEditableRow && editMeta?.deadlineLabel && (
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', fontWeight: 800, color: '#065F46', marginTop: '3px' }}>
                                                        <Clock size={12} /> Abierto a cambios · {editMeta.deadlineLabel}
                                                    </div>
                                                )}
                                            </td>

                                            {isMultiBranchScope && (
                                                <td style={{ padding: '0.85rem', borderBottom: '1px solid #E2E8F0', color: '#334155', fontWeight: 700, fontSize: '0.82rem' }}>
                                                    {inv.branch_name || '—'}
                                                </td>
                                            )}

                                            <td style={{ padding: '0.85rem', borderBottom: '1px solid #E2E8F0', color: '#334155', fontWeight: 600, fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
                                                {formatBogotaDate(inv.effective_date, {
                                                    day: '2-digit',
                                                    month: 'short',
                                                    year: 'numeric',
                                                })}
                                            </td>

                                            <td style={{ padding: '0.85rem', borderBottom: '1px solid #E2E8F0', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                                {inv.is_unpriced_off_agreement ? (
                                                    <span style={{ fontWeight: 800, color: '#92400E', fontSize: '0.84rem' }}>
                                                        $0 ({isEn ? 'Pending price' : 'Pend. precio'})
                                                    </span>
                                                ) : (
                                                    <>
                                                        <div style={{ fontWeight: 900, color: '#065F46', fontSize: '0.94rem' }}>
                                                            ${formatB2BPrice(inv.net_total)}
                                                        </div>
                                                        {inv.credit_note_total > 0 && (
                                                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#991B1B' }}>
                                                                NC -${formatB2BPrice(inv.credit_note_total)}
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </td>

                                            <td
                                                style={{ padding: '0.85rem', borderBottom: '1px solid #E2E8F0', textAlign: 'right', whiteSpace: 'nowrap', position: 'relative' }}
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                    {isEditableRow && onEditOrder && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onEditOrder(inv)}
                                                            style={{
                                                                padding: '0.42rem 0.78rem',
                                                                borderRadius: THEME.radius.md,
                                                                border: '1px solid #A7F3D0',
                                                                backgroundColor: '#ECFDF5',
                                                                color: '#065F46',
                                                                fontWeight: 800,
                                                                cursor: 'pointer',
                                                                fontSize: '0.78rem',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '5px',
                                                            }}
                                                        >
                                                            <Edit3 size={14} strokeWidth={2.2} /> {isEn ? 'Edit' : 'Modificar'}
                                                        </button>
                                                    )}

                                                    <button
                                                        type="button"
                                                        onClick={() => onViewInvoice(inv)}
                                                        style={{
                                                            padding: '0.42rem 0.8rem',
                                                            borderRadius: THEME.radius.md,
                                                            border: '1px solid #93C5FD',
                                                            backgroundColor: '#EFF6FF',
                                                            color: '#1E40AF',
                                                            fontWeight: 800,
                                                            cursor: 'pointer',
                                                            fontSize: '0.78rem',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '5px',
                                                        }}
                                                    >
                                                        <Eye size={14} strokeWidth={2.2} /> {isEn ? 'View' : 'Ver'}
                                                    </button>

                                                    <div style={{ position: 'relative' }} ref={openMenuId === inv.id ? menuRef : undefined}>
                                                        <button
                                                            type="button"
                                                            aria-label={isEn ? 'More actions' : 'Más acciones'}
                                                            onClick={() => setOpenMenuId((prev) => (prev === inv.id ? null : inv.id))}
                                                            style={{
                                                                padding: '0.42rem 0.55rem',
                                                                borderRadius: THEME.radius.md,
                                                                border: '1px solid #CBD5E1',
                                                                backgroundColor: '#FFFFFF',
                                                                color: '#334155',
                                                                cursor: 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                            }}
                                                        >
                                                            <MoreHorizontal size={16} />
                                                        </button>

                                                        {openMenuId === inv.id && (
                                                            <div
                                                                style={{
                                                                    position: 'absolute',
                                                                    right: 0,
                                                                    ...(openMenuUp
                                                                        ? { bottom: 'calc(100% + 4px)', top: 'auto' }
                                                                        : { top: 'calc(100% + 4px)' }),
                                                                    minWidth: '195px',
                                                                    backgroundColor: '#FFFFFF',
                                                                    border: '1px solid #CBD5E1',
                                                                    borderRadius: '10px',
                                                                    boxShadow: '0 12px 24px rgba(15, 23, 42, 0.14)',
                                                                    zIndex: 60,
                                                                    padding: '4px',
                                                                    textAlign: 'left',
                                                                }}
                                                            >
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setOpenMenuId(null);
                                                                        onViewInvoice(inv);
                                                                    }}
                                                                    style={{
                                                                        width: '100%',
                                                                        padding: '0.55rem 0.7rem',
                                                                        border: 'none',
                                                                        background: 'transparent',
                                                                        color: '#0F172A',
                                                                        fontWeight: 700,
                                                                        fontSize: '0.8rem',
                                                                        borderRadius: '6px',
                                                                        cursor: 'pointer',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        gap: '8px',
                                                                    }}
                                                                >
                                                                    <Printer size={14} /> {isEn ? 'View / Print PDF' : 'Ver / Imprimir PDF'}
                                                                </button>

                                                                {canNovelty && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setOpenMenuId(null);
                                                                            onReportNovelty(inv);
                                                                        }}
                                                                        style={{
                                                                            width: '100%',
                                                                            padding: '0.55rem 0.7rem',
                                                                            border: 'none',
                                                                            background: 'transparent',
                                                                            color: '#92400E',
                                                                            fontWeight: 700,
                                                                            fontSize: '0.8rem',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '8px',
                                                                        }}
                                                                    >
                                                                        <ShieldCheck size={14} /> {isEn ? 'Report Claim' : 'Garantía / Novedad'}
                                                                    </button>
                                                                )}

                                                                {canReorderRow && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleTriggerReorder(inv)}
                                                                        style={{
                                                                            width: '100%',
                                                                            padding: '0.55rem 0.7rem',
                                                                            border: 'none',
                                                                            background: 'transparent',
                                                                            color: '#065F46',
                                                                            fontWeight: 700,
                                                                            fontSize: '0.8rem',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '8px',
                                                                        }}
                                                                    >
                                                                        <RotateCcw size={14} /> {t.b2b.dashboard.reorder}
                                                                    </button>
                                                                )}

                                                                {isEditableRow && onCancelOrder && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setOpenMenuId(null);
                                                                            onCancelOrder(inv);
                                                                        }}
                                                                        style={{
                                                                            width: '100%',
                                                                            padding: '0.55rem 0.7rem',
                                                                            border: 'none',
                                                                            background: 'transparent',
                                                                            color: '#991B1B',
                                                                            fontWeight: 700,
                                                                            fontSize: '0.8rem',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '8px',
                                                                        }}
                                                                    >
                                                                        <PackageX size={14} /> {isEn ? 'Cancel order' : 'Cancelar pedido'}
                                                                    </button>
                                                                )}

                                                                {isLockedRecentRow && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setOpenMenuId(null);
                                                                            setLockedModalInv(inv);
                                                                        }}
                                                                        style={{
                                                                            width: '100%',
                                                                            padding: '0.55rem 0.7rem',
                                                                            border: 'none',
                                                                            background: 'transparent',
                                                                            color: '#475569',
                                                                            fontWeight: 700,
                                                                            fontSize: '0.8rem',
                                                                            borderRadius: '6px',
                                                                            cursor: 'pointer',
                                                                            display: 'flex',
                                                                            alignItems: 'center',
                                                                            gap: '8px',
                                                                        }}
                                                                    >
                                                                        <Lock size={14} /> {isEn ? 'Changes closed' : 'Cambios cerrados'}
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Financial Cards (< 768px) */}
                    <div className="b2b-invoices-mobile-cards">
                        {invoices.map((inv) => {
                            const docBadge = getDocumentKindBadge(inv.document_kind, locale);
                            const canNovelty =
                                canOrder &&
                                (inv.can_report_novelty ??
                                    isB2BOrderEligibleForNovelty({
                                        status: inv.status,
                                        effectiveDate: inv.effective_date,
                                        hasInvoice: Boolean(inv.invoice_number),
                                    }));
                            const canReorderRow = canOrder && !isUnpricedNoAgreement;
                            const itemsLabel =
                                inv.items_count === 1
                                    ? isEn
                                        ? '1 item'
                                        : '1 ítem'
                                    : isEn
                                      ? `${inv.items_count} items`
                                      : `${inv.items_count} ítems`;

                            const editMeta = inv.self_service_edit;
                            const isEditableRow = editMeta?.uiVisibility === 'editable';
                            const isLockedRecentRow = editMeta?.uiVisibility === 'locked_recent';

                            return (
                                <div
                                    key={inv.id}
                                    onClick={() => onViewInvoice(inv)}
                                    style={{
                                        backgroundColor: '#F8FAFC',
                                        border: '1px solid #E2E8F0',
                                        borderLeft: isEditableRow ? '4px solid #0D7A57' : '1px solid #E2E8F0',
                                        borderRadius: '14px',
                                        padding: '1rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '0.65rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                <span
                                                    style={{
                                                        padding: '2px 7px',
                                                        borderRadius: '6px',
                                                        fontSize: '0.7rem',
                                                        fontWeight: 800,
                                                        backgroundColor: docBadge.bg,
                                                        color: docBadge.color,
                                                        border: `1px solid ${docBadge.border}`,
                                                    }}
                                                >
                                                    {docBadge.label}
                                                </span>
                                                <span style={{ fontWeight: 900, color: '#0F172A', fontFamily: 'monospace', fontSize: '0.9rem' }}>
                                                    {inv.invoice_number || inv.friendly_id}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '3px', fontWeight: 600 }}>
                                                {formatBogotaDate(inv.effective_date, { day: '2-digit', month: 'short', year: 'numeric' })}
                                                {` · ${itemsLabel}`}
                                                {isMultiBranchScope && inv.branch_name ? ` · ${inv.branch_name}` : ''}
                                            </div>
                                        </div>
                                        <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                            <div style={{ fontWeight: 900, color: '#065F46', fontSize: '1rem' }}>
                                                ${formatB2BPrice(inv.net_total)}
                                            </div>
                                            {inv.credit_note_total > 0 && (
                                                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#991B1B' }}>
                                                    NC -${formatB2BPrice(inv.credit_note_total)}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {(inv.pqr_count > 0 || inv.purchase_order_number) && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            {inv.pqr_count > 0 && (
                                                <span
                                                    style={{
                                                        padding: '2px 6px',
                                                        borderRadius: '6px',
                                                        fontSize: '0.68rem',
                                                        fontWeight: 800,
                                                        backgroundColor: inv.pqr_open_count > 0 ? '#FEF3C7' : '#F1F5F9',
                                                        color: inv.pqr_open_count > 0 ? '#92400E' : '#334155',
                                                        border: `1px solid ${inv.pqr_open_count > 0 ? '#FCD34D' : '#CBD5E1'}`,
                                                    }}
                                                >
                                                    PQRS ({inv.pqr_count})
                                                </span>
                                            )}
                                            {inv.purchase_order_number && (
                                                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 700 }}>
                                                    OC {inv.purchase_order_number}
                                                </span>
                                            )}
                                        </div>
                                    )}

                                    <div
                                        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' }}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => onViewInvoice(inv)}
                                            style={{
                                                flex: 1,
                                                minHeight: '44px',
                                                borderRadius: '10px',
                                                border: '1px solid #93C5FD',
                                                backgroundColor: '#EFF6FF',
                                                color: '#1E40AF',
                                                fontWeight: 800,
                                                fontSize: '0.82rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '6px',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <Eye size={15} /> {isEn ? 'View' : 'Ver'}
                                        </button>

                                        {canNovelty && (
                                            <button
                                                type="button"
                                                onClick={() => onReportNovelty(inv)}
                                                style={{
                                                    flex: 1,
                                                    minHeight: '44px',
                                                    borderRadius: '10px',
                                                    border: '1px solid #FCD34D',
                                                    backgroundColor: '#FFFBEB',
                                                    color: '#92400E',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <ShieldCheck size={15} /> {isEn ? 'Claim' : 'Novedad'}
                                            </button>
                                        )}

                                        {canReorderRow && (
                                            <button
                                                type="button"
                                                onClick={() => handleTriggerReorder(inv)}
                                                style={{
                                                    flex: 1,
                                                    minHeight: '44px',
                                                    borderRadius: '10px',
                                                    border: '1px solid #A7F3D0',
                                                    backgroundColor: '#ECFDF5',
                                                    color: '#065F46',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <RotateCcw size={15} /> {t.b2b.dashboard.reorder}
                                            </button>
                                        )}

                                        {isEditableRow && onEditOrder && (
                                            <button
                                                type="button"
                                                onClick={() => onEditOrder(inv)}
                                                style={{
                                                    flex: 1,
                                                    minHeight: '44px',
                                                    borderRadius: '10px',
                                                    border: '1px solid #0D7A57',
                                                    backgroundColor: '#0D7A57',
                                                    color: '#FFFFFF',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <Edit3 size={15} /> {isEn ? 'Edit' : 'Modificar'}
                                            </button>
                                        )}

                                        {isEditableRow && onCancelOrder && (
                                            <button
                                                type="button"
                                                onClick={() => onCancelOrder(inv)}
                                                style={{
                                                    flex: 1,
                                                    minHeight: '44px',
                                                    borderRadius: '10px',
                                                    border: '1px solid #FCA5A5',
                                                    backgroundColor: '#FEF2F2',
                                                    color: '#991B1B',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <PackageX size={15} /> {isEn ? 'Cancel' : 'Cancelar'}
                                            </button>
                                        )}

                                        {isLockedRecentRow && (
                                            <button
                                                type="button"
                                                onClick={() => setLockedModalInv(inv)}
                                                style={{
                                                    flex: 1,
                                                    minHeight: '44px',
                                                    borderRadius: '10px',
                                                    border: '1px solid #CBD5E1',
                                                    backgroundColor: '#FFFFFF',
                                                    color: '#475569',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <Lock size={15} /> {isEn ? 'Changes closed' : 'Cambios cerrados'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Pagination Footer */}
                    <div
                        style={{
                            marginTop: '1rem',
                            paddingTop: '0.85rem',
                            borderTop: '1px solid #E2E8F0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                        }}
                    >
                        <div style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 600 }}>
                            {isEn
                                ? `Showing ${startItem}–${endItem} of ${totalCount}`
                                : `Mostrando ${startItem}–${endItem} de ${totalCount}`}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <button
                                type="button"
                                disabled={query.page <= 1}
                                onClick={() => onQueryChange({ page: Math.max(1, query.page - 1) })}
                                style={{
                                    padding: '0.45rem 0.85rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: query.page <= 1 ? '#F8FAFC' : '#FFFFFF',
                                    color: query.page <= 1 ? '#64748B' : '#0F172A',
                                    fontWeight: 700,
                                    fontSize: '0.8rem',
                                    cursor: query.page <= 1 ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    minHeight: '38px',
                                }}
                            >
                                <ChevronLeft size={15} /> {isEn ? 'Previous' : 'Anterior'}
                            </button>
                            <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A' }}>
                                {query.page}
                            </span>
                            <button
                                type="button"
                                disabled={!hasMore}
                                onClick={() => onQueryChange({ page: query.page + 1 })}
                                style={{
                                    padding: '0.45rem 0.85rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: !hasMore ? '#F8FAFC' : '#FFFFFF',
                                    color: !hasMore ? '#64748B' : '#0F172A',
                                    fontWeight: 700,
                                    fontSize: '0.8rem',
                                    cursor: !hasMore ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    minHeight: '38px',
                                }}
                            >
                                {isEn ? 'Next' : 'Siguiente'} <ChevronRight size={15} />
                            </button>
                        </div>
                    </div>
                </>
            ) : (
                <div style={{ padding: '4rem 2rem', textAlign: 'center', backgroundColor: '#F9FAFB', borderRadius: 'var(--radius-lg)' }}>
                    <div
                        style={{
                            backgroundColor: '#F1F5F9',
                            width: '64px',
                            height: '64px',
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1.25rem',
                        }}
                    >
                        <ShoppingCart size={30} color="#475569" />
                    </div>
                    <h3 style={{ margin: 0, color: '#0F172A', fontSize: '1.1rem', fontWeight: 800 }}>
                        {hasActiveFilters
                            ? isEn
                                ? 'No documents match your filters'
                                : 'No hay documentos con esos filtros'
                            : t.b2b.dashboard.noInvoices}
                    </h3>
                    <p style={{ color: '#475569', margin: '0.5rem 0 1.5rem', fontWeight: 500 }}>
                        {hasActiveFilters
                            ? isEn
                                ? 'Try clearing the search or adjusting the date range.'
                                : 'Prueba limpiando la búsqueda o ampliando el rango de fechas.'
                            : t.b2b.dashboard.noInvoicesDesc}
                    </p>
                    {hasActiveFilters ? (
                        <button
                            type="button"
                            onClick={() => {
                                setSearchInput('');
                                setPeriodPreset('all');
                                setIsMoreFiltersOpen(false);
                                onQueryChange({ q: '', docType: 'all', from: '', to: '', page: 1 });
                            }}
                            className="btn btn-primary"
                        >
                            {isEn ? 'Clear filters' : 'Limpiar filtros'}
                        </button>
                    ) : (
                        <button onClick={() => setActiveTab('order')} className="btn btn-primary">
                            {t.b2b.dashboard.makeOrder}
                        </button>
                    )}
                </div>
            )}

            {lockedModalInv && (
                <div
                    role="dialog"
                    aria-modal="true"
                    onClick={() => setLockedModalInv(null)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.6)',
                        backdropFilter: 'blur(4px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 2250,
                        padding: '1rem',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '18px',
                            maxWidth: '460px',
                            width: '100%',
                            padding: '1.4rem',
                            border: '1px solid #E2E8F0',
                            boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
                            position: 'relative',
                        }}
                    >
                        <button
                            type="button"
                            aria-label="Cerrar"
                            onClick={() => setLockedModalInv(null)}
                            style={{
                                position: 'absolute',
                                top: '0.9rem',
                                right: '0.9rem',
                                width: '30px',
                                height: '30px',
                                borderRadius: '50%',
                                border: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                color: '#475569',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                            }}
                        >
                            <X size={15} />
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '0.75rem' }}>
                            <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#FEF3C7', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Lock size={18} />
                            </div>
                            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#0F172A' }}>
                                {lockedModalInv.self_service_edit?.lockReasonCode === 'SPLIT_ORDER_SUPPORT_ONLY'
                                    ? `Pedido #${lockedModalInv.friendly_id} con ajuste asistido`
                                    : `El pedido #${lockedModalInv.friendly_id} ya entró a preparación`}
                            </h3>
                        </div>
                        <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: '#475569', lineHeight: 1.5 }}>
                            {lockedModalInv.self_service_edit?.lockReasonCode === 'SPLIT_ORDER_SUPPORT_ONLY'
                                ? 'Este pedido incluye ítems fuera de convenio y requiere ajuste por Soporte B2B.'
                                : lockedModalInv.self_service_edit?.lockReasonMessage ||
                                  'Este pedido ya inició alistamiento u operación y no puede modificarse en línea. Si necesitas un cambio urgente, nuestro equipo te ayuda.'}
                        </p>
                        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                            <a
                                href={`https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=${encodeURIComponent(
                                    `Hola equipo FruFresco, necesito apoyo para ajustar el pedido #${lockedModalInv.friendly_id} (${lockedModalInv.effective_date}).`
                                )}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                    flex: 1,
                                    minHeight: '44px',
                                    padding: '0.6rem 1rem',
                                    borderRadius: '10px',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    fontWeight: 800,
                                    fontSize: '0.84rem',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                }}
                            >
                                <MessageCircle size={15} /> Escribir a Soporte B2B
                            </a>
                            <button
                                type="button"
                                onClick={() => setLockedModalInv(null)}
                                style={{
                                    minHeight: '44px',
                                    padding: '0.6rem 1rem',
                                    borderRadius: '10px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#F8FAFC',
                                    color: '#334155',
                                    fontWeight: 700,
                                    fontSize: '0.84rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Entendido
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
