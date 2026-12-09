'use client';

import React from 'react';
import { AlertTriangle, Bell, CheckCircle2, Clock, Truck } from 'lucide-react';
import type { OpsAndonAlertItem } from '@/hooks/useOpsAndonAlerts';
import { useOpsPushSubscription } from '@/hooks/useOpsPushSubscription';

interface OpsAndonStripProps {
    alerts: OpsAndonAlertItem[];
    onResolveOrSnooze?: (alertId: string) => void;
    compact?: boolean;
}

export default function OpsAndonStrip({
    alerts,
    onResolveOrSnooze,
    compact = false,
}: OpsAndonStripProps) {
    const { permissionState, activating, activatePush } = useOpsPushSubscription();

    if (!alerts || alerts.length === 0) {
        if (permissionState === 'default') {
            return (
                <div
                    style={{
                        margin: compact ? '0.25rem 0' : '0.35rem 0.75rem',
                        display: 'flex',
                        justifyContent: 'flex-end',
                    }}
                >
                    <button
                        type="button"
                        onClick={() => void activatePush()}
                        disabled={activating}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.3rem 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text-muted)',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <Bell size={13} />
                        <span>{activating ? 'Activando...' : 'Activar alertas Push'}</span>
                    </button>
                </div>
            );
        }
        return null;
    }

    const hasRed = alerts.some((a) => a.severity === 'red');

    return (
        <section
            aria-label="Torre de Control Andon"
            className={hasRed ? 'ops-andon-pulse' : undefined}
            style={{
                margin: compact ? '0.4rem 0' : '0.5rem 0.75rem',
                padding: '0.65rem 0.85rem',
                borderRadius: '12px',
                border: hasRed
                    ? '1.5px solid var(--ops-badge-danger-text)'
                    : '1.5px solid var(--ops-badge-warn-text)',
                backgroundColor: hasRed
                    ? 'var(--ops-card-danger-bg)'
                    : 'var(--ops-card-partial-bg)',
                color: 'var(--ops-text)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem',
            }}
        >
            <style>{`
                @keyframes opsAndonPulse {
                    0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.35); }
                    50% { box-shadow: 0 0 0 5px rgba(239, 68, 68, 0); }
                }
                .ops-andon-pulse {
                    animation: opsAndonPulse 1.6s infinite;
                }
            `}</style>
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 800, fontSize: '0.82rem' }}>
                    <AlertTriangle
                        size={16}
                        style={{
                            color: hasRed ? 'var(--ops-badge-danger-text)' : 'var(--ops-badge-warn-text)',
                        }}
                    />
                    <span>CAMIÓN EN RIESGO ({alerts.length})</span>
                </div>

                {permissionState !== 'granted' && permissionState !== 'unsupported' && (
                    <button
                        type="button"
                        onClick={() => void activatePush()}
                        disabled={activating}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.28rem 0.6rem',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <Bell size={13} />
                        <span>{activating ? 'Activando...' : 'Activar alertas Push'}</span>
                    </button>
                )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                {alerts.slice(0, 6).map((a) => {
                    const isRed = a.severity === 'red';
                    return (
                        <div
                            key={a.id}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                                padding: '0.35rem 0.6rem',
                                borderRadius: '9px',
                                backgroundColor: 'var(--ops-surface)',
                                border: isRed
                                    ? '1px solid var(--ops-badge-danger-text)'
                                    : '1px solid var(--ops-badge-warn-text)',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                            }}
                        >
                            <Truck
                                size={14}
                                style={{
                                    color: isRed
                                        ? 'var(--ops-badge-danger-text)'
                                        : 'var(--ops-badge-warn-text)',
                                }}
                            />
                            <span>
                                {a.vehiclePlate}
                                {a.departureTime ? ` (${a.departureTime})` : ''}
                            </span>
                            <span style={{ opacity: 0.75 }}>·</span>
                            <span>
                                {a.accountingId != null ? `#${a.accountingId} ` : ''}
                                {a.productName}
                            </span>
                            {a.reason && (
                                <span style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)' }}>
                                    [{a.reason}]
                                </span>
                            )}
                            {onResolveOrSnooze && (
                                <button
                                    type="button"
                                    onClick={() => onResolveOrSnooze(a.id)}
                                    title={a.isManual ? 'Resolver cuerda Andon' : 'Silenciar aviso 10 min'}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.2rem',
                                        padding: '0.18rem 0.45rem',
                                        borderRadius: '6px',
                                        border: '1px solid var(--ops-border)',
                                        backgroundColor: 'var(--ops-chip-bg)',
                                        color: 'var(--ops-text)',
                                        fontSize: '0.68rem',
                                        fontWeight: 700,
                                        cursor: 'pointer',
                                    }}
                                >
                                    {a.isManual ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                                    <span>{a.isManual ? 'Resolver' : '10m'}</span>
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
