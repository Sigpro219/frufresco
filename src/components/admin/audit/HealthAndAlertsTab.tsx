'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
    Activity,
    CheckCircle2,
    AlertTriangle,
    XCircle,
    RefreshCw,
    HelpCircle,
    ChevronDown,
    ChevronUp,
    Clock,
    Check,
    Eye,
    Bot,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import type { IntegrationHealthCard } from '@/app/api/admin/governance/health/route';
import type { GroupedIncidentItem } from '@/app/api/admin/governance/incidents/route';
import { GovernanceTooltip } from './GovernanceTooltip';

interface HealthAndAlertsTabProps {
    canManageGovernance: boolean;
    onInvestigate?: (prompt: string) => void;
}

export function HealthAndAlertsTab({ canManageGovernance, onInvestigate }: HealthAndAlertsTabProps) {
    const [cards, setCards] = useState<IntegrationHealthCard[]>([]);
    const [incidents, setIncidents] = useState<GroupedIncidentItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [testingAi, setTestingAi] = useState(false);
    const [includeResolved, setIncludeResolved] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [updatingId, setUpdatingId] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const fetchAll = useCallback(async () => {
        try {
            setLoading(true);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return;

            const [healthRes, incRes] = await Promise.all([
                fetch('/api/admin/governance/health', {
                    headers: { Authorization: `Bearer ${token}` },
                }),
                fetch(`/api/admin/governance/incidents?includeResolved=${includeResolved ? 'true' : 'false'}`, {
                    headers: { Authorization: `Bearer ${token}` },
                }),
            ]);

            const [healthJson, incJson] = await Promise.all([healthRes.json(), incRes.json()]);
            if (!healthRes.ok) throw new Error(healthJson?.error || 'Error cargando semáforo de salud.');
            if (!incRes.ok) throw new Error(incJson?.error || 'Error cargando alertas.');

            setCards(Array.isArray(healthJson.cards) ? healthJson.cards : []);
            setIncidents(Array.isArray(incJson.incidents) ? incJson.incidents : []);
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error cargando salud y alertas.');
        } finally {
            setLoading(false);
        }
    }, [includeResolved]);

    useEffect(() => {
        fetchAll();
    }, [fetchAll]);

    const handleManualTestAi = async () => {
        try {
            setTestingAi(true);
            const res = await fetch('/api/ai/health?refresh=true');
            const body = await res.json();
            const mappedLight =
                body?.status === 'healthy' ? 'green' : body?.status === 'degraded' ? 'amber' : 'red';
            setCards((prev) =>
                prev.map((c) =>
                    c.key === 'ai'
                        ? {
                              ...c,
                              light: mappedLight,
                              statusText:
                                  mappedLight === 'green'
                                      ? 'Disponible'
                                      : mappedLight === 'amber'
                                      ? 'Con respaldo activo'
                                      : 'Interrupción temporal',
                              detailText:
                                  mappedLight === 'green'
                                      ? `Prueba manual exitosa (${body.latencyMs ?? 0} ms).`
                                      : body?.message || 'No respondió en la prueba manual.',
                              lastCheckedAt: body?.timestamp || new Date().toISOString(),
                          }
                        : c
                )
            );
        } catch {
            // Keep existing state if request fails
        } finally {
            setTestingAi(false);
        }
    };

    const handleUpdateIncidentStatus = async (
        incidentId: string,
        nextStatus: 'acknowledged' | 'resolved'
    ) => {
        if (!canManageGovernance) return;
        try {
            setUpdatingId(incidentId);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return;

            const res = await fetch(`/api/admin/governance/incidents/${incidentId}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ status: nextStatus, applyToGroup: true }),
            });
            if (!res.ok) {
                const j = await res.json().catch(() => ({}));
                throw new Error(j?.error || 'No se pudo actualizar la alerta.');
            }
            await fetchAll();
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error actualizando alerta.');
        } finally {
            setUpdatingId(null);
        }
    };

    const lightStyles = (light: IntegrationHealthCard['light']) => {
        if (light === 'green') {
            return { bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46', icon: <CheckCircle2 size={18} color="#059669" /> };
        }
        if (light === 'amber') {
            return { bg: '#FFFBEB', border: '#FDE68A', text: '#92400E', icon: <AlertTriangle size={18} color="#D97706" /> };
        }
        if (light === 'red') {
            return { bg: '#FEF2F2', border: '#FECACA', text: '#991B1B', icon: <XCircle size={18} color="#DC2626" /> };
        }
        return { bg: '#F8FAFC', border: '#E2E8F0', text: '#475569', icon: <Clock size={18} color="#64748B" /> };
    };

    const categoryBadge = (inc: GroupedIncidentItem) => {
        if (inc.category === 'system_bug') {
            return { bg: '#FEF2F2', color: '#B91C1C', border: '#FECACA' };
        }
        if (inc.category === 'external_service') {
            return { bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' };
        }
        return { bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' };
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {/* Micro-guía */}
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
                        Este tablero revisa en modo lectura si los 5 motores principales de FruFresco están saludables y agrupa cualquier alerta ocurrida en lenguaje cotidiano. Si alguna luz está en rojo, aquí ves qué pasó y el código de caso (GF-XXXX) por si necesitas reportarlo a desarrollo.
                    </p>
                )}
            </div>

            {/* Header + refresh */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Activity size={18} color={THEME.colors.primary} />
                    <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: THEME.colors.textMain }}>
                        Semáforo de Salud Operativa
                    </h2>
                    <GovernanceTooltip text="Cada tarjeta muestra el último estado conocido de los servicios del sistema sin interrumpir ni recargar la operación." />
                </div>
                <button
                    type="button"
                    onClick={fetchAll}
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
                    Actualizar tablero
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

            {/* 5 Tarjetas del Semáforo */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '12px',
                }}
            >
                {cards.map((card) => {
                    const st = lightStyles(card.light);
                    return (
                        <div
                            key={card.key}
                            style={{
                                backgroundColor: THEME.colors.surface,
                                border: `1px solid ${st.border}`,
                                borderRadius: THEME.radius.lg,
                                padding: '16px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '10px',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                <span style={{ fontSize: '0.88rem', fontWeight: 800, color: THEME.colors.textMain }}>
                                    {card.title}
                                </span>
                                <GovernanceTooltip text={card.tooltip} />
                            </div>

                            <div
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    padding: '6px 10px',
                                    borderRadius: THEME.radius.md,
                                    backgroundColor: st.bg,
                                    color: st.text,
                                    fontWeight: 700,
                                    fontSize: '0.84rem',
                                    alignSelf: 'flex-start',
                                }}
                            >
                                {st.icon}
                                {card.statusText}
                            </div>

                            <p style={{ margin: 0, fontSize: '0.81rem', color: THEME.colors.textSecondary, lineHeight: 1.45 }}>
                                {card.detailText}
                            </p>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', gap: '8px' }}>
                                <span style={{ fontSize: '0.73rem', color: THEME.colors.textSecondary }}>
                                    {card.lastCheckedAt
                                        ? `Último dato: ${formatBogotaDate(card.lastCheckedAt, {
                                              day: '2-digit',
                                              month: 'short',
                                              hour: '2-digit',
                                              minute: '2-digit',
                                          })}`
                                        : 'Sin marca reciente'}
                                </span>

                                {card.canManualTest && (
                                    <button
                                        type="button"
                                        onClick={handleManualTestAi}
                                        disabled={testingAi}
                                        style={{
                                            padding: '5px 10px',
                                            borderRadius: THEME.radius.sm,
                                            border: `1px solid ${THEME.colors.borderActive}`,
                                            backgroundColor: '#FFFFFF',
                                            color: THEME.colors.textMain,
                                            fontSize: '0.75rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {testingAi ? 'Probando...' : 'Probar conexión ahora'}
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Bandeja de Alertas Agrupadas */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '18px',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '10px',
                        marginBottom: '14px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: THEME.colors.textMain }}>
                            Bandeja de Alertas Detectadas
                        </h3>
                        <GovernanceTooltip text="Agrupa fallos repetidos en una sola tarjeta con su código de caso (GF-XXXX) para que no veas mensajes técnicos ni listas interminables." />
                    </div>

                    <label
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            fontSize: '0.82rem',
                            color: THEME.colors.textSecondary,
                            cursor: 'pointer',
                            fontWeight: 600,
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={includeResolved}
                            onChange={(e) => setIncludeResolved(e.target.checked)}
                        />
                        Mostrar alertas ya resueltas
                    </label>
                </div>

                {incidents.length === 0 ? (
                    <div
                        style={{
                            padding: '28px',
                            textAlign: 'center',
                            backgroundColor: '#F0FDF4',
                            border: '1px solid #BBF7D0',
                            borderRadius: THEME.radius.md,
                            color: '#166534',
                        }}
                    >
                        <CheckCircle2 size={24} style={{ margin: '0 auto 8px auto', display: 'block' }} />
                        <div style={{ fontWeight: 800, fontSize: '0.95rem' }}>
                            Sin alertas pendientes en este momento
                        </div>
                        <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                            La operación no registra fallos abiertos que requieran intervención.
                        </div>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {incidents.map((inc) => {
                            const badge = categoryBadge(inc);
                            return (
                                <div
                                    key={inc.fingerprint}
                                    style={{
                                        border: `1px solid ${THEME.colors.border}`,
                                        borderRadius: THEME.radius.md,
                                        padding: '14px 16px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '8px',
                                    }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <span
                                                style={{
                                                    padding: '3px 9px',
                                                    borderRadius: '9999px',
                                                    backgroundColor: badge.bg,
                                                    color: badge.color,
                                                    border: `1px solid ${badge.border}`,
                                                    fontSize: '0.74rem',
                                                    fontWeight: 800,
                                                }}
                                            >
                                                {inc.categoryLabel}
                                            </span>
                                            <span style={{ fontSize: '0.78rem', fontWeight: 800, color: THEME.colors.textMain }}>
                                                Código de caso: {inc.traceCode}
                                            </span>
                                            <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                                Área: {inc.moduleLabel} · {inc.occurrences} vez/veces
                                            </span>
                                        </div>

                                        <span style={{ fontSize: '0.76rem', color: THEME.colors.textSecondary }}>
                                            Última vez:{' '}
                                            {formatBogotaDate(inc.lastSeenAt, {
                                                day: '2-digit',
                                                month: 'short',
                                                hour: '2-digit',
                                                minute: '2-digit',
                                            })}
                                        </span>
                                    </div>

                                    <div style={{ fontWeight: 800, fontSize: '0.9rem', color: THEME.colors.textMain }}>
                                        {inc.humanTitle}
                                    </div>
                                    <p style={{ margin: 0, fontSize: '0.82rem', color: THEME.colors.textSecondary, lineHeight: 1.45 }}>
                                        {inc.humanExplanation}
                                    </p>
                                    <div style={{ fontSize: '0.81rem', color: THEME.colors.textMain, fontWeight: 600 }}>
                                        Qué hacer: {inc.suggestedAction}
                                    </div>

                                    {canManageGovernance && (inc.status !== 'resolved' || onInvestigate) && (
                                        <div style={{ display: 'flex', gap: '8px', marginTop: '4px', flexWrap: 'wrap' }}>
                                            {onInvestigate && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        onInvestigate(
                                                            `Investiga el código de caso ${inc.traceCode} en el área ${inc.moduleLabel}: ${inc.humanTitle}`
                                                        )
                                                    }
                                                    title="Abrir el Asistente de Investigación para analizar esta alerta"
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        padding: '6px 12px',
                                                        borderRadius: THEME.radius.sm,
                                                        border: `1px solid ${THEME.colors.primary}`,
                                                        backgroundColor: THEME.colors.primaryLight,
                                                        color: THEME.colors.primary,
                                                        fontSize: '0.78rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Bot size={14} />
                                                    Investigar
                                                </button>
                                            )}
                                            {inc.status !== 'resolved' && inc.status === 'open' && (
                                                <button
                                                    type="button"
                                                    disabled={updatingId === inc.id}
                                                    onClick={() => handleUpdateIncidentStatus(inc.id, 'acknowledged')}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        padding: '6px 12px',
                                                        borderRadius: THEME.radius.sm,
                                                        border: `1px solid ${THEME.colors.borderActive}`,
                                                        backgroundColor: '#FFFFFF',
                                                        color: THEME.colors.textMain,
                                                        fontSize: '0.78rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Eye size={14} />
                                                    Marcar en revisión
                                                </button>
                                            )}
                                            {inc.status !== 'resolved' && (
                                                <button
                                                    type="button"
                                                    disabled={updatingId === inc.id}
                                                    onClick={() => handleUpdateIncidentStatus(inc.id, 'resolved')}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        padding: '6px 12px',
                                                        borderRadius: THEME.radius.sm,
                                                        border: 'none',
                                                        backgroundColor: THEME.colors.primary,
                                                        color: '#FFFFFF',
                                                        fontSize: '0.78rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Check size={14} />
                                                    Marcar resuelto
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
