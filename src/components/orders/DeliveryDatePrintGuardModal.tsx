'use client';

import React, { useState } from 'react';
import { AlertTriangle, Calendar, Loader2, Printer, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatShortDeliveryDateLabel } from '@/lib/orders/deliveryDatePrintGuard';

export interface DeliveryDatePrintGuardOrder {
    id: string;
    sequence_id?: number | string | null;
    delivery_date?: string | null;
    clientName?: string | null;
}

interface DeliveryDatePrintGuardModalProps {
    order: DeliveryDatePrintGuardOrder | null;
    onClose: () => void;
    onDeliveryDateUpdated?: (orderId: string, newDate: string) => void;
}

export default function DeliveryDatePrintGuardModal({
    order,
    onClose,
    onDeliveryDateUpdated,
}: DeliveryDatePrintGuardModalProps) {
    const [updating, setUpdating] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    if (!order) return null;

    const todayBogota = getBogotaDateString();
    const todayLabel = formatShortDeliveryDateLabel(todayBogota) || todayBogota;
    const currentLabel = formatShortDeliveryDateLabel(order.delivery_date) || String(order.delivery_date || '');
    const orderDisplay = order.sequence_id ? `#${order.sequence_id}` : order.id.slice(0, 8);
    const printUrl = `/admin/orders/contingency-print?mode=remissions&orderIds=${order.id}`;

    const handleKeepDateAndPrint = () => {
        setErrorMsg(null);
        window.open(printUrl, '_blank', 'noopener,noreferrer');
        onClose();
    };

    const handleChangeToTodayAndPrint = async () => {
        const popupWin = window.open('about:blank', '_blank');
        if (popupWin) {
            popupWin.opener = null;
        }
        setUpdating(true);
        setErrorMsg(null);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/orders/update', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                },
                body: JSON.stringify({
                    orderId: order.id,
                    updates: { delivery_date: todayBogota },
                    auditLog: {
                        action: 'delivery_date_print_ratification',
                        old_data: { delivery_date: order.delivery_date || null },
                        new_data: { delivery_date: todayBogota },
                    },
                }),
            });
            const data: { success?: boolean; error?: string } = await res.json().catch(() => ({}));
            if (!res.ok || !data?.success) {
                throw new Error(data?.error || `No se pudo actualizar la fecha (${res.status})`);
            }
            onDeliveryDateUpdated?.(order.id, todayBogota);
            if (popupWin && !popupWin.closed) {
                popupWin.location.href = printUrl;
            } else {
                window.location.assign(printUrl);
            }
            onClose();
        } catch (err: unknown) {
            if (popupWin && !popupWin.closed) {
                popupWin.close();
            }
            setErrorMsg(err instanceof Error ? err.message : 'Error al actualizar la fecha de entrega.');
        } finally {
            setUpdating(false);
        }
    };

    return (
        <div
            onClick={() => { if (!updating) onClose(); }}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.55)',
                backdropFilter: 'blur(2px)',
                zIndex: 9999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '16px',
                    maxWidth: '480px',
                    width: '100%',
                    padding: '22px',
                    boxShadow: '0 20px 50px rgba(15, 23, 42, 0.28)',
                    border: '1px solid #FDE68A',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                            width: '38px',
                            height: '38px',
                            borderRadius: '10px',
                            backgroundColor: '#FEF3C7',
                            color: '#D97706',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                        }}>
                            <AlertTriangle size={20} strokeWidth={2.4} />
                        </div>
                        <div>
                            <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#B45309', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Ratificación de Fecha de Entrega
                            </div>
                            <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 900, color: '#0F172A' }}>
                                Pedido {orderDisplay}{order.clientName ? ` · ${order.clientName}` : ''}
                            </h3>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={updating}
                        aria-label="Cerrar"
                        style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#64748B',
                            cursor: updating ? 'not-allowed' : 'pointer',
                            padding: '4px',
                            borderRadius: '6px',
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div style={{
                    marginTop: '14px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    backgroundColor: '#FFFBEB',
                    border: '1px solid #FDE68A',
                    fontSize: '0.84rem',
                    lineHeight: 1.45,
                    color: '#78350F',
                }}>
                    Este pedido tiene fecha de entrega programada para{' '}
                    <strong style={{ color: '#92400E' }}>{currentLabel}</strong>.
                    Si se va a despachar hoy{' '}
                    <strong style={{ color: '#065F46' }}>{todayLabel}</strong>, actualiza la fecha para que entre correctamente en{' '}
                    <strong>Adicionales de hoy</strong> y no quede duplicado en el balance futuro.
                </div>

                {errorMsg && (
                    <div style={{
                        marginTop: '10px',
                        padding: '9px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#B91C1C',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                    }}>
                        {errorMsg}
                    </div>
                )}

                <div style={{ marginTop: '18px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <button
                        type="button"
                        onClick={handleChangeToTodayAndPrint}
                        disabled={updating}
                        style={{
                            width: '100%',
                            padding: '10px 14px',
                            borderRadius: '10px',
                            border: 'none',
                            backgroundColor: '#059669',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.86rem',
                            cursor: updating ? 'wait' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            opacity: updating ? 0.75 : 1,
                        }}
                    >
                        {updating ? <Loader2 size={16} className="animate-spin" /> : <Calendar size={16} />}
                        <span>{updating ? 'Actualizando fecha...' : `Cambiar entrega a HOY (${todayLabel}) e imprimir`}</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleKeepDateAndPrint}
                        disabled={updating}
                        style={{
                            width: '100%',
                            padding: '9px 14px',
                            borderRadius: '10px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#F8FAFC',
                            color: '#334155',
                            fontWeight: 800,
                            fontSize: '0.84rem',
                            cursor: updating ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                        }}
                    >
                        <Printer size={15} />
                        <span>Mantener {currentLabel} e imprimir</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
