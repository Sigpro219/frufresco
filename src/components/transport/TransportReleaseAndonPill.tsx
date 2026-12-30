'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    buildReleaseAndonViewModel,
    type ReleaseAndonTone,
    type TransportReleaseStatusPayload,
} from '@/lib/transport/releaseAndon';

interface TransportReleaseAndonPillProps {
    date: string;
    refreshTrigger?: number;
    onClickNavigatePlanner?: () => void;
}

const TONE_STYLES: Record<
    ReleaseAndonTone,
    { bg: string; color: string; border: string; dot: string }
> = {
    red: { bg: '#FEF2F2', color: '#991B1B', border: '#FECACA', dot: '#DC2626' },
    amber: { bg: '#FFFBEB', color: '#92400E', border: '#FDE68A', dot: '#D97706' },
    green: { bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0', dot: '#10B981' },
    blue: { bg: '#EFF6FF', color: '#1E40AF', border: '#BFDBFE', dot: '#2563EB' },
    neutral: { bg: '#F8FAFC', color: '#475569', border: '#E2E8F0', dot: '#94A3B8' },
};

const POLL_INTERVAL_MS = 45000;

export default function TransportReleaseAndonPill({
    date,
    refreshTrigger = 0,
    onClickNavigatePlanner,
}: TransportReleaseAndonPillProps) {
    const [payload, setPayload] = useState<TransportReleaseStatusPayload | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const abortRef = useRef<AbortController | null>(null);

    const fetchStatus = useCallback(async () => {
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        if (abortRef.current) {
            abortRef.current.abort();
        }
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            const res = await fetch(
                `/api/transport/release-status?date=${encodeURIComponent(date)}&t=${Date.now()}`,
                { cache: 'no-store', signal: controller.signal }
            );
            if (!res.ok) return;
            const data = (await res.json()) as TransportReleaseStatusPayload;
            if (data && typeof data.state === 'string') {
                setPayload(data);
            }
        } catch (err: any) {
            if (err?.name !== 'AbortError') {
                console.warn('TransportReleaseAndonPill fetch warning:', err?.message || err);
            }
        } finally {
            if (abortRef.current === controller) {
                setLoading(false);
            }
        }
    }, [date]);

    useEffect(() => {
        fetchStatus();

        const intervalId = window.setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
                fetchStatus();
            }
        }, POLL_INTERVAL_MS);

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                fetchStatus();
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            if (abortRef.current) {
                abortRef.current.abort();
            }
        };
    }, [fetchStatus, refreshTrigger]);

    const vm = buildReleaseAndonViewModel(payload, date);
    const palette = TONE_STYLES[vm.tone];

    return (
        <button
            type="button"
            onClick={() => {
                onClickNavigatePlanner?.();
                fetchStatus();
            }}
            title={vm.tooltip}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.32rem 0.65rem',
                borderRadius: '9999px',
                backgroundColor: palette.bg,
                color: palette.color,
                border: `1px solid ${palette.border}`,
                fontSize: '0.72rem',
                fontWeight: 800,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                lineHeight: 1.2,
                opacity: loading ? 0.85 : 1,
                transition: 'all 0.15s ease',
            }}
        >
            <span
                aria-hidden="true"
                style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '9999px',
                    backgroundColor: palette.dot,
                    flexShrink: 0,
                }}
            />
            <span>{vm.label}</span>
        </button>
    );
}
