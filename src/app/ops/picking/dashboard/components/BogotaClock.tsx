'use client';

import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export function BogotaClock() {
    const [timeStr, setTimeStr] = useState<string>('--:--:--');

    useEffect(() => {
        const update = () => {
            setTimeStr(
                new Date().toLocaleTimeString('es-CO', {
                    timeZone: 'America/Bogota',
                    hour12: true,
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                })
            );
        };
        update();
        const timer = setInterval(update, 1000);
        return () => clearInterval(timer);
    }, []);

    return (
        <div
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '1.35rem',
                fontWeight: 900,
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--ops-text)',
                letterSpacing: '-0.02em',
                whiteSpace: 'nowrap',
            }}
        >
            <Clock size={16} style={{ color: 'var(--ops-primary)' }} />
            <span>{timeStr}</span>
        </div>
    );
}

export function DepartureCountdown({ departureMs }: { departureMs: number | null }) {
    const [nowMs, setNowMs] = useState<number>(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNowMs(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    if (departureMs === null) {
        return (
            <span
                style={{
                    fontSize: '0.8rem',
                    fontWeight: 800,
                    color: 'var(--ops-text-muted)',
                    fontVariantNumeric: 'tabular-nums',
                }}
            >
                SIN HORA
            </span>
        );
    }

    const diffMin = Math.round((departureMs - nowMs) / 60000);
    const absMin = Math.abs(diffMin);
    const hrs = Math.floor(absMin / 60);
    const mins = absMin % 60;
    const formatted = hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${mins} min`;

    if (diffMin < -5) {
        return (
            <span
                style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    backgroundColor: 'var(--ops-card-danger-bg)',
                    border: '1px solid var(--ops-card-danger-border)',
                    color: 'var(--ops-badge-danger-text)',
                    fontSize: '0.82rem',
                    fontWeight: 900,
                    fontVariantNumeric: 'tabular-nums',
                }}
            >
                +{formatted} ATRASO
            </span>
        );
    }

    if (diffMin <= 20) {
        return (
            <span
                style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    backgroundColor: 'var(--ops-pill-partial-bg)',
                    border: '1px solid var(--ops-card-partial-border)',
                    color: 'var(--ops-pill-partial-text)',
                    fontSize: '0.82rem',
                    fontWeight: 900,
                    fontVariantNumeric: 'tabular-nums',
                }}
            >
                SALIDA EN {formatted}
            </span>
        );
    }

    return (
        <span
            style={{
                padding: '2px 8px',
                borderRadius: '6px',
                backgroundColor: 'var(--ops-pill-pending-bg)',
                border: '1px solid var(--ops-card-pending-border)',
                color: 'var(--ops-pill-pending-text)',
                fontSize: '0.82rem',
                fontWeight: 800,
                fontVariantNumeric: 'tabular-nums',
            }}
        >
            FALTA {formatted}
        </span>
    );
}
