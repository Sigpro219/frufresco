'use client';

import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
    FileText,
    ShieldCheck,
    Eye,
    RotateCcw,
    ShoppingCart,
    Search,
    Download,
    MoreHorizontal,
    Printer,
    ChevronLeft,
    ChevronRight,
    AlertTriangle,
    CheckCircle2,
    Clock,
    X,
} from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import { formatBogotaDate } from '@/lib/dateUtils';
import {
    getDocumentKindBadge,
    resolveB2BHumanStatus,
    type B2BInvoiceListRow,
    type B2BInvoicesQueryParams,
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
    isMultiBranchScope: boolean;
    onPrefetchInvoice?: (orderId: string) => void;
    onViewInvoice: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onReportNovelty: (inv: B2BInvoiceListRow) => void | Promise<void>;
    onReorder: (inv: B2BInvoiceListRow) => void | Promise<void>;
    setActiveTab: (tab: B2BTab) => void;
}

const DOC_FILTERS: Array<{
    key: B2BInvoicesQueryParams['docType'];
    labelEs: string;
    labelEn: string;
}> = [
    { key: 'all', labelEs: 'Todos', labelEn: 'All' },
    { key: 'invoice', labelEs: 'Facturas', labelEn: 'Invoices' },
    { key: 'remission', labelEs: 'Remisiones', labelEn: 'Remissions' },
    { key: 'remission_zero', labelEs: 'Remisión $0', labelEn: 'Remission $0' },
    { key: 'credit_note', labelEs: 'Con NC', labelEn: 'With CN' },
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
    isMultiBranchScope,
    onPrefetchInvoice,
    onViewInvoice,
    onReportNovelty,
    onReorder,
    setActiveTab,
}: B2BInvoicesTabProps) {
    const isEn = locale === 'en';
    const [searchInput, setSearchInput] = useState(query.q || '');
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [pendingReorderInv, setPendingReorderInv] = useState<B2BInvoiceListRow | null>(null);
    const [isReordering, setIsReordering] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);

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

    const handleExportExcel = () => {
        if (!invoices || invoices.length === 0) return;
        const rows = invoices.map((inv) => {
            const docBadge = getDocumentKindBadge(inv.document_kind, locale);
            const humanStatus = resolveB2BHumanStatus(inv.status);
            return {
                'Fecha Entrega': inv.effective_date,
                Tipo: docBadge.label,
                'Factura / Ref': inv.invoice_number || inv.friendly_id,
                Pedido: inv.friendly_id,
                '#OC': inv.purchase_order_number || '',
                Sede: inv.branch_name || '',
                Estado: isEn ? humanStatus.labelEn : humanStatus.labelEs,
                Subtotal: Math.round(inv.subtotal),
                IVA: Math.round(inv.tax),
                'Notas Crédito': Math.round(inv.credit_note_total),
                'Valor Neto': Math.round(inv.net_total),
            };
        });
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Documentos_B2B');
        XLSX.writeFile(wb, `Centro_Documental_B2B_P${query.page}.xlsx`);
    };

    const hasActiveFilters = Boolean(query.q || query.docType !== 'all' || query.from || query.to);
    const startItem = totalCount === 0 ? 0 : (query.page - 1) * query.pageSize + 1;
    const endItem = Math.min(totalCount, query.page * query.pageSize);

    return (
        <div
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
                    disabled={invoices.length === 0}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '0.55rem 1rem',
                        borderRadius: THEME.radius.md,
                        border: '1px solid #CBD5E1',
                        backgroundColor: invoices.length === 0 ? '#F8FAFC' : '#FFFFFF',
                        color: invoices.length === 0 ? '#64748B' : '#0F172A',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                        cursor: invoices.length === 0 ? 'not-allowed' : 'pointer',
                        minHeight: '40px',
                    }}
                >
                    <Download size={15} /> {isEn ? 'Export Excel' : 'Exportar Excel'}
                </button>
            </div>

            {/* 4 KPI Strip */}
            <div
                className="b2b-invoices-kpi-grid"
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gap: '0.75rem',
                    marginBottom: '1.15rem',
                }}
            >
                <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Net Billed' : 'Neto Periodo'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#065F46', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        ${formatB2BPrice(summary.netTotalCop)}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {summary.totalCount} {isEn ? 'documents' : 'documentos'}
                    </div>
                </div>

                <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Credit Notes' : 'Notas Crédito'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: summary.totalCreditNotesCop > 0 ? '#991B1B' : '#0F172A', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.totalCreditNotesCop > 0 ? `-$${formatB2BPrice(summary.totalCreditNotesCop)}` : '$0'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'Adjustments applied' : 'Ajustes aplicados'}
                    </div>
                </div>

                <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Invoiced vs Remissions' : 'Facturados / Remisiones'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#0F172A', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.invoicedCount} <span style={{ fontSize: '0.85rem', color: '#475569', fontWeight: 700 }}>/ {summary.pendingInvoiceCount}</span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'FV issued / Pending' : 'Con FV / Por facturar'}
                    </div>
                </div>

                <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isEn ? 'Open Claims' : 'Novedades Abiertas'}
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 900, color: summary.openNoveltiesCount > 0 ? '#92400E' : '#065F46', marginTop: '3px', fontVariantNumeric: 'tabular-nums' }}>
                        {summary.openNoveltiesCount}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', fontWeight: 600 }}>
                        {isEn ? 'Active PQRS' : 'PQRS en trámite'}
                    </div>
                </div>
            </div>

            {/* Search & Filter Toolbar */}
            <div
                style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.65rem',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: '1rem',
                    padding: '0.75rem',
                    backgroundColor: '#F8FAFC',
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                }}
            >
                <div style={{ position: 'relative', flex: '1 1 230px', minWidth: '200px' }}>
                    <Search
                        size={15}
                        color="#475569"
                        style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                    />
                    <input
                        type="text"
                        value={searchInput}
                        onChange={(e) => setSearchInput(e.target.value)}
                        placeholder={isEn ? 'Search FV, order, #OC or branch...' : 'Buscar FV, #pedido, #OC o sede...'}
                        style={{
                            width: '100%',
                            padding: '0.5rem 0.75rem 0.5rem 2rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            fontSize: '0.84rem',
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            boxSizing: 'border-box',
                            minHeight: '38px',
                        }}
                    />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {DOC_FILTERS.map((f) => {
                        const active = query.docType === f.key;
                        return (
                            <button
                                key={f.key}
                                type="button"
                                onClick={() => onQueryChange({ docType: f.key, page: 1 })}
                                style={{
                                    padding: '0.4rem 0.75rem',
                                    borderRadius: '999px',
                                    border: `1px solid ${active ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: active ? '#ECFDF5' : '#FFFFFF',
                                    color: active ? '#065F46' : '#334155',
                                    fontWeight: active ? 800 : 600,
                                    fontSize: '0.76rem',
                                    cursor: 'pointer',
                                    minHeight: '34px',
                                }}
                            >
                                {isEn ? f.labelEn : f.labelEs}
                            </button>
                        );
                    })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <input
                        type="date"
                        aria-label={isEn ? 'From date' : 'Desde'}
                        value={query.from}
                        onChange={(e) => onQueryChange({ from: e.target.value, page: 1 })}
                        style={{
                            padding: '0.4rem 0.55rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            fontSize: '0.78rem',
                            color: '#0F172A',
                            backgroundColor: '#FFFFFF',
                            minHeight: '36px',
                        }}
                    />
                    <span style={{ color: '#475569', fontSize: '0.75rem', fontWeight: 700 }}>–</span>
                    <input
                        type="date"
                        aria-label={isEn ? 'To date' : 'Hasta'}
                        value={query.to}
                        onChange={(e) => onQueryChange({ to: e.target.value, page: 1 })}
                        style={{
                            padding: '0.4rem 0.55rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            fontSize: '0.78rem',
                            color: '#0F172A',
                            backgroundColor: '#FFFFFF',
                            minHeight: '36px',
                        }}
                    />
                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={() => {
                                setSearchInput('');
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

            {/* Compact Guarantee Banner */}
            <div
                style={{
                    backgroundColor: '#F0FDF4',
                    border: '1px solid #A7F3D0',
                    borderRadius: '10px',
                    padding: '0.65rem 1rem',
                    marginBottom: '1rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                }}
            >
                <ShieldCheck size={19} color="#047857" style={{ flexShrink: 0 }} />
                <div style={{ fontSize: '0.8rem', color: '#064E3B', fontWeight: 600 }}>
                    <strong>Garantía de Calidad B2B:</strong>{' '}
                    {isEn
                        ? 'Click any delivered order or use the actions menu to report quality claims with photo evidence.'
                        : 'En pedidos en ruta o entregados puedes radicar novedades con foto desde el menú de acciones (•••).'}
                </div>
            </div>

            {isLoadingInvoices ? (
                <div style={{ padding: '3rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.25rem' }}></div>
                    <p style={{ color: '#475569', fontWeight: 600 }}>{t.b2b.dashboard.loadingInvoices}</p>
                </div>
            ) : invoices.length > 0 ? (
                <>
                    {/* Desktop Editorial Table (>= 768px) */}
                    <div className="b2b-invoices-desktop-table" style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 0.5rem' }}>
                            <thead>
                                <tr
                                    style={{
                                        textAlign: 'left',
                                        color: '#475569',
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.05em',
                                    }}
                                >
                                    <th style={{ padding: '0 0.85rem' }}>{isEn ? 'Document' : 'Documento'}</th>
                                    {isMultiBranchScope && <th style={{ padding: '0 0.85rem' }}>{isEn ? 'Branch' : 'Sede'}</th>}
                                    <th style={{ padding: '0 0.85rem' }}>{isEn ? 'Delivery Date' : 'Fecha Entrega'}</th>
                                    <th style={{ padding: '0 0.85rem' }}>{t.b2b.dashboard.status}</th>
                                    <th style={{ padding: '0 0.85rem', textAlign: 'right' }}>{isEn ? 'Net Amount' : 'Valor Neto'}</th>
                                    <th style={{ padding: '0 0.85rem', textAlign: 'right' }}>{t.b2b.dashboard.actions}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {invoices.map((inv) => {
                                    const docBadge = getDocumentKindBadge(inv.document_kind, locale);
                                    const humanStatus = resolveB2BHumanStatus(inv.status);
                                    const statusLabel = isEn ? humanStatus.labelEn : humanStatus.labelEs;
                                    const canNovelty = canOrder && humanStatus.canReportNovelty;
                                    const canReorderRow = canOrder && !isUnpricedNoAgreement;

                                    return (
                                        <tr
                                            key={inv.id}
                                            onClick={() => onViewInvoice(inv)}
                                            onMouseEnter={() => onPrefetchInvoice?.(inv.id)}
                                            style={{
                                                backgroundColor: '#F8FAFC',
                                                transition: 'background-color 0.15s',
                                                cursor: 'pointer',
                                            }}
                                            onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                            onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#F8FAFC')}
                                        >
                                            <td style={{ padding: '0.85rem', borderRadius: '10px 0 0 10px' }}>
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
                                                </div>
                                                <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '3px', fontWeight: 600 }}>
                                                    {inv.invoice_number ? `Pedido ${inv.friendly_id}` : `${inv.items_count} ítems`}
                                                    {inv.purchase_order_number ? ` · OC ${inv.purchase_order_number}` : ''}
                                                </div>
                                            </td>

                                            {isMultiBranchScope && (
                                                <td style={{ padding: '0.85rem', color: '#334155', fontWeight: 700, fontSize: '0.82rem' }}>
                                                    {inv.branch_name || '—'}
                                                </td>
                                            )}

                                            <td style={{ padding: '0.85rem', color: '#334155', fontWeight: 600, fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
                                                {formatBogotaDate(inv.effective_date, {
                                                    day: '2-digit',
                                                    month: 'short',
                                                    year: 'numeric',
                                                })}
                                            </td>

                                            <td style={{ padding: '0.85rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                    <span
                                                        style={{
                                                            padding: '0.28rem 0.65rem',
                                                            borderRadius: '999px',
                                                            fontSize: '0.72rem',
                                                            fontWeight: 800,
                                                            backgroundColor: humanStatus.bg,
                                                            color: humanStatus.color,
                                                            border: `1px solid ${humanStatus.border}`,
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px',
                                                        }}
                                                    >
                                                        {humanStatus.step === 4 ? (
                                                            <CheckCircle2 size={12} />
                                                        ) : (
                                                            <Clock size={12} />
                                                        )}
                                                        {statusLabel}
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
                                            </td>

                                            <td style={{ padding: '0.85rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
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
                                                style={{ padding: '0.85rem', borderRadius: '0 10px 10px 0', textAlign: 'right', whiteSpace: 'nowrap', position: 'relative' }}
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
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
                                                                    top: 'calc(100% + 4px)',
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
                            const humanStatus = resolveB2BHumanStatus(inv.status);
                            const statusLabel = isEn ? humanStatus.labelEn : humanStatus.labelEs;
                            const canNovelty = canOrder && humanStatus.canReportNovelty;
                            const canReorderRow = canOrder && !isUnpricedNoAgreement;

                            return (
                                <div
                                    key={inv.id}
                                    onClick={() => onViewInvoice(inv)}
                                    style={{
                                        backgroundColor: '#F8FAFC',
                                        border: '1px solid #E2E8F0',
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

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        <span
                                            style={{
                                                padding: '0.25rem 0.6rem',
                                                borderRadius: '999px',
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                backgroundColor: humanStatus.bg,
                                                color: humanStatus.color,
                                                border: `1px solid ${humanStatus.border}`,
                                            }}
                                        >
                                            {statusLabel}
                                        </span>
                                        {inv.purchase_order_number && (
                                            <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 700 }}>
                                                OC {inv.purchase_order_number}
                                            </span>
                                        )}
                                    </div>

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
        </div>
    );
}
