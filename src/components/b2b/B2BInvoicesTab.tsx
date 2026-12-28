'use client';

import React from 'react';
import { FileText, ShieldCheck, Eye, RotateCcw, ShoppingCart } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import { B2BTab } from '@/hooks/useB2BDashboardData';

interface B2BInvoicesTabProps {
    t: any;
    locale: string;
    invoices: any[];
    isLoadingInvoices: boolean;
    canOrder?: boolean;
    onViewInvoice: (inv: any) => void;
    onReportNovelty: (inv: any) => void;
    onReorder: (inv: any) => void;
    setActiveTab: (tab: B2BTab) => void;
}

export default function B2BInvoicesTab({
    t,
    locale,
    invoices,
    isLoadingInvoices,
    canOrder = true,
    onViewInvoice,
    onReportNovelty,
    onReorder,
    setActiveTab,
}: B2BInvoicesTabProps) {
    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '2.5rem',
                boxShadow: 'var(--shadow-lg)',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
                <div>
                    <h2
                        style={{
                            fontFamily: 'var(--font-outfit), sans-serif',
                            fontWeight: 900,
                            fontSize: '1.5rem',
                            margin: 0,
                            color: 'var(--text-main)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                        }}
                    >
                        <FileText size={28} color="var(--primary)" strokeWidth={2.5} /> {t.b2b.dashboard.invoiceHistory}
                    </h2>
                    <p style={{ color: 'var(--text-muted)', margin: '0.4rem 0 0', fontSize: '0.95rem', fontWeight: '500' }}>
                        {t.b2b.dashboard.invoiceDesc}
                    </p>
                </div>
            </div>

            <div
                style={{
                    backgroundColor: '#F0FDF4',
                    border: '1.5px solid #A7F3D0',
                    borderRadius: '12px',
                    padding: '0.85rem 1.25rem',
                    marginBottom: '1.5rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '1rem',
                    flexWrap: 'wrap',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <ShieldCheck size={22} color="#059669" />
                    <div>
                        <div style={{ fontSize: '0.88rem', fontWeight: '800', color: '#064E3B' }}>
                            Protocolo de Garantía de Calidad & PQRS B2B
                        </div>
                        <div style={{ fontSize: '0.78rem', color: '#047857' }}>
                            Si recibiste productos averiados, con merma o faltantes de pesaje, puedes radicar la novedad directamente pulsando el botón <strong>&quot;Garantía / Novedad&quot;</strong> en la fila del pedido correspondiente.
                        </div>
                    </div>
                </div>
            </div>

            {isLoadingInvoices ? (
                <div style={{ padding: '3rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.5rem' }}></div>
                    <p style={{ color: 'var(--text-muted)', fontWeight: '600' }}>{t.b2b.dashboard.loadingInvoices}</p>
                </div>
            ) : invoices.length > 0 ? (
                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 0.75rem' }}>
                        <thead>
                            <tr style={{ textAlign: 'left', color: '#64748B', fontSize: '0.85rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                <th style={{ padding: '0 1rem' }}>{t.b2b.dashboard.orderId}</th>
                                <th style={{ padding: '0 1rem' }}>{t.b2b.dashboard.date}</th>
                                <th style={{ padding: '0 1rem' }}>{t.b2b.dashboard.amount}</th>
                                <th style={{ padding: '0 1rem' }}>{t.b2b.dashboard.status}</th>
                                <th style={{ padding: '0 1rem', textAlign: 'right' }}>{t.b2b.dashboard.actions}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {invoices.map((inv) => (
                                <tr
                                    key={inv.id}
                                    style={{ backgroundColor: '#F8FAFC', transition: 'all 0.2s', cursor: 'pointer' }}
                                    onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                    onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#F8FAFC')}
                                >
                                    <td style={{ padding: '1rem', borderRadius: '12px 0 0 12px', fontWeight: '800', color: 'var(--text-main)', fontFamily: 'monospace' }}>
                                        #{inv.sequence_id ? `PED-${inv.sequence_id}` : inv.id.substring(0, 8).toUpperCase()}
                                    </td>
                                    <td style={{ padding: '1rem', color: '#64748B', fontWeight: '600', fontSize: '0.85rem' }}>
                                        {new Date(inv.created_at).toLocaleDateString(locale === 'es' ? 'es-CO' : 'en-US', {
                                            timeZone: 'America/Bogota',
                                            day: '2-digit',
                                            month: 'short',
                                            year: 'numeric',
                                        })}
                                    </td>
                                    <td style={{ padding: '1rem', fontWeight: '900', color: 'var(--primary)', fontSize: '0.95rem' }}>
                                        ${formatB2BPrice(inv.total || inv.subtotal || inv.total_amount || 0)}
                                    </td>
                                    <td style={{ padding: '1rem' }}>
                                        <span
                                            style={{
                                                padding: '0.35rem 0.75rem',
                                                borderRadius: 'var(--radius-full)',
                                                fontSize: '0.72rem',
                                                fontWeight: '800',
                                                textTransform: 'uppercase',
                                                backgroundColor:
                                                    inv.status === 'delivered'
                                                        ? '#DCFCE7'
                                                        : inv.status === 'pending' || inv.status === 'pending_approval'
                                                          ? '#FEF3C7'
                                                          : '#F1F5F9',
                                                color:
                                                    inv.status === 'delivered'
                                                        ? '#166534'
                                                        : inv.status === 'pending' || inv.status === 'pending_approval'
                                                          ? '#92400E'
                                                          : '#475569',
                                            }}
                                        >
                                            {inv.status === 'delivered'
                                                ? t.b2b.dashboard.delivered
                                                : inv.status === 'pending' || inv.status === 'pending_approval'
                                                  ? 'Pendiente'
                                                  : inv.status}
                                        </span>
                                    </td>
                                    <td style={{ padding: '1rem', borderRadius: '0 12px 12px 0', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                        <button
                                            onClick={() => onViewInvoice(inv)}
                                            style={{
                                                padding: '0.4rem 0.85rem',
                                                borderRadius: THEME.radius.md,
                                                border: '1px solid #93C5FD',
                                                backgroundColor: '#EFF6FF',
                                                color: '#1D4ED8',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                fontSize: '0.78rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                marginRight: '0.5rem',
                                                transition: 'all 0.2s',
                                                boxShadow: '0 1px 3px rgba(37, 99, 235, 0.1)',
                                            }}
                                        >
                                            <Eye size={14} strokeWidth={2.2} /> Ver / Imprimir
                                        </button>

                                        {canOrder && (
                                            <button
                                                onClick={() => onReportNovelty(inv)}
                                                style={{
                                                    padding: '0.4rem 0.85rem',
                                                    borderRadius: THEME.radius.md,
                                                    border: '1px solid #FDE68A',
                                                    backgroundColor: '#FFFBEB',
                                                    color: '#B45309',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    fontSize: '0.78rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    marginRight: '0.5rem',
                                                    transition: 'all 0.2s',
                                                    boxShadow: '0 1px 3px rgba(217, 119, 6, 0.1)',
                                                }}
                                                title="Reportar avería, producto en mal estado o faltante de entrega"
                                            >
                                                <ShieldCheck size={14} strokeWidth={2.2} /> Garantía / Novedad
                                            </button>
                                        )}

                                        <button
                                            onClick={() => {
                                                onReorder(inv);
                                                setActiveTab('order');
                                            }}
                                            style={{
                                                padding: '0.4rem 0.85rem',
                                                borderRadius: THEME.radius.md,
                                                border: '1px solid #A7F3D0',
                                                backgroundColor: '#ECFDF5',
                                                color: 'var(--primary)',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                fontSize: '0.78rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                transition: 'all 0.2s',
                                                boxShadow: '0 1px 3px rgba(13, 122, 87, 0.1)',
                                            }}
                                        >
                                            <RotateCcw size={14} strokeWidth={2.2} /> Re-pedir
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div style={{ padding: '4rem 2rem', textAlign: 'center', backgroundColor: '#F9FAFB', borderRadius: 'var(--radius-lg)' }}>
                    <div style={{ backgroundColor: '#F1F5F9', width: '64px', height: '64px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem' }}>
                        <ShoppingCart size={32} color="#94A3B8" />
                    </div>
                    <h3 style={{ margin: 0, color: 'var(--text-main)', fontSize: '1.1rem', fontWeight: '800' }}>{t.b2b.dashboard.noInvoices}</h3>
                    <p style={{ color: 'var(--text-muted)', margin: '0.5rem 0 1.5rem', fontWeight: '500' }}>{t.b2b.dashboard.noInvoicesDesc}</p>
                    <button onClick={() => setActiveTab('order')} className="btn btn-primary">
                        {t.b2b.dashboard.makeOrder}
                    </button>
                </div>
            )}
        </div>
    );
}
