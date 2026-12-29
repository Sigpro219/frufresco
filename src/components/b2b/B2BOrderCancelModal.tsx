'use client';

import React, { useEffect, useState } from 'react';
import {
    AlertTriangle,
    ArrowLeft,
    Calendar,
    CheckCircle2,
    Edit3,
    Loader2,
    MessageCircle,
    PackageX,
    X,
} from 'lucide-react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import { formatBogotaDate } from '@/lib/dateUtils';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import type { B2BInvoiceListRow } from '@/lib/b2b/b2bInvoiceStatus';

type CancelReasonCategory = 'wrong_items' | 'date_change' | 'duplicate' | 'other';

interface B2BOrderCancelModalProps {
    order: B2BInvoiceListRow | null;
    clientId: string;
    branchId?: string;
    getAuthHeaders: () => Promise<Record<string, string>>;
    onClose: () => void;
    onSwitchToEdit: (order: B2BInvoiceListRow) => void | Promise<void>;
    onCancelledSuccess: (friendlyId: string) => void;
}

const REASON_OPTIONS: Array<{
    key: CancelReasonCategory;
    label: string;
    helper: string;
    suggestEdit?: boolean;
}> = [
    {
        key: 'wrong_items',
        label: 'Necesito cambiar cantidades o productos',
        helper: 'Puedes modificar este mismo pedido sin volver a armarlo desde cero.',
        suggestEdit: true,
    },
    {
        key: 'date_change',
        label: 'Cambié de fecha de entrega o ya no lo necesito',
        helper: 'También puedes ajustar solo la fecha de entrega en modo edición.',
        suggestEdit: true,
    },
    {
        key: 'duplicate',
        label: 'Pedido duplicado por error',
        helper: 'Anularemos este duplicado sin afectar tu pedido principal.',
    },
    {
        key: 'other',
        label: 'Otro motivo',
        helper: 'Cuéntanos brevemente qué pasó si deseas dejar nota.',
    },
];

export default function B2BOrderCancelModal({
    order,
    clientId,
    branchId,
    getAuthHeaders,
    onClose,
    onSwitchToEdit,
    onCancelledSuccess,
}: B2BOrderCancelModalProps) {
    const [step, setStep] = useState<1 | 2>(1);
    const [reasonCategory, setReasonCategory] = useState<CancelReasonCategory | null>(null);
    const [note, setNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [lockedConflict, setLockedConflict] = useState<string | null>(null);

    useEffect(() => {
        setStep(1);
        setReasonCategory(null);
        setNote('');
        setSubmitting(false);
        setErrorMsg(null);
        setLockedConflict(null);
    }, [order?.id]);

    if (!order) return null;

    const selectedOption = REASON_OPTIONS.find((r) => r.key === reasonCategory) || null;
    const formattedDate = formatBogotaDate(
        order.effective_date,
        { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
        order.effective_date
    );

    const handleContinueToConfirm = () => {
        setErrorMsg(null);
        if (!reasonCategory) {
            setErrorMsg('Selecciona un motivo para continuar.');
            return;
        }
        const trimmed = note.trim();
        if (reasonCategory === 'other' && trimmed.length >= 1 && trimmed.length < 8) {
            setErrorMsg('Si escribes un detalle adicional, debe tener al menos 8 caracteres.');
            return;
        }
        setStep(2);
    };

    const handleConfirmCancel = async () => {
        if (!reasonCategory) return;
        setSubmitting(true);
        setErrorMsg(null);
        try {
            const authHeaders = await getAuthHeaders();
            const res = await fetch(`/api/b2b/orders/${encodeURIComponent(order.id)}/cancel`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...authHeaders,
                },
                body: JSON.stringify({
                    clientId,
                    ...(branchId ? { branchId } : {}),
                    reasonCategory,
                    note: reasonCategory === 'other' ? note.trim() : '',
                    confirmed: true,
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.status === 409 || json.isLocked) {
                setLockedConflict(
                    json.error ||
                        `El pedido #${order.friendly_id} acaba de entrar a preparación y ya no se puede cancelar en línea.`
                );
                return;
            }
            if (!res.ok) {
                setErrorMsg(json.error || 'No fue posible cancelar el pedido.');
                return;
            }
            onCancelledSuccess(json.friendlyId || order.friendly_id);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error de conexión al cancelar el pedido.');
        } finally {
            setSubmitting(false);
        }
    };

    const waCancelUrl = `https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=${encodeURIComponent(
        `Hola equipo FruFresco, intenté cancelar el pedido #${order.friendly_id} (${formattedDate}) pero ya entró a preparación. ¿Me ayudan a gestionarlo?`
    )}`;

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="b2b-cancel-modal-title"
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.65)',
                backdropFilter: 'blur(6px)',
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
                    borderRadius: '20px',
                    width: '100%',
                    maxWidth: '500px',
                    maxHeight: '92dvh',
                    overflowY: 'auto',
                    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.28)',
                    border: '1px solid #E2E8F0',
                    position: 'relative',
                }}
            >
                <button
                    type="button"
                    aria-label="Cerrar"
                    onClick={onClose}
                    style={{
                        position: 'absolute',
                        top: '0.95rem',
                        right: '0.95rem',
                        width: '32px',
                        height: '32px',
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
                    <X size={16} />
                </button>

                <div style={{ padding: '1.35rem 1.5rem 1rem', borderBottom: '1px solid #E2E8F0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                            style={{
                                width: '40px',
                                height: '40px',
                                borderRadius: '12px',
                                backgroundColor: lockedConflict ? '#FEF3C7' : '#FEF2F2',
                                color: lockedConflict ? '#B45309' : '#991B1B',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}
                        >
                            {lockedConflict ? <AlertTriangle size={20} /> : <PackageX size={20} />}
                        </div>
                        <div>
                            <h2
                                id="b2b-cancel-modal-title"
                                style={{
                                    margin: 0,
                                    fontFamily: 'var(--font-outfit), sans-serif',
                                    fontSize: '1.15rem',
                                    fontWeight: 900,
                                    color: '#0F172A',
                                }}
                            >
                                {lockedConflict
                                    ? `Pedido #${order.friendly_id} en operación`
                                    : `Cancelar pedido #${order.friendly_id}`}
                            </h2>
                            <div style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <Calendar size={13} /> {formattedDate}
                                </span>
                                <span>·</span>
                                <span>${formatB2BPrice(order.net_total)}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <div style={{ padding: '1.2rem 1.5rem 1.4rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                    {lockedConflict ? (
                        <>
                            <div
                                style={{
                                    backgroundColor: '#FFFBEB',
                                    border: '1px solid #FCD34D',
                                    borderRadius: '12px',
                                    padding: '0.9rem 1rem',
                                    fontSize: '0.85rem',
                                    color: '#78350F',
                                    lineHeight: 1.5,
                                }}
                            >
                                {lockedConflict}
                            </div>
                            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                                <a
                                    href={waCancelUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        flex: 1,
                                        minHeight: '44px',
                                        padding: '0.6rem 1rem',
                                        borderRadius: '12px',
                                        backgroundColor: '#0D7A57',
                                        color: '#FFFFFF',
                                        fontWeight: 800,
                                        fontSize: '0.85rem',
                                        textDecoration: 'none',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '7px',
                                    }}
                                >
                                    <MessageCircle size={16} /> Hablar con Soporte B2B
                                </a>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    style={{
                                        minHeight: '44px',
                                        padding: '0.6rem 1rem',
                                        borderRadius: '12px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#F8FAFC',
                                        color: '#334155',
                                        fontWeight: 700,
                                        fontSize: '0.85rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    Cerrar
                                </button>
                            </div>
                        </>
                    ) : step === 1 ? (
                        <>
                            <p style={{ margin: 0, fontSize: '0.85rem', color: '#334155', fontWeight: 600 }}>
                                Cuéntanos por qué deseas cancelarlo:
                            </p>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                {REASON_OPTIONS.map((opt) => {
                                    const active = reasonCategory === opt.key;
                                    return (
                                        <button
                                            key={opt.key}
                                            type="button"
                                            onClick={() => {
                                                setReasonCategory(opt.key);
                                                setErrorMsg(null);
                                            }}
                                            style={{
                                                textAlign: 'left',
                                                padding: '0.75rem 0.9rem',
                                                borderRadius: '12px',
                                                border: active ? '1.5px solid #0D7A57' : '1px solid #E2E8F0',
                                                backgroundColor: active ? '#ECFDF5' : '#FFFFFF',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                            }}
                                        >
                                            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0F172A' }}>
                                                {opt.label}
                                            </div>
                                            <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px' }}>
                                                {opt.helper}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>

                            {selectedOption?.suggestEdit && (
                                <div
                                    style={{
                                        backgroundColor: '#EFF6FF',
                                        border: '1px solid #BFDBFE',
                                        borderRadius: '12px',
                                        padding: '0.75rem 0.9rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '0.6rem',
                                        flexWrap: 'wrap',
                                    }}
                                >
                                    <span style={{ fontSize: '0.79rem', color: '#1E3A8A', fontWeight: 600 }}>
                                        ¿Prefieres conservar el pedido y solo ajustarlo?
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onClose();
                                            void onSwitchToEdit(order);
                                        }}
                                        style={{
                                            padding: '0.4rem 0.75rem',
                                            borderRadius: '8px',
                                            border: '1px solid #2563EB',
                                            backgroundColor: '#FFFFFF',
                                            color: '#1D4ED8',
                                            fontWeight: 800,
                                            fontSize: '0.77rem',
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                        }}
                                    >
                                        <Edit3 size={13} /> Mejor modificar este pedido
                                    </button>
                                </div>
                            )}

                            {reasonCategory === 'other' && (
                                <div>
                                    <label
                                        htmlFor="b2b-cancel-note"
                                        style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}
                                    >
                                        Detalle adicional (opcional, mín. 8 caracteres si escribes)
                                    </label>
                                    <textarea
                                        id="b2b-cancel-note"
                                        value={note}
                                        maxLength={200}
                                        rows={2}
                                        onChange={(e) => setNote(e.target.value)}
                                        placeholder="Ej. El evento fue reprogramado para la próxima semana..."
                                        style={{
                                            width: '100%',
                                            borderRadius: '10px',
                                            border: '1px solid #CBD5E1',
                                            padding: '0.55rem 0.75rem',
                                            fontSize: '0.82rem',
                                            resize: 'vertical',
                                            outline: 'none',
                                        }}
                                    />
                                </div>
                            )}

                            {errorMsg && (
                                <div style={{ fontSize: '0.8rem', color: '#991B1B', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '10px', padding: '0.6rem 0.8rem', fontWeight: 700 }}>
                                    {errorMsg}
                                </div>
                            )}

                            <div style={{ display: 'flex', gap: '0.6rem', paddingTop: '0.25rem' }}>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    style={{
                                        flex: 1,
                                        minHeight: '44px',
                                        borderRadius: '12px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#F8FAFC',
                                        color: '#334155',
                                        fontWeight: 700,
                                        fontSize: '0.85rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    Volver
                                </button>
                                <button
                                    type="button"
                                    onClick={handleContinueToConfirm}
                                    style={{
                                        flex: 1.4,
                                        minHeight: '44px',
                                        borderRadius: '12px',
                                        border: 'none',
                                        backgroundColor: '#0F172A',
                                        color: '#FFFFFF',
                                        fontWeight: 800,
                                        fontSize: '0.85rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    Continuar
                                </button>
                            </div>
                        </>
                    ) : (
                        <>
                            <div
                                style={{
                                    backgroundColor: '#FEF2F2',
                                    border: '1px solid #FECACA',
                                    borderRadius: '14px',
                                    padding: '1rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.4rem',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '0.9rem', color: '#991B1B' }}>
                                    <CheckCircle2 size={18} /> Confirmación final de anulación
                                </div>
                                <p style={{ margin: 0, fontSize: '0.83rem', color: '#7F1D1D', lineHeight: 1.5 }}>
                                    El pedido <strong>#{order.friendly_id}</strong> ({order.items_count} ítems · ${formatB2BPrice(order.net_total)}) quedará anulado de inmediato.{' '}
                                    <strong>No se enviará a compras ni se facturará.</strong>
                                </p>
                            </div>

                            {errorMsg && (
                                <div style={{ fontSize: '0.8rem', color: '#991B1B', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '10px', padding: '0.6rem 0.8rem', fontWeight: 700 }}>
                                    {errorMsg}
                                </div>
                            )}

                            <div style={{ display: 'flex', gap: '0.6rem', paddingTop: '0.25rem' }}>
                                <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={() => setStep(1)}
                                    style={{
                                        flex: 1,
                                        minHeight: '44px',
                                        borderRadius: '12px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#F8FAFC',
                                        color: '#334155',
                                        fontWeight: 700,
                                        fontSize: '0.85rem',
                                        cursor: submitting ? 'not-allowed' : 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '5px',
                                    }}
                                >
                                    <ArrowLeft size={15} /> Atrás
                                </button>
                                <button
                                    type="button"
                                    disabled={submitting}
                                    onClick={handleConfirmCancel}
                                    style={{
                                        flex: 1.5,
                                        minHeight: '44px',
                                        borderRadius: '12px',
                                        border: 'none',
                                        backgroundColor: '#991B1B',
                                        color: '#FFFFFF',
                                        fontWeight: 900,
                                        fontSize: '0.86rem',
                                        cursor: submitting ? 'wait' : 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px',
                                    }}
                                >
                                    {submitting && <Loader2 size={15} className="animate-spin" />}
                                    <span>{submitting ? 'Cancelando...' : 'Confirmar cancelación'}</span>
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
