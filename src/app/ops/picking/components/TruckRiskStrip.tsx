'use client';

import React, { useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, Clock, Gauge, Truck } from 'lucide-react';
import type { TruckRiskReport } from '@/lib/ops/truckRiskEngine';
import { UNASSIGNED_TRUCK_KEY } from '@/lib/ops/pickingBoardEngine';

interface TruckRiskStripProps {
    report: TruckRiskReport;
    onTriggerManualAndon?: (args: {
        routeId: string;
        productId: string;
        stage?: string;
        reason?: string;
    }) => Promise<boolean>;
}

export default function TruckRiskStrip({ report, onTriggerManualAndon }: TruckRiskStripProps) {
    const [triggeringKey, setTriggeringKey] = useState<string | null>(null);
    const activeTrucks = report.trucks.filter((t) => t.completedItems < t.totalItems);
    const [sentKeys, setSentKeys] = useState<Record<string, boolean>>({});
    if (activeTrucks.length === 0) return null;

    return (
        <section
            style={{
                borderRadius: '14px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-surface)',
                padding: '0.75rem 0.9rem',
                marginBottom: '0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 900, fontSize: '0.84rem' }}>
                    <Truck size={16} style={{ color: 'var(--ops-primary, #10B981)' }} />
                    <span>Riesgo por Camión (Andon en vivo)</span>
                </div>
                <div
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        fontSize: '0.76rem',
                        fontWeight: 800,
                        color: 'var(--ops-text-muted)',
                        fontVariantNumeric: 'tabular-nums',
                    }}
                >
                    <Gauge size={14} />
                    <span>
                        Ritmo: {report.kgPerMin} kg/min {report.usedRealPace ? '(real turno)' : '(base)'}
                    </span>
                </div>
            </div>

            <div style={{ display: 'flex', gap: '0.55rem', overflowX: 'auto', paddingBottom: '0.15rem' }}>
                {activeTrucks.map((t) => {
                    const isRed = t.riskLevel === 'ROJO';
                    const isAmber = t.riskLevel === 'AMARILLO';
                    const borderColor = isRed
                        ? 'var(--ops-card-danger-border, #EF4444)'
                        : isAmber
                          ? 'var(--ops-card-partial-border, #F59E0B)'
                          : 'var(--ops-border)';
                    const bgColor = isRed
                        ? 'var(--ops-card-danger-bg)'
                        : isAmber
                          ? 'var(--ops-card-partial-bg)'
                          : 'var(--ops-bg)';
                    const badgeColor = isRed
                        ? 'var(--ops-badge-danger-text, #EF4444)'
                        : isAmber
                          ? 'var(--ops-badge-warn-text, #F59E0B)'
                          : 'var(--ops-text-stock, #10B981)';

                    const isUnassigned = t.truckKey === UNASSIGNED_TRUCK_KEY;
                    const holguraText =
                        t.holguraMin === null
                            ? 'Sin hora'
                            : t.holguraMin >= 0
                              ? `+${t.holguraMin}m holgura`
                              : `${t.holguraMin}m atraso`;

                    return (
                        <div
                            key={t.truckKey}
                            style={{
                                minWidth: '215px',
                                maxWidth: '270px',
                                flex: '0 0 auto',
                                borderRadius: '12px',
                                border: `1px solid ${borderColor}`,
                                backgroundColor: bgColor,
                                padding: '0.6rem 0.75rem',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.35rem',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                                <span style={{ fontSize: '0.82rem', fontWeight: 900, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {isUnassigned ? 'SIN CAMIÓN' : `${t.departureTime || 'N/D'} · ${t.truckKey.split(' ')[0]}`}
                                </span>
                                <span
                                    style={{
                                        fontSize: '0.74rem',
                                        fontWeight: 900,
                                        color: badgeColor,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.2rem',
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    {isRed || isAmber ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                                    {holguraText}
                                </span>
                            </div>

                            <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--ops-text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', fontVariantNumeric: 'tabular-nums' }}>
                                <Clock size={12} />
                                <span>
                                    {t.completedItems}/{t.totalItems} ítems · ~{t.estimatedMinutesLeft}m est.
                                </span>
                            </div>

                            {t.topBlockers.length > 0 && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', marginTop: '0.1rem' }}>
                                    {t.topBlockers.slice(0, 2).map((b) => (
                                        <div
                                            key={b.itemId}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '0.35rem',
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                color: 'var(--ops-text)',
                                            }}
                                            title={`${b.productName}: ${b.stageLabel} (${b.responsible})`}
                                        >
                                            <span
                                                style={{
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                }}
                                            >
                                                {b.accountingId ? `#${b.accountingId} ` : ''}
                                                {b.productName}: {b.stageLabel} → {b.responsible}
                                            </span>
                                            {onTriggerManualAndon && t.routeId && (
                                                <button
                                                    type="button"
                                                    disabled={triggeringKey === `${t.routeId}::${b.productId}`}
                                                    onClick={async () => {
                                                        if (!t.routeId) return;
                                                        const key = `${t.routeId}::${b.productId}`;
                                                        setTriggeringKey(key);
                                                        try {
                                                            await onTriggerManualAndon({
                                                                routeId: t.routeId,
                                                                productId: b.productId,
                                                                stage: b.stage,
                                                                reason: `Urgente para ${t.departureTime || t.truckKey}`,
                                                            });
                                                            setSentKeys((prev) => ({ ...prev, [key]: true }));
                                                        } finally {
                                                            setTriggeringKey(null);
                                                        }
                                                    }}
                                                    title="Activar Cuerda Andon (Push urgente)"
                                                    style={{
                                                        flexShrink: 0,
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '0.2rem',
                                                        padding: '0.18rem 0.4rem',
                                                        borderRadius: '6px',
                                                        border: sentKeys[`${t.routeId}::${b.productId}`]
                                                            ? '1px solid #10B981'
                                                            : '1px solid var(--ops-badge-danger-text, #EF4444)',
                                                        backgroundColor: sentKeys[`${t.routeId}::${b.productId}`]
                                                            ? 'rgba(16, 185, 129, 0.14)'
                                                            : 'var(--ops-card-danger-bg)',
                                                        color: sentKeys[`${t.routeId}::${b.productId}`]
                                                            ? '#10B981'
                                                            : 'var(--ops-badge-danger-text, #EF4444)',
                                                        fontSize: '0.66rem',
                                                        fontWeight: 900,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    {sentKeys[`${t.routeId}::${b.productId}`] ? <CheckCircle2 size={11} /> : <BellRing size={11} />}
                                                    <span>Andon</span>
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
