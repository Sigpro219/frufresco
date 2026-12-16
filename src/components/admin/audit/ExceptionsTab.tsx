'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
    KeyRound,
    HelpCircle,
    ChevronDown,
    ChevronUp,
    RefreshCw,
    CheckCircle2,
    XCircle,
    Clock,
    Check,
    X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import { GovernanceTooltip } from './GovernanceTooltip';

interface SystemExceptionRow {
    id: string;
    created_at: string;
    rule_code: string;
    requester_id: string;
    requester_name: string;
    target_entity_type: string;
    target_entity_id: string | null;
    target_summary: string;
    reason: string;
    status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
    scope_type: 'single_use' | 'time_window';
    expires_at: string | null;
    reviewed_by_name: string | null;
    reviewed_at: string | null;
    review_note: string | null;
    consumed_at: string | null;
}

const RULE_LABELS: Record<string, string> = {
    AGREEMENT_POST_1PM_CUTOFF: 'Acuerdo comercial después de la 1:00 p. m.',
};

const STATUS_LABELS: Record<string, { label: string; bg: string; color: string; border: string }> = {
    pending: { label: 'Pendiente de aprobación', bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' },
    approved: { label: 'Aprobado y vigente', bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0' },
    consumed: { label: 'Ya utilizado', bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' },
    expired: { label: 'Vencido', bg: '#F8FAFC', color: '#475569', border: '#E2E8F0' },
    rejected: { label: 'Rechazado', bg: '#FEF2F2', color: '#B91C1C', border: '#FECACA' },
};

export function ExceptionsTab() {
    const [exceptions, setExceptions] = useState<SystemExceptionRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'consumed' | 'rejected'>('pending');
    const [showGuide, setShowGuide] = useState(false);
    const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
    const [processingId, setProcessingId] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const fetchExceptions = useCallback(async () => {
        try {
            setLoading(true);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return;

            const params = new URLSearchParams();
            if (statusFilter !== 'all') params.set('status', statusFilter);

            const res = await fetch(`/api/admin/governance/exceptions?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json?.error || 'Error consultando permisos especiales.');
            setExceptions(Array.isArray(json.exceptions) ? json.exceptions : []);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error cargando solicitudes.');
        } finally {
            setLoading(false);
        }
    }, [statusFilter]);

    useEffect(() => {
        fetchExceptions();
    }, [fetchExceptions]);

    const handleReview = async (
        id: string,
        decision: 'approve' | 'reject',
        scopeType: 'single_use' | 'time_window' = 'single_use'
    ) => {
        try {
            setProcessingId(id);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return;

            const res = await fetch(`/api/admin/governance/exceptions/${id}/review`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    decision,
                    scope_type: scopeType,
                    window_minutes: 30,
                    review_note: reviewNotes[id] || undefined,
                }),
            });
            const json = await res.json();
            if (!res.ok) throw new Error(json?.error || 'No se pudo guardar la decisión.');
            await fetchExceptions();
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error procesando solicitud.');
        } finally {
            setProcessingId(null);
        }
    };

    const scopeHumanLabel = (scope: SystemExceptionRow['scope_type']) =>
        scope === 'time_window' ? 'Permiso temporal (30 min)' : 'Permiso para 1 sola operación';

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Micro-guía plegable */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '12px 16px',
                }}
            >
                <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        color: THEME.colors.textMain,
                        fontWeight: 700,
                        fontSize: '0.88rem',
                    }}
                >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        <HelpCircle size={16} color={THEME.colors.primary} />
                        ¿Para qué sirve esta pestaña?
                    </span>
                    {showGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {showGuide && (
                    <p
                        style={{
                            margin: '10px 0 0 0',
                            fontSize: '0.84rem',
                            color: THEME.colors.textSecondary,
                            lineHeight: 1.55,
                        }}
                    >
                        Cuando el equipo comercial intenta activar un acuerdo para el mismo día después de la 1:00 p. m., el sistema lo detiene por seguridad. Desde aquí puedes aprobar un permiso excepcional para una sola operación o por 30 minutos, dejando registro de quién lo pidió y por qué.
                    </p>
                )}
            </div>

            {/* Filtros */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '14px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                }}
            >
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <KeyRound size={17} color={THEME.colors.primary} />
                    {[
                        { id: 'pending', label: 'Pendientes' },
                        { id: 'approved', label: 'Aprobados' },
                        { id: 'consumed', label: 'Usados' },
                        { id: 'rejected', label: 'Rechazados' },
                        { id: 'all', label: 'Todos' },
                    ].map((opt) => {
                        const active = statusFilter === opt.id;
                        return (
                            <button
                                key={opt.id}
                                type="button"
                                onClick={() => setStatusFilter(opt.id as any)}
                                style={{
                                    padding: '7px 14px',
                                    borderRadius: THEME.radius.md,
                                    border: `1px solid ${active ? THEME.colors.primary : THEME.colors.borderActive}`,
                                    backgroundColor: active ? THEME.colors.primary : '#FFFFFF',
                                    color: active ? '#FFFFFF' : THEME.colors.textMain,
                                    fontSize: '0.82rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                }}
                            >
                                {opt.label}
                            </button>
                        );
                    })}
                    <GovernanceTooltip text="Filtra las solicitudes según si están esperando tu respuesta, ya aprobadas, usadas o rechazadas." />
                </div>

                <button
                    type="button"
                    onClick={fetchExceptions}
                    disabled={loading}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 14px',
                        borderRadius: THEME.radius.md,
                        border: `1px solid ${THEME.colors.borderActive}`,
                        backgroundColor: '#FFFFFF',
                        color: THEME.colors.textMain,
                        fontSize: '0.84rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                    }}
                >
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                    Actualizar
                </button>
            </div>

            {errorMsg && (
                <div
                    style={{
                        padding: '12px 16px',
                        borderRadius: THEME.radius.md,
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#B91C1C',
                        fontSize: '0.86rem',
                        fontWeight: 600,
                    }}
                >
                    {errorMsg}
                </div>
            )}

            {/* Lista de Solicitudes */}
            {loading && exceptions.length === 0 ? (
                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.lg,
                        padding: '32px',
                        textAlign: 'center',
                        color: THEME.colors.textSecondary,
                    }}
                >
                    Cargando solicitudes de permisos especiales...
                </div>
            ) : exceptions.length === 0 ? (
                <div
                    style={{
                        backgroundColor: '#F0FDF4',
                        border: '1px solid #BBF7D0',
                        borderRadius: THEME.radius.lg,
                        padding: '28px',
                        textAlign: 'center',
                        color: '#166534',
                    }}
                >
                    <CheckCircle2 size={24} style={{ margin: '0 auto 8px auto', display: 'block' }} />
                    <div style={{ fontWeight: 800, fontSize: '0.95rem' }}>
                        {statusFilter === 'pending'
                            ? 'No hay solicitudes pendientes por aprobar'
                            : 'No hay solicitudes en este estado'}
                    </div>
                    <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                        Todo el equipo está operando dentro de los horarios establecidos.
                    </div>
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {exceptions.map((ex) => {
                        const badge = STATUS_LABELS[ex.status] || STATUS_LABELS.pending;
                        return (
                            <div
                                key={ex.id}
                                style={{
                                    backgroundColor: THEME.colors.surface,
                                    border: `1px solid ${THEME.colors.border}`,
                                    borderRadius: THEME.radius.lg,
                                    padding: '18px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '10px',
                                }}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <span
                                            style={{
                                                padding: '4px 10px',
                                                borderRadius: '9999px',
                                                backgroundColor: badge.bg,
                                                color: badge.color,
                                                border: `1px solid ${badge.border}`,
                                                fontSize: '0.75rem',
                                                fontWeight: 800,
                                            }}
                                        >
                                            {badge.label}
                                        </span>
                                        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: THEME.colors.textMain }}>
                                            {RULE_LABELS[ex.rule_code] || ex.rule_code}
                                        </span>
                                    </div>
                                    <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                        Solicitado:{' '}
                                        {formatBogotaDate(ex.created_at, {
                                            day: '2-digit',
                                            month: 'short',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                        })}
                                    </span>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px', fontSize: '0.84rem' }}>
                                    <div>
                                        <span style={{ color: THEME.colors.textSecondary, fontWeight: 600 }}>Solicitante: </span>
                                        <strong style={{ color: THEME.colors.textMain }}>{ex.requester_name}</strong>
                                    </div>
                                    <div>
                                        <span style={{ color: THEME.colors.textSecondary, fontWeight: 600 }}>Cliente o acuerdo: </span>
                                        <strong style={{ color: THEME.colors.textMain }}>{ex.target_summary}</strong>
                                    </div>
                                    <div>
                                        <span style={{ color: THEME.colors.textSecondary, fontWeight: 600 }}>Tipo de permiso: </span>
                                        <strong style={{ color: THEME.colors.textMain }}>{scopeHumanLabel(ex.scope_type)}</strong>
                                    </div>
                                </div>

                                <div
                                    style={{
                                        padding: '10px 12px',
                                        backgroundColor: '#F8FAFC',
                                        borderRadius: THEME.radius.md,
                                        border: `1px solid ${THEME.colors.border}`,
                                        fontSize: '0.84rem',
                                        color: THEME.colors.textMain,
                                    }}
                                >
                                    <strong>Motivo indicado:</strong> {ex.reason}
                                </div>

                                {ex.status === 'pending' && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
                                        <input
                                            type="text"
                                            value={reviewNotes[ex.id] || ''}
                                            onChange={(e) =>
                                                setReviewNotes((prev) => ({ ...prev, [ex.id]: e.target.value }))
                                            }
                                            placeholder="Nota opcional para el equipo comercial (ej. Autorizado por gerencia)"
                                            style={{
                                                width: '100%',
                                                padding: '8px 12px',
                                                borderRadius: THEME.radius.md,
                                                border: `1px solid ${THEME.colors.borderActive}`,
                                                fontSize: '0.83rem',
                                            }}
                                        />
                                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    disabled={processingId === ex.id}
                                                    onClick={() => handleReview(ex.id, 'approve', 'single_use')}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        padding: '8px 14px',
                                                        borderRadius: THEME.radius.md,
                                                        border: 'none',
                                                        backgroundColor: THEME.colors.primary,
                                                        color: '#FFFFFF',
                                                        fontSize: '0.82rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Check size={15} />
                                                    Aprobar para 1 sola operación
                                                </button>
                                                <GovernanceTooltip text="Autoriza únicamente esta activación específica. En cuanto el comercial la ejecute, el permiso se cierra automáticamente." />
                                            </div>

                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    disabled={processingId === ex.id}
                                                    onClick={() => handleReview(ex.id, 'approve', 'time_window')}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        padding: '8px 14px',
                                                        borderRadius: THEME.radius.md,
                                                        border: `1px solid ${THEME.colors.primary}`,
                                                        backgroundColor: '#FFFFFF',
                                                        color: THEME.colors.primary,
                                                        fontSize: '0.82rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Clock size={15} />
                                                    Aprobar por 30 minutos
                                                </button>
                                                <GovernanceTooltip text="Permite al solicitante activar el acuerdo durante los próximos 30 minutos antes de cerrarse." />
                                            </div>

                                            <button
                                                type="button"
                                                disabled={processingId === ex.id}
                                                onClick={() => handleReview(ex.id, 'reject', 'single_use')}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    padding: '8px 14px',
                                                    borderRadius: THEME.radius.md,
                                                    border: '1px solid #FECACA',
                                                    backgroundColor: '#FEF2F2',
                                                    color: '#B91C1C',
                                                    fontSize: '0.82rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <X size={15} />
                                                Rechazar
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {ex.status !== 'pending' && ex.reviewed_by_name && (
                                    <div style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                        Revisado por <strong>{ex.reviewed_by_name}</strong>
                                        {ex.review_note ? ` · Nota: "${ex.review_note}"` : ''}
                                        {ex.expires_at
                                            ? ` · Vigencia hasta: ${formatBogotaDate(ex.expires_at, {
                                                  day: '2-digit',
                                                  month: 'short',
                                                  hour: '2-digit',
                                                  minute: '2-digit',
                                              })}`
                                            : ''}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
