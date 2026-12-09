'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { OpsAndonModule } from '@/lib/ops/truckRiskEngine';

export interface OpsAndonAlertItem {
    id: string;
    operationalDate: string;
    routeId: string;
    vehiclePlate: string;
    departureTime: string;
    productId: string;
    productName: string;
    accountingId: number | string | null;
    stage: string;
    targetModule: OpsAndonModule;
    targetUserId: string | null;
    severity: 'amber' | 'red';
    isManual: boolean;
    reason: string | null;
    lastNotifiedAt: string | null;
    createdAt: string;
}

export function useOpsAndonAlerts(
    targetModule: OpsAndonModule | 'all',
    operationalDate?: string | null
) {
    const [alerts, setAlerts] = useState<OpsAndonAlertItem[]>([]);
    const [loading, setLoading] = useState(false);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const fetchActive = useCallback(async () => {
        setLoading(true);
        try {
            const params = new URLSearchParams({ module: targetModule });
            if (operationalDate) params.set('date', operationalDate);
            const res = await fetch(`/api/ops/andon/active?${params.toString()}`, {
                cache: 'no-store',
            });
            if (!res.ok) return;
            const json = await res.json();
            if (json?.ok && Array.isArray(json.alerts)) {
                setAlerts(json.alerts);
            }
        } catch {
            // Silencioso en UI operativa
        } finally {
            setLoading(false);
        }
    }, [targetModule, operationalDate]);

    useEffect(() => {
        fetchActive();
    }, [fetchActive]);

    useEffect(() => {
        const supabase = createClient();
        const channel = supabase
            .channel(`ops-andon-strip-${targetModule}`)
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'ops_andon_alerts' },
                () => {
                    if (debounceRef.current) clearTimeout(debounceRef.current);
                    debounceRef.current = setTimeout(() => {
                        fetchActive();
                    }, 350);
                }
            )
            .subscribe();

        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            supabase.removeChannel(channel);
        };
    }, [targetModule, fetchActive]);

    const urgentSeverityByProduct = useMemo(() => {
        const map = new Map<string, 'red' | 'amber'>();
        for (const a of alerts) {
            const prev = map.get(a.productId);
            if (!prev || a.severity === 'red') {
                map.set(a.productId, a.severity);
            }
        }
        return map;
    }, [alerts]);

    const resolveOrSnooze = useCallback(
        async (alertId: string) => {
            try {
                const res = await fetch('/api/ops/andon/resolve', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ alertId }),
                });
                if (res.ok) {
                    await fetchActive();
                }
            } catch {
                // ignore
            }
        },
        [fetchActive]
    );

    const triggerManualAndon = useCallback(
        async (args: {
            routeId: string;
            productId: string;
            stage?: string;
            reason?: string;
        }): Promise<boolean> => {
            try {
                const res = await fetch('/api/ops/andon/manual', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        operationalDate: operationalDate || undefined,
                        routeId: args.routeId,
                        productId: args.productId,
                        stage: args.stage,
                        reason: args.reason,
                    }),
                });
                if (res.ok) {
                    await fetchActive();
                    return true;
                }
                return false;
            } catch {
                return false;
            }
        },
        [operationalDate, fetchActive]
    );

    return {
        alerts,
        loading,
        urgentSeverityByProduct,
        refresh: fetchActive,
        resolveOrSnooze,
        triggerManualAndon,
    };
}
