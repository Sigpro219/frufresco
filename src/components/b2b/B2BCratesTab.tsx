'use client';

import React from 'react';
import { Package, Truck, CheckCircle2, AlertTriangle, FileText, RotateCcw, ExternalLink } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import { B2BCratesInfo } from '@/lib/b2b/b2bDashboardTypes';

interface B2BCratesTabProps {
    activeProfile: any;
    cratesInfo: B2BCratesInfo;
    crateMovements: any[];
    isLoadingCrateMovements: boolean;
    onOpenPickupModal: () => void;
}

export default function B2BCratesTab({
    activeProfile,
    cratesInfo,
    crateMovements,
    isLoadingCrateMovements,
    onOpenPickupModal,
}: B2BCratesTabProps) {
    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '2rem',
                boxShadow: 'var(--shadow-lg)',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '2rem' }}>
                <div>
                    <h2
                        style={{
                            margin: 0,
                            fontSize: '1.5rem',
                            fontWeight: '900',
                            fontFamily: 'var(--font-outfit), sans-serif',
                            color: 'var(--text-main)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                        }}
                    >
                        <Package size={26} color="var(--primary)" /> Mis Canastillas de Logística
                    </h2>
                    <p style={{ color: 'var(--text-muted)', margin: '0.3rem 0 0', fontSize: '0.9rem', fontWeight: '500' }}>
                        Seguimiento de saldo vivo de canastillas plásticas prestadas e historial de entregas y devoluciones.
                    </p>
                </div>

                <button
                    onClick={onOpenPickupModal}
                    className="btn-premium"
                    style={{
                        padding: '0.65rem 1.25rem',
                        borderRadius: THEME.radius.md,
                        backgroundColor: '#0284C7',
                        color: 'white',
                        fontWeight: '800',
                        fontSize: '0.85rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        border: 'none',
                        boxShadow: '0 4px 10px rgba(2, 132, 199, 0.2)',
                    }}
                >
                    <Truck size={16} /> Solicitar Recogida de Vacías
                </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
                <div style={{ padding: '1.25rem', borderRadius: '16px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0' }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#047857', textTransform: 'uppercase' }}>CANASTILLAS PRESTADAS</div>
                    <div style={{ fontSize: '2rem', fontWeight: '950', color: '#065F46', marginTop: '4px' }}>
                        {cratesInfo.crateBalance} <span style={{ fontSize: '0.9rem', fontWeight: '700' }}>und</span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#047857', fontWeight: '700', marginTop: '4px' }}>
                        {cratesInfo.crateBalance > 40 ? 'Retención Alta (Supera 40 canastillas)' : 'Saldo en rango normal'}
                    </div>
                </div>

                <div style={{ padding: '1.25rem', borderRadius: '16px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase' }}>ESTADO DE PRÉSTAMO</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#1E293B', marginTop: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {cratesInfo.needsCrates ? (
                            <>
                                <CheckCircle2 size={18} color="#10B981" /> Habilitado
                            </>
                        ) : (
                            <>
                                <AlertTriangle size={18} color="#F59E0B" /> No Autorizado
                            </>
                        )}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '4px' }}>Configuración maestra asignada a tu cuenta</div>
                </div>

                {(activeProfile as any)?.is_corporate_parent && (
                    <div style={{ padding: '1.25rem', borderRadius: '16px', backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE' }}>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#1D4ED8', textTransform: 'uppercase' }}>TOTAL MATRIZ CONSOLIDADO</div>
                        <div style={{ fontSize: '2rem', fontWeight: '950', color: '#1E40AF', marginTop: '4px' }}>
                            {cratesInfo.crateBalance} <span style={{ fontSize: '0.9rem', fontWeight: '700' }}>und</span>
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#1D4ED8', fontWeight: '700', marginTop: '4px' }}>Suma total acumulada en todas las sucursales</div>
                    </div>
                )}
            </div>

            <div style={{ border: '1px solid #E2E8F0', borderRadius: '16px', overflow: 'hidden' }}>
                <div style={{ padding: '1rem 1.25rem', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#334155', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <FileText size={16} color="var(--primary)" /> Historial Kardex de Canastillas (Movimientos)
                    </h4>
                    <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: '600' }}>Trazabilidad 360° en Tiempo Real</span>
                </div>

                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#F8FAFC', color: '#475569', textAlign: 'left', fontWeight: '800', textTransform: 'uppercase', fontSize: '0.72rem', letterSpacing: '0.04em', borderBottom: '1px solid #E2E8F0' }}>
                                <th style={{ padding: '0.75rem 1rem' }}>Fecha</th>
                                <th style={{ padding: '0.75rem 1rem' }}>Tipo de Movimiento</th>
                                <th style={{ padding: '0.75rem 1rem' }}>Referencia / Pedido</th>
                                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Entregadas</th>
                                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Recogidas</th>
                                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Saldo Resultante</th>
                                <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Evidencia</th>
                            </tr>
                        </thead>
                        <tbody>
                            {isLoadingCrateMovements ? (
                                <tr>
                                    <td colSpan={7} style={{ textAlign: 'center', padding: '2.5rem', color: '#64748B', fontWeight: '600' }}>
                                        Cargando extracto de Kardex en vivo...
                                    </td>
                                </tr>
                            ) : crateMovements.length === 0 ? (
                                <tr>
                                    <td colSpan={7} style={{ textAlign: 'center', padding: '3.5rem 1.5rem', color: '#64748B' }}>
                                        <Package size={40} style={{ color: '#CBD5E1', margin: '0 auto 10px', display: 'block' }} />
                                        <div style={{ fontWeight: '800', color: '#334155', fontSize: '0.95rem' }}>Sin movimientos de canastillas registrados</div>
                                        <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginTop: '4px' }}>
                                            Cada entrega y recolección realizada por nuestros transportadores actualizará automáticamente este extracto.
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                crateMovements.map((mov) => {
                                    const dateStr = mov.created_at
                                        ? formatBogotaDate(mov.created_at, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, 'N/A')
                                        : 'N/A';

                                    const isDelivered = (mov.delivered_qty || 0) > 0 || mov.type === 'delivery';
                                    const isReceived = (mov.received_qty || 0) > 0 || mov.type === 'pickup';
                                    const isBoth = (mov.delivered_qty || 0) > 0 && (mov.received_qty || 0) > 0;
                                    const isYard = mov.movement_type === 'yard_direct_return';

                                    return (
                                        <tr key={mov.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                            <td style={{ padding: '0.85rem 1rem', color: '#475569', fontWeight: '600', fontSize: '0.8rem' }}>{dateStr}</td>
                                            <td style={{ padding: '0.85rem 1rem' }}>
                                                {isBoth ? (
                                                    <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#EFF6FF', color: '#1E40AF', fontWeight: '800', border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <RotateCcw size={11} /> ENTREGA Y RECOGIDA (CANJE)
                                                    </span>
                                                ) : isYard ? (
                                                    <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#F0FDF4', color: '#166534', fontWeight: '800', border: '1px solid #BBF7D0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <CheckCircle2 size={11} /> RETORNO DIRECTO A PATIO
                                                    </span>
                                                ) : isDelivered ? (
                                                    <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#FEF2F2', color: '#991B1B', fontWeight: '800', border: '1px solid #FCA5A5', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <Package size={11} /> ENTREGADAS (PRESTADAS)
                                                    </span>
                                                ) : isReceived ? (
                                                    <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: '800', border: '1px solid #A7F3D0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <CheckCircle2 size={11} /> RECOGIDAS POR CONDUCTOR
                                                    </span>
                                                ) : (
                                                    <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#F8FAFC', color: '#475569', fontWeight: '800', border: '1px solid #E2E8F0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        AJUSTE DE KARDEX
                                                    </span>
                                                )}
                                            </td>
                                            <td style={{ padding: '0.85rem 1rem', color: '#0F172A', fontWeight: '800' }}>
                                                {mov.orders?.sequence_id ? `Remisión #${mov.orders.sequence_id}` : mov.notes || `Movimiento #${mov.id.substring(0, 8)}`}
                                            </td>
                                            <td style={{ padding: '0.85rem 1rem', textAlign: 'right', color: (mov.delivered_qty || 0) > 0 ? '#EF4444' : '#94A3B8', fontWeight: '900', fontSize: '0.9rem' }}>
                                                {(mov.delivered_qty || 0) > 0 ? `+${mov.delivered_qty} und` : '-'}
                                            </td>
                                            <td style={{ padding: '0.85rem 1rem', textAlign: 'right', color: (mov.received_qty || 0) > 0 ? '#10B981' : '#94A3B8', fontWeight: '900', fontSize: '0.9rem' }}>
                                                {(mov.received_qty || 0) > 0 ? `-${mov.received_qty} und` : '-'}
                                            </td>
                                            <td style={{ padding: '0.85rem 1rem', textAlign: 'right', color: '#0F172A', fontWeight: '900', fontSize: '0.9rem' }}>
                                                {mov.balance_after != null ? `${mov.balance_after} und` : '-'}
                                            </td>
                                            <td style={{ padding: '0.85rem 1rem', textAlign: 'center' }}>
                                                {mov.evidence_url ? (
                                                    <a
                                                        href={mov.evidence_url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: '#0284C7', fontWeight: '800', textDecoration: 'none' }}
                                                    >
                                                        <ExternalLink size={12} /> Ver Soporte
                                                    </a>
                                                ) : (
                                                    <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '600' }}>Remisión Digital</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
