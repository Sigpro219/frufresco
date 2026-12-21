'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Clock, ShieldAlert, Calendar, Send, CheckCircle2, X, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';

export interface PostCutoffExceptionModalProps {
    isOpen: boolean;
    targetEntityType: string;
    targetEntityId?: string | null;
    targetSummary: string;
    startDate: string;
    formattedTime: string;
    onClose: () => void;
    onScheduleTomorrow: (tomorrowDate: string) => void;
    onProceedWithException: (exceptionId: string | null) => void;
}

export function PostCutoffExceptionModal({
    isOpen,
    targetEntityType,
    targetEntityId,
    targetSummary,
    startDate,
    formattedTime,
    onClose,
    onScheduleTomorrow,
    onProceedWithException,
}: PostCutoffExceptionModalProps) {
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [canBypassDirectly, setCanBypassDirectly] = useState(false);
    const [activeException, setActiveException] = useState<any | null>(null);
    const [pendingException, setPendingException] = useState<any | null>(null);
    const [reason, setReason] = useState('');
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [sentMsg, setSentMsg] = useState<string | null>(null);

    const checkStatus = useCallback(async () => {
        if (!isOpen) return;
        try {
            setLoading(true);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) {
                setCanBypassDirectly(false);
                setActiveException(null);
                setPendingException(null);
                setErrorMsg('Sesión expirada o no autenticada. Recarga la página e intenta de nuevo.');
                return;
            }

            const params = new URLSearchParams({
                check_active: 'true',
                rule_code: 'AGREEMENT_POST_1PM_CUTOFF',
            });
            if (targetEntityId) params.set('target_entity_id', targetEntityId);

            const res = await fetch(`/api/admin/governance/exceptions?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json?.error || 'Error verificando permisos especiales.');

            setCanBypassDirectly(Boolean(json.canBypassDirectly));
            setActiveException(json.activeException || null);
            setPendingException(json.pendingException || null);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error consultando permisos.');
        } finally {
            setLoading(false);
        }
    }, [isOpen, targetEntityId]);

    useEffect(() => {
        if (isOpen) {
            setReason('');
            setSentMsg(null);
            checkStatus();
        }
    }, [isOpen, checkStatus]);

    if (!isOpen) return null;

    const tomorrowStr = addBogotaDays(getBogotaDateString(), 1);

    const handleRequestException = async () => {
        if (reason.trim().length < 5) {
            setErrorMsg('Por favor explica brevemente el motivo (mínimo 5 caracteres).');
            return;
        }
        try {
            setSubmitting(true);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) {
                setErrorMsg('Sesión expirada o no autenticada. Recarga la página e intenta de nuevo.');
                return;
            }

            const res = await fetch('/api/admin/governance/exceptions/request', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    rule_code: 'AGREEMENT_POST_1PM_CUTOFF',
                    target_entity_type: targetEntityType,
                    target_entity_id: targetEntityId || null,
                    target_summary: targetSummary,
                    reason: reason.trim(),
                    impact_snapshot: {
                        start_date: startDate,
                        requested_at_cot: formattedTime,
                    },
                }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json?.error || 'No se pudo enviar la solicitud.');

            setPendingException(json.exception);
            setSentMsg('Solicitud enviada al Centro de Control y Gobernanza. Cuando sea aprobada, haz clic en "Verificar aprobación".');
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error enviando solicitud.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '20px',
                zIndex: 10000,
            }}
        >
            <div
                style={{
                    width: '100%',
                    maxWidth: '540px',
                    backgroundColor: '#FFFFFF',
                    borderRadius: THEME.radius.xl,
                    border: `1px solid ${THEME.colors.border}`,
                    boxShadow: THEME.shadow.lg,
                    padding: '22px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                            style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '10px',
                                backgroundColor: '#FEF2F2',
                                color: '#B91C1C',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}
                        >
                            <ShieldAlert size={20} />
                        </div>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: THEME.colors.textMain }}>
                                Horario de corte 1:00 p. m. superado
                            </h3>
                            <div style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                                Hora actual: {formattedTime} · Inicio elegido: {startDate}
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Cerrar"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: THEME.colors.textSecondary }}
                    >
                        <X size={20} />
                    </button>
                </div>

                <p style={{ margin: 0, fontSize: '0.86rem', color: THEME.colors.textMain, lineHeight: 1.5 }}>
                    Por regla operativa, después de la <strong>1:00 p. m.</strong> no se pueden activar acuerdos con vigencia para hoy ({startDate}), para proteger los pedidos y facturación del día en <strong>{targetSummary}</strong>.
                </p>

                {errorMsg && (
                    <div
                        style={{
                            padding: '10px 12px',
                            borderRadius: THEME.radius.md,
                            backgroundColor: '#FEF2F2',
                            border: '1px solid #FECACA',
                            color: '#B91C1C',
                            fontSize: '0.82rem',
                            fontWeight: 600,
                        }}
                    >
                        {errorMsg}
                    </div>
                )}

                {sentMsg && (
                    <div
                        style={{
                            padding: '10px 12px',
                            borderRadius: THEME.radius.md,
                            backgroundColor: '#ECFDF5',
                            border: '1px solid #A7F3D0',
                            color: '#065F46',
                            fontSize: '0.82rem',
                            fontWeight: 600,
                        }}
                    >
                        {sentMsg}
                    </div>
                )}

                {/* Opción recomendada */}
                <button
                    type="button"
                    onClick={() => onScheduleTomorrow(tomorrowStr)}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        width: '100%',
                        padding: '11px 16px',
                        borderRadius: THEME.radius.md,
                        border: 'none',
                        backgroundColor: THEME.colors.primary,
                        color: '#FFFFFF',
                        fontWeight: 800,
                        fontSize: '0.88rem',
                        cursor: 'pointer',
                    }}
                >
                    <Calendar size={16} />
                    Programar inicio para mañana ({tomorrowStr})
                </button>

                {/* Opción excepcional */}
                <div
                    style={{
                        borderTop: `1px solid ${THEME.colors.border}`,
                        paddingTop: '12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                    }}
                >
                    {loading ? (
                        <div style={{ fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                            Verificando permisos especiales...
                        </div>
                    ) : canBypassDirectly ? (
                        <button
                            type="button"
                            onClick={() => onProceedWithException(null)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                padding: '9px 14px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.primary}`,
                                backgroundColor: '#ECFDF5',
                                color: '#065F46',
                                fontWeight: 700,
                                fontSize: '0.84rem',
                                cursor: 'pointer',
                            }}
                        >
                            <CheckCircle2 size={16} />
                            Activar hoy con autoridad de Gobernanza
                        </button>
                    ) : activeException ? (
                        <button
                            type="button"
                            onClick={() => onProceedWithException(activeException.id)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                                padding: '10px 14px',
                                borderRadius: THEME.radius.md,
                                border: '1px solid #059669',
                                backgroundColor: '#ECFDF5',
                                color: '#065F46',
                                fontWeight: 800,
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                            }}
                        >
                            <CheckCircle2 size={16} />
                            Activar usando permiso especial aprobado
                        </button>
                    ) : pendingException ? (
                        <div
                            style={{
                                padding: '12px',
                                borderRadius: THEME.radius.md,
                                backgroundColor: '#FFFBEB',
                                border: '1px solid #FDE68A',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                            }}
                        >
                            <div style={{ fontSize: '0.82rem', color: '#92400E', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Clock size={16} />
                                <span>Solicitud enviada. Esperando aprobación de Gobernanza.</span>
                            </div>
                            <button
                                type="button"
                                onClick={checkStatus}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '6px 10px',
                                    borderRadius: THEME.radius.sm,
                                    border: '1px solid #D97706',
                                    backgroundColor: '#FFFFFF',
                                    color: '#92400E',
                                    fontSize: '0.76rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    flexShrink: 0,
                                }}
                            >
                                <RefreshCw size={13} />
                                Verificar
                            </button>
                        </div>
                    ) : (
                        <>
                            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: THEME.colors.textMain }}>
                                ¿Es urgente activarlo hoy? Solicita un permiso especial:
                            </div>
                            <textarea
                                rows={2}
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="Explica brevemente por qué debe regir desde hoy (ej. Cliente nuevo solicita despacho hoy mismo)..."
                                style={{
                                    width: '100%',
                                    padding: '9px 12px',
                                    borderRadius: THEME.radius.md,
                                    border: `1px solid ${THEME.colors.borderActive}`,
                                    fontSize: '0.83rem',
                                    resize: 'vertical',
                                }}
                            />
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={handleRequestException}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                    padding: '9px 14px',
                                    borderRadius: THEME.radius.md,
                                    border: `1px solid ${THEME.colors.borderActive}`,
                                    backgroundColor: '#FFFFFF',
                                    color: THEME.colors.textMain,
                                    fontWeight: 700,
                                    fontSize: '0.83rem',
                                    cursor: 'pointer',
                                }}
                            >
                                <Send size={15} />
                                {submitting ? 'Enviando solicitud...' : 'Solicitar permiso especial a Gobernanza'}
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
