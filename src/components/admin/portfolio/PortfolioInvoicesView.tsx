'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertCircle,
    AlertTriangle,
    Check,
    CheckCircle2,
    Clock,
    CreditCard,
    Eye,
    FileText,
    Wallet,
} from 'lucide-react';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { matchesUniversalSearch } from '@/components/common/GalleryOmnibox';
import {
    indexInvoiceAdjustmentAlerts,
    type InvoiceAdjustmentAlertSummary,
} from '@/lib/orders/postInvoiceAdjustmentGuard';

interface PortfolioInvoiceRow {
    id: string;
    invoice_number: string;
    due_date: string | null;
    total_base: number;
    total_tax: number;
    total_final: number;
    net_balance?: number;
    payment_status: string;
    is_credit_note?: boolean;
    parent_invoice_id?: string | null;
    orders?: {
        sequence_id?: number | null;
        profiles?: {
            company_name?: string | null;
            razon_social?: string | null;
            nit?: string | null;
            payment_days?: number | null;
        } | null;
    } | null;
}

interface PortfolioInvoicesViewProps {
    canEdit: boolean;
    searchQuery: string;
    stickyTopPx?: number;
    refreshSignal?: number;
    onGoToLedger?: (message?: string) => void;
}

const formatMoney = (amount: number) =>
    new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0,
    }).format(amount || 0);

export default function PortfolioInvoicesView({
    canEdit,
    searchQuery,
    stickyTopPx = 156,
    refreshSignal = 0,
    onGoToLedger,
}: PortfolioInvoicesViewProps) {
    const [invoices, setInvoices] = useState<PortfolioInvoiceRow[]>([]);
    const [invoiceAdjustmentMap, setInvoiceAdjustmentMap] = useState<Record<string, InvoiceAdjustmentAlertSummary>>({});
    const [loading, setLoading] = useState(true);
    const [statusFilter, setStatusFilter] = useState<
        'all' | 'al_dia' | 'vencido_1_15' | 'vencido_16_30' | 'vencido_30_mas' | 'paid'
    >('all');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<50 | 100>(50);

    const loadInvoices = useCallback(async () => {
        setLoading(true);
        try {
            const [invRes, balancesRes, adjRes] = await Promise.all([
                fetchAllRows<PortfolioInvoiceRow>((from, to) =>
                    supabase
                        .from('billing_invoices')
                        .select(
                            'id, invoice_number, due_date, total_base, total_tax, total_final, payment_status, is_credit_note, parent_invoice_id, orders:orders!billing_invoices_order_id_fkey(sequence_id, profiles:profile_id(company_name, razon_social, nit, payment_days))'
                        )
                        .order('created_at', { ascending: false })
                        .order('id', { ascending: false })
                        .range(from, to)
                ),
                fetchAllRows<{ id: string; net_balance: number | null }>((from, to) =>
                    supabase
                        .from('v_billing_invoice_balances')
                        .select('id, net_balance')
                        .order('id', { ascending: true })
                        .range(from, to)
                ),
                supabase
                    .from('orders')
                    .select('id, sequence_id, invoice_id, billing_cut_id, logistics_data')
                    .eq('logistics_data->>requires_invoice_adjustment', 'true')
                    .limit(500),
            ]);

            if (invRes.error) throw invRes.error;
            const liveMap = new Map<string, number>();
            for (const b of balancesRes?.data || []) {
                liveMap.set(b.id, Number(b.net_balance || 0));
            }
            const enriched = (invRes.data || []).map((inv) => ({
                ...inv,
                net_balance:
                    inv.payment_status === 'paid'
                        ? 0
                        : liveMap.has(inv.id)
                          ? liveMap.get(inv.id)!
                          : Number(inv.total_final || 0),
            }));
            setInvoices(enriched);
            if (!adjRes.error && adjRes.data) {
                setInvoiceAdjustmentMap(indexInvoiceAdjustmentAlerts(adjRes.data));
            }
        } catch (err) {
            console.error('Error loading portfolio invoices:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadInvoices();
    }, [loadInvoices, refreshSignal]);

    const todayStr = getBogotaDateString();

    const aging = useMemo(() => {
        let alDia = 0;
        let vencido1_15 = 0;
        let vencido16_30 = 0;
        let vencido30Mas = 0;
        let countAlDia = 0;
        let countVencido1_15 = 0;
        let countVencido16_30 = 0;
        let countVencido30Mas = 0;
        let countPaid = 0;

        const ncByParent = new Map<string, number>();
        for (const inv of invoices) {
            if (inv.is_credit_note && inv.parent_invoice_id) {
                ncByParent.set(
                    inv.parent_invoice_id,
                    (ncByParent.get(inv.parent_invoice_id) || 0) + Number(inv.total_final || 0)
                );
            }
        }

        for (const inv of invoices) {
            if (inv.is_credit_note) continue;
            if (inv.payment_status === 'paid') {
                countPaid++;
                continue;
            }
            const rawDiff = diffBogotaDays(inv.due_date, todayStr);
            const diffDays = Number.isFinite(rawDiff) ? rawDiff : 0;
            const amount = Math.max(
                0,
                inv.net_balance !== undefined && inv.net_balance !== null
                    ? Number(inv.net_balance)
                    : Number(inv.total_final || 0) - (ncByParent.get(inv.id) || 0)
            );
            if (diffDays <= 0) {
                alDia += amount;
                countAlDia++;
            } else if (diffDays <= 15) {
                vencido1_15 += amount;
                countVencido1_15++;
            } else if (diffDays <= 30) {
                vencido16_30 += amount;
                countVencido16_30++;
            } else {
                vencido30Mas += amount;
                countVencido30Mas++;
            }
        }

        return {
            alDia,
            vencido1_15,
            vencido16_30,
            vencido30Mas,
            countAlDia,
            countVencido1_15,
            countVencido16_30,
            countVencido30Mas,
            countPaid,
        };
    }, [invoices, todayStr]);

    const filteredInvoices = useMemo(() => {
        return invoices.filter((inv) => {
            const rawDiff = diffBogotaDays(inv.due_date, todayStr);
            const diffDays = Number.isFinite(rawDiff) ? rawDiff : 0;
            const isPaid = inv.payment_status === 'paid';

            if (statusFilter === 'paid') {
                if (!isPaid) return false;
            } else if (statusFilter === 'al_dia') {
                if (isPaid || diffDays > 0) return false;
            } else if (statusFilter === 'vencido_1_15') {
                if (isPaid || diffDays <= 0 || diffDays > 15) return false;
            } else if (statusFilter === 'vencido_16_30') {
                if (isPaid || diffDays <= 15 || diffDays > 30) return false;
            } else if (statusFilter === 'vencido_30_mas') {
                if (isPaid || diffDays <= 30) return false;
            }

            if (!searchQuery) return true;
            return matchesUniversalSearch(
                inv,
                searchQuery,
                (i) => [
                    i.invoice_number || '',
                    i.orders?.profiles?.company_name || '',
                    i.orders?.profiles?.razon_social || '',
                    i.orders?.profiles?.nit || '',
                    i.payment_status || '',
                    i.orders?.sequence_id ? `#${i.orders.sequence_id}` : '',
                    i.due_date || '',
                ],
                (i) => i.orders?.sequence_id
            );
        });
    }, [invoices, statusFilter, searchQuery, todayStr]);

    useEffect(() => {
        setPage(1);
    }, [statusFilter, searchQuery, pageSize]);

    const totalPages = Math.max(1, Math.ceil(filteredInvoices.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const paginatedInvoices = useMemo(() => {
        const start = (safePage - 1) * pageSize;
        return filteredInvoices.slice(start, start + pageSize);
    }, [filteredInvoices, safePage, pageSize]);

    const handleResolveAdjustment = async (invoiceId: string) => {
        if (!canEdit) return;
        const alertInfo = invoiceAdjustmentMap[invoiceId];
        if (!alertInfo?.orderIds?.length) return;
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            const res = await fetch('/api/orders/clear-reprint-flag', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ orderIds: alertInfo.orderIds, flag: 'invoice_adjustment' }),
            });
            if (res.ok) {
                setInvoiceAdjustmentMap((prev) => {
                    const next = { ...prev };
                    delete next[invoiceId];
                    return next;
                });
                void loadInvoices();
            }
        } catch (err) {
            console.error('Error resolviendo alerta de factura desfasada:', err);
        }
    };

    const thStyle: React.CSSProperties = {
        position: 'sticky',
        top: `${stickyTopPx}px`,
        zIndex: 30,
        backgroundColor: '#F8FAFC',
        borderBottom: `2px solid ${THEME.colors.border}`,
        padding: '0.5rem 0.75rem',
        fontSize: '0.62rem',
        fontWeight: 800,
        color: THEME.colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: '0.06em',
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {/* Aging Receivable Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
                {[
                    { key: 'al_dia' as const, label: 'Al Día (Vigente)', val: aging.alDia, count: aging.countAlDia, color: '#059669', badgeBg: '#ECFDF5', badgeText: '#065F46', badgeBorder: '#A7F3D0', shadow: 'rgba(5,150,105,0.12)', icon: <CheckCircle2 size={12} /> },
                    { key: 'vencido_1_15' as const, label: 'Vencido 1 a 15 días', val: aging.vencido1_15, count: aging.countVencido1_15, color: '#D97706', badgeBg: '#FFFBEB', badgeText: '#92400E', badgeBorder: '#FDE68A', shadow: 'rgba(217,119,6,0.12)', icon: <Clock size={12} /> },
                    { key: 'vencido_16_30' as const, label: 'Vencido 16 a 30 días', val: aging.vencido16_30, count: aging.countVencido16_30, color: '#EA580C', badgeBg: '#FFF7ED', badgeText: '#9A3412', badgeBorder: '#FFEDD5', shadow: 'rgba(234,88,12,0.12)', icon: <AlertTriangle size={12} /> },
                    { key: 'vencido_30_mas' as const, label: 'Vencido > 30 días', val: aging.vencido30Mas, count: aging.countVencido30Mas, color: '#DC2626', badgeBg: '#FEF2F2', badgeText: '#991B1B', badgeBorder: '#FECACA', shadow: 'rgba(220,38,38,0.12)', icon: <AlertCircle size={12} /> },
                ].map((c) => {
                    const active = statusFilter === c.key;
                    return (
                        <div
                            key={c.key}
                            onClick={() => setStatusFilter((prev) => (prev === c.key ? 'all' : c.key))}
                            style={{
                                backgroundColor: '#FFFFFF',
                                padding: '0.85rem 1rem',
                                borderRadius: '12px',
                                border: active ? `2px solid ${c.color}` : '1px solid #E2E8F0',
                                boxShadow: active ? `0 0 0 3px ${c.shadow}` : '0 1px 3px rgba(0,0,0,0.02)',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: c.color, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    {c.icon} {c.label}
                                </span>
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, color: c.badgeText, backgroundColor: c.badgeBg, border: `1px solid ${c.badgeBorder}`, padding: '1px 6px', borderRadius: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                    {c.count}
                                </span>
                            </div>
                            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: c.key === 'al_dia' ? '#0F172A' : c.color, fontVariantNumeric: 'tabular-nums' }}>
                                {formatMoney(c.val)}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Invoices Table Card */}
            <div style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', overflow: 'visible', boxShadow: '0 2px 8px rgba(0,0,0,0.03)' }}>
                <div style={{ padding: '0.75rem 1rem', borderBottom: `1px solid ${THEME.colors.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <h2 style={{ fontSize: '0.92rem', fontWeight: 900, margin: 0, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <FileText size={15} style={{ color: '#0D7A57' }} /> Facturas y Cuentas por Cobrar
                            </h2>
                            {!canEdit && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '999px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', color: '#475569', fontSize: '0.68rem', fontWeight: 700 }}>
                                    <Eye size={11} /> Solo consulta
                                </span>
                            )}
                            <div style={{ display: 'inline-flex', gap: '3px', backgroundColor: '#F1F5F9', padding: '2px 4px', borderRadius: '6px' }}>
                                {[
                                    { key: 'all' as const, label: `Todas (${invoices.length})`, activeBg: '#0F172A', color: '#64748B' },
                                    { key: 'al_dia' as const, label: `Al Día (${aging.countAlDia})`, activeBg: '#059669', color: '#065F46' },
                                    { key: 'vencido_1_15' as const, label: `1 a 15d (${aging.countVencido1_15})`, activeBg: '#D97706', color: '#92400E' },
                                    { key: 'vencido_16_30' as const, label: `16 a 30d (${aging.countVencido16_30})`, activeBg: '#EA580C', color: '#9A3412' },
                                    { key: 'vencido_30_mas' as const, label: `> 30d (${aging.countVencido30Mas})`, activeBg: '#DC2626', color: '#991B1B' },
                                    { key: 'paid' as const, label: `Pagadas (${aging.countPaid})`, activeBg: '#0D7A57', color: '#065F46' },
                                ].map((pill) => {
                                    const active = statusFilter === pill.key;
                                    return (
                                        <button
                                            key={pill.key}
                                            type="button"
                                            onClick={() => setStatusFilter(pill.key)}
                                            style={{
                                                border: 'none',
                                                padding: '2px 8px',
                                                borderRadius: '4px',
                                                fontSize: '0.65rem',
                                                fontWeight: active ? 800 : 600,
                                                backgroundColor: active ? pill.activeBg : 'transparent',
                                                color: active ? '#FFFFFF' : pill.color,
                                                cursor: 'pointer',
                                            }}
                                        >
                                            {pill.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        <p style={{ margin: '2px 0 0 0', fontSize: '0.72rem', color: THEME.colors.textSecondary, fontWeight: 500 }}>
                            Detalle de facturación electrónica emitida y estado de pagos de clientes
                        </p>
                    </div>
                </div>

                <div style={{ overflow: 'visible' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left', fontSize: '0.76rem' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#F8FAFC' }}>
                                <th style={thStyle}>Prefijo & # Factura</th>
                                <th style={thStyle}>Cliente / Razón Social</th>
                                <th style={thStyle}>Vencimiento & Plazo</th>
                                <th style={{ ...thStyle, textAlign: 'right' }}>Base Imponible</th>
                                <th style={{ ...thStyle, textAlign: 'right' }}>IVA</th>
                                <th style={{ ...thStyle, textAlign: 'right' }}>Total Neto</th>
                                <th style={thStyle}>Estado Cartera</th>
                                <th style={{ ...thStyle, textAlign: 'right' }}>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={8} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.84rem' }}>
                                        Cargando facturas de cartera...
                                    </td>
                                </tr>
                            ) : invoices.length === 0 ? (
                                <tr>
                                    <td colSpan={8} style={{ padding: '2.75rem 1.5rem', textAlign: 'center' }}>
                                        <div style={{ maxWidth: '440px', margin: '0 auto' }}>
                                            <div style={{ width: '46px', height: '46px', borderRadius: '12px', backgroundColor: '#EAEFEA', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#0D7A57', marginBottom: '0.75rem' }}>
                                                <Wallet size={22} />
                                            </div>
                                            <h3 style={{ fontSize: '1.05rem', fontWeight: 900, color: THEME.colors.textMain, marginBottom: '0.25rem' }}>
                                                No hay facturas emitidas en cartera
                                            </h3>
                                            <p style={{ color: THEME.colors.textSecondary, fontSize: '0.8rem', margin: 0 }}>
                                                Al generar cortes diarios en Facturación, las cuentas por cobrar se gestionarán aquí.
                                            </p>
                                        </div>
                                    </td>
                                </tr>
                            ) : filteredInvoices.length === 0 ? (
                                <tr>
                                    <td colSpan={8} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.84rem' }}>
                                        No se encontraron facturas con los filtros aplicados.
                                    </td>
                                </tr>
                            ) : (
                                paginatedInvoices.map((inv) => {
                                    const client = inv.orders?.profiles;
                                    const isOverdue =
                                        inv.payment_status !== 'paid' &&
                                        Boolean(inv.due_date) &&
                                        diffBogotaDays(inv.due_date, todayStr) > 0;
                                    return (
                                        <tr
                                            key={inv.id}
                                            style={{ borderBottom: `1px solid ${THEME.colors.border}`, transition: 'all 0.15s ease' }}
                                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F8FAFC')}
                                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        >
                                            <td style={{ padding: '0.65rem 0.75rem' }}>
                                                <span style={{ fontWeight: 800, color: THEME.colors.textMain, fontVariantNumeric: 'tabular-nums', fontSize: '0.8rem' }}>
                                                    {inv.invoice_number}
                                                </span>
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem' }}>
                                                <div style={{ fontWeight: 800, color: THEME.colors.textMain, fontSize: '0.78rem' }}>
                                                    {client?.company_name || 'Cliente sin nombre'}
                                                </div>
                                                <div style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, marginTop: '1px' }}>
                                                    NIT: {client?.nit || 'N/A'}
                                                </div>
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem' }}>
                                                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: isOverdue ? '#DC2626' : THEME.colors.textMain }}>
                                                    {inv.due_date || '---'}
                                                </div>
                                                <div style={{ fontSize: '0.68rem', color: '#64748B' }}>
                                                    Plazo: {client?.payment_days || 0} días
                                                </div>
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#334155' }}>
                                                {formatMoney(inv.total_base)}
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#334155' }}>
                                                {formatMoney(inv.total_tax)}
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', fontWeight: 800, color: THEME.colors.textMain, fontVariantNumeric: 'tabular-nums', fontSize: '0.82rem' }}>
                                                {formatMoney(inv.total_final)}
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem' }}>
                                                {inv.payment_status === 'paid' ? (
                                                    <span style={{ backgroundColor: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', padding: '0.14rem 0.45rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <CheckCircle2 size={10} /> PAGADA
                                                    </span>
                                                ) : isOverdue ? (
                                                    <span style={{ backgroundColor: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', padding: '0.14rem 0.45rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <AlertCircle size={10} /> VENCIDA
                                                    </span>
                                                ) : (
                                                    <span style={{ backgroundColor: '#EFF6FF', color: '#1E40AF', border: '1px solid #BFDBFE', padding: '0.14rem 0.45rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <Clock size={10} /> PENDIENTE
                                                    </span>
                                                )}
                                                {invoiceAdjustmentMap[inv.id] && (
                                                    <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                                                        <span style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FCA5A5', padding: '0.12rem 0.42rem', borderRadius: '6px', fontSize: '0.63rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                            <AlertCircle size={10} /> Factura desfasada (editado)
                                                        </span>
                                                        {canEdit && (
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleResolveAdjustment(inv.id)}
                                                                style={{ backgroundColor: '#FFFFFF', color: '#991B1B', border: '1px solid #FCA5A5', borderRadius: '5px', padding: '2px 6px', fontSize: '0.62rem', fontWeight: 800, cursor: 'pointer' }}
                                                            >
                                                                Marcar resuelto
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>
                                                {canEdit && inv.payment_status !== 'paid' && onGoToLedger && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            onGoToLedger(
                                                                `Usa "+ Registrar Recaudo" en Libro Mayor para cruzar la factura ${inv.invoice_number}.`
                                                            )
                                                        }
                                                        style={{
                                                            backgroundColor: '#0D7A57',
                                                            color: '#FFFFFF',
                                                            border: 'none',
                                                            padding: '0.36rem 0.75rem',
                                                            borderRadius: '7px',
                                                            fontWeight: 800,
                                                            fontSize: '0.72rem',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px',
                                                        }}
                                                    >
                                                        <CreditCard size={12} /> Registrar Pago
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>

                {filteredInvoices.length > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', padding: '0.7rem 1rem', borderTop: `1px solid ${THEME.colors.border}`, backgroundColor: '#F8FAFC', fontSize: '0.76rem', color: THEME.colors.textSecondary }}>
                        <div>
                            Mostrando <strong>{(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredInvoices.length)}</strong> de <strong>{filteredInvoices.length}</strong> facturas
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}>
                                Filas:
                                <select
                                    value={pageSize}
                                    onChange={(e) => setPageSize(Number(e.target.value) === 100 ? 100 : 50)}
                                    style={{ padding: '0.25rem 0.45rem', borderRadius: '6px', border: `1px solid ${THEME.colors.border}`, backgroundColor: '#FFFFFF', color: THEME.colors.textMain, fontWeight: 700, fontSize: '0.75rem' }}
                                >
                                    <option value={50}>50</option>
                                    <option value={100}>100</option>
                                </select>
                            </label>
                            <button
                                type="button"
                                disabled={safePage <= 1}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                style={{ padding: '0.3rem 0.65rem', borderRadius: '6px', border: `1px solid ${THEME.colors.border}`, backgroundColor: safePage <= 1 ? '#F1F5F9' : '#FFFFFF', color: safePage <= 1 ? '#94A3B8' : THEME.colors.textMain, fontWeight: 700, cursor: safePage <= 1 ? 'not-allowed' : 'pointer', fontSize: '0.75rem' }}
                            >
                                Anterior
                            </button>
                            <span style={{ fontWeight: 800, color: THEME.colors.textMain }}>
                                Página {safePage} de {totalPages}
                            </span>
                            <button
                                type="button"
                                disabled={safePage >= totalPages}
                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                style={{ padding: '0.3rem 0.65rem', borderRadius: '6px', border: `1px solid ${THEME.colors.border}`, backgroundColor: safePage >= totalPages ? '#F1F5F9' : '#FFFFFF', color: safePage >= totalPages ? '#94A3B8' : THEME.colors.textMain, fontWeight: 700, cursor: safePage >= totalPages ? 'not-allowed' : 'pointer', fontSize: '0.75rem' }}
                            >
                                Siguiente
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
