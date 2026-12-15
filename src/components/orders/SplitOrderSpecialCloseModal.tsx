'use client';

import React from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, Package, Receipt } from 'lucide-react';

export interface SplitSpecialCloseItem {
    accountingId?: string | number | null;
    name: string;
    quantity: number;
    unit?: string | null;
}

export interface SplitSpecialCloseData {
    mode: 'mixed' | 'all_off_agreement';
    clientName: string;
    agreedOrderLabel?: string | null;
    agreedItemsCount: number;
    offOrderLabel: string;
    offAgreementItems: SplitSpecialCloseItem[];
    redirectPath?: string | null;
}

interface SplitOrderSpecialCloseModalProps {
    data: SplitSpecialCloseData | null;
    confirmLabel?: string;
    onConfirm: () => void;
}

export function SplitOrderSpecialCloseModal({
    data,
    confirmLabel = 'Entendido',
    onConfirm,
}: SplitOrderSpecialCloseModalProps) {
    if (!data) return null;

    const totalItems = data.agreedItemsCount + data.offAgreementItems.length;
    const isMixed = data.mode === 'mixed';

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                backdropFilter: 'blur(4px)',
                zIndex: 9999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="split-special-close-title"
                style={{
                    width: '100%',
                    maxWidth: '620px',
                    backgroundColor: '#FFFFFF',
                    borderRadius: '18px',
                    border: '2px solid #F59E0B',
                    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.45)',
                    overflow: 'hidden',
                }}
            >
                {/* Header */}
                <div
                    style={{
                        background: isMixed
                            ? 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)'
                            : 'linear-gradient(135deg, #FEF2F2 0%, #FEE2E2 100%)',
                        borderBottom: '1px solid #FDE68A',
                        padding: '18px 22px',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '12px',
                    }}
                >
                    <div
                        style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '12px',
                            backgroundColor: isMixed ? '#D97706' : '#DC2626',
                            color: '#FFFFFF',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                        }}
                    >
                        <AlertTriangle size={22} />
                    </div>
                    <div style={{ flex: 1 }}>
                        <div
                            style={{
                                fontSize: '0.72rem',
                                fontWeight: 800,
                                textTransform: 'uppercase',
                                letterSpacing: '0.06em',
                                color: isMixed ? '#92400E' : '#991B1B',
                                marginBottom: '2px',
                            }}
                        >
                            Cierre Especial de Pedido — Atención Operativa
                        </div>
                        <h3
                            id="split-special-close-title"
                            style={{
                                margin: 0,
                                fontSize: '1.12rem',
                                fontWeight: 800,
                                color: '#0F172A',
                                lineHeight: 1.3,
                            }}
                        >
                            {isMixed
                                ? `Se generaron 2 pedidos separados para ${data.clientName}`
                                : `Pedido montado 100% fuera de acuerdo para ${data.clientName}`}
                        </h3>
                    </div>
                </div>

                {/* Body */}
                <div style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '10px 14px',
                            borderRadius: '10px',
                            backgroundColor: '#F0FDF4',
                            border: '1px solid #BBF7D0',
                            color: '#166534',
                            fontSize: '0.88rem',
                            fontWeight: 600,
                        }}
                    >
                        <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                        <span>
                            {isMixed
                                ? `De los ${totalItems} productos solicitados, ${data.agreedItemsCount} se fueron a facturación por acuerdo y ${data.offAgreementItems.length} se fue(ron) a Remisión $0.`
                                : `Los ${totalItems} productos solicitados están fuera de acuerdo y se generaron en una sola Remisión $0 para ajuste comercial.`}
                        </span>
                    </div>

                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: isMixed ? '1fr 1fr' : '1fr',
                            gap: '12px',
                        }}
                    >
                        {isMixed && (
                            <div
                                style={{
                                    borderRadius: '12px',
                                    border: '1.5px solid #3B82F6',
                                    backgroundColor: '#EFF6FF',
                                    padding: '12px 14px',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1D4ED8', fontSize: '0.75rem', fontWeight: 800 }}>
                                    <Receipt size={15} />
                                    <span>PEDIDO FACTURADO (ACUERDO)</span>
                                </div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', marginTop: '4px' }}>
                                    {data.agreedOrderLabel || 'Pedido A'}
                                </div>
                                <div style={{ fontSize: '0.82rem', color: '#1E40AF', marginTop: '2px', fontWeight: 600 }}>
                                    {data.agreedItemsCount} producto(s) con tarifa del convenio
                                </div>
                            </div>
                        )}

                        <div
                            style={{
                                borderRadius: '12px',
                                border: '1.5px solid #F59E0B',
                                backgroundColor: '#FFFBEB',
                                padding: '12px 14px',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#B45309', fontSize: '0.75rem', fontWeight: 800 }}>
                                <FileText size={15} />
                                <span>REMISIÓN $0 (FUERA DE ACUERDO)</span>
                            </div>
                            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', marginTop: '4px' }}>
                                {data.offOrderLabel}
                            </div>
                            <div style={{ fontSize: '0.82rem', color: '#92400E', marginTop: '2px', fontWeight: 600 }}>
                                {data.offAgreementItems.length} producto(s) — No olvides despachar también esta remisión
                            </div>
                        </div>
                    </div>

                    {/* Listado de productos fuera de acuerdo */}
                    <div
                        style={{
                            borderRadius: '12px',
                            border: '1px solid #E2E8F0',
                            backgroundColor: '#F8FAFC',
                            padding: '12px 14px',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                color: '#334155',
                                marginBottom: '8px',
                                textTransform: 'uppercase',
                            }}
                        >
                            <Package size={14} />
                            <span>Productos enviados a Remisión $0 ({data.offOrderLabel})</span>
                        </div>
                        <div style={{ maxHeight: '160px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {data.offAgreementItems.map((it, idx) => (
                                <div
                                    key={`${it.accountingId || idx}-${it.name}`}
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #E2E8F0',
                                        borderRadius: '8px',
                                        padding: '6px 10px',
                                        fontSize: '0.84rem',
                                    }}
                                >
                                    <span style={{ color: '#0F172A', fontWeight: 600 }}>
                                        {it.accountingId ? `#${it.accountingId} ` : ''}
                                        {it.name}
                                    </span>
                                    <span style={{ color: '#92400E', fontWeight: 700, whiteSpace: 'nowrap', marginLeft: '10px' }}>
                                        {it.quantity} {it.unit || 'Kg'}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div
                    style={{
                        padding: '14px 22px',
                        backgroundColor: '#F8FAFC',
                        borderTop: '1px solid #E2E8F0',
                        display: 'flex',
                        justifyContent: 'flex-end',
                    }}
                >
                    <button
                        type="button"
                        onClick={onConfirm}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            backgroundColor: '#0F172A',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '10px',
                            padding: '10px 20px',
                            fontSize: '0.92rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <span>{confirmLabel}</span>
                        <ArrowRight size={16} />
                    </button>
                </div>
            </div>
        </div>
    );
}
