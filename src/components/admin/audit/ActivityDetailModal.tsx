'use client';

import React from 'react';
import { X, ArrowRight, Bot } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import type { TranslatedAuditEvent } from '@/lib/audit/governanceEngine';

interface ActivityDetailModalProps {
    event: TranslatedAuditEvent;
    canManageGovernance: boolean;
    priorityBadge: React.ReactNode;
    onClose: () => void;
    onInvestigate?: () => void;
}

export function ActivityDetailModal({
    event,
    canManageGovernance,
    priorityBadge,
    onClose,
    onInvestigate,
}: ActivityDetailModalProps) {
    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Ficha de Operación"
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.45)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '20px',
                zIndex: 120,
            }}
            onClick={onClose}
        >
            <div
                style={{
                    width: '100%',
                    maxWidth: '620px',
                    maxHeight: '88vh',
                    overflowY: 'auto',
                    backgroundColor: '#FFFFFF',
                    borderRadius: THEME.radius.xl,
                    border: `1px solid ${THEME.colors.border}`,
                    boxShadow: THEME.shadow.lg,
                    padding: '22px',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: THEME.colors.textMain }}>
                            Ficha de Operación
                        </h3>
                        <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                            Código de referencia: {event.shortCode}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Cerrar ficha"
                        style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: THEME.colors.textSecondary,
                        }}
                    >
                        <X size={20} />
                    </button>
                </div>

                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '12px',
                        padding: '14px',
                        backgroundColor: '#F8FAFC',
                        borderRadius: THEME.radius.md,
                        border: `1px solid ${THEME.colors.border}`,
                        fontSize: '0.84rem',
                    }}
                >
                    <div>
                        <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Responsable</div>
                        <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>{event.actorName}</div>
                    </div>
                    <div>
                        <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Fecha y Hora (COT)</div>
                        <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>
                            {formatBogotaDate(event.createdAt, {
                                day: '2-digit',
                                month: 'long',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                            })}
                        </div>
                    </div>
                    <div>
                        <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Área</div>
                        <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>{event.moduleLabel}</div>
                    </div>
                    <div>
                        <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Prioridad</div>
                        <div style={{ marginTop: '2px' }}>{priorityBadge}</div>
                    </div>
                </div>

                <div style={{ marginTop: '14px', fontSize: '0.88rem', color: THEME.colors.textMain }}>
                    <div style={{ fontWeight: 700, marginBottom: '4px' }}>Resumen de lo ocurrido</div>
                    <p style={{ margin: 0, lineHeight: 1.5 }}>{event.narrative}</p>
                    <p style={{ margin: '6px 0 0 0', fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                        {event.impactSummary}
                    </p>
                </div>

                {event.changesList.length > 0 && (
                    <div style={{ marginTop: '16px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '8px', color: THEME.colors.textMain }}>
                            Cambios realizados (Antes y Después)
                        </div>
                        <div
                            style={{
                                border: `1px solid ${THEME.colors.border}`,
                                borderRadius: THEME.radius.md,
                                overflow: 'hidden',
                            }}
                        >
                            {event.changesList.map((ch) => (
                                <div
                                    key={ch.fieldKey}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '10px',
                                        padding: '9px 12px',
                                        borderBottom: `1px solid ${THEME.colors.border}`,
                                        fontSize: '0.82rem',
                                    }}
                                >
                                    <span style={{ fontWeight: 700, color: THEME.colors.textMain }}>{ch.fieldLabel}</span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: THEME.colors.textSecondary }}>
                                        <span>{ch.before}</span>
                                        <ArrowRight size={13} />
                                        <strong style={{ color: THEME.colors.primary }}>{ch.after}</strong>
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
                    {canManageGovernance && onInvestigate && (
                        <button
                            type="button"
                            onClick={onInvestigate}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '8px 14px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.primary}`,
                                backgroundColor: THEME.colors.primaryLight,
                                color: THEME.colors.primary,
                                fontWeight: 700,
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                            }}
                        >
                            <Bot size={15} />
                            Investigar con Asistente
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            padding: '8px 16px',
                            borderRadius: THEME.radius.md,
                            border: 'none',
                            backgroundColor: THEME.colors.primary,
                            color: '#FFFFFF',
                            fontWeight: 700,
                            fontSize: '0.85rem',
                            cursor: 'pointer',
                        }}
                    >
                        Entendido
                    </button>
                </div>
            </div>
        </div>
    );
}
