'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { evaluateCostAndonStatus } from '@/lib/commercial/costFreshnessGuard';
import { AlertTriangle, ArrowRight, Clock } from 'lucide-react';

interface AndonItem {
    id: string;
    accountingId: number | string | null;
    name: string;
    soldQty30d: number;
    daysOld: number;
}

interface CommercialCostAndonBannerProps {
    onNavigateToCostMatrix: (filter: 'critical' | 'due_soon') => void;
}

export default function CommercialCostAndonBanner({
    onNavigateToCostMatrix
}: CommercialCostAndonBannerProps) {
    const [criticalItems, setCriticalItems] = useState<AndonItem[]>([]);
    const [noCostCount, setNoCostCount] = useState(0);
    const [expiredOver15Count, setExpiredOver15Count] = useState(0);
    const [warningItems, setWarningItems] = useState<AndonItem[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;

        const loadAndonStats = async () => {
            try {
                const todayBogota = getBogotaDateString();
                const start30d = addBogotaDays(todayBogota, -30);

                const [prodsRes, ccmRes, ordersRes] = await Promise.all([
                    supabase
                        .from('products')
                        .select('id, accounting_id, name, show_on_web')
                        .eq('is_active', true),
                    supabase
                        .from('commercial_cost_matrix')
                        .select('product_id, manual_cost, updated_at')
                        .eq('is_active', true),
                    supabase
                        .from('orders')
                        .select('id')
                        .gte('delivery_date', start30d)
                        .neq('status', 'cancelled')
                ]);

                if (cancelled) return;

                const soldMap = new Map<string, number>();
                const orderIds = (ordersRes.data || []).map((o: any) => o.id).filter(Boolean);
                for (let i = 0; i < orderIds.length; i += 200) {
                    const chunk = orderIds.slice(i, i + 200);
                    const { data: oiRows } = await supabase
                        .from('order_items')
                        .select('product_id, quantity')
                        .in('order_id', chunk);
                    (oiRows || []).forEach((oi: any) => {
                        if (oi.product_id) {
                            soldMap.set(
                                oi.product_id,
                                (soldMap.get(oi.product_id) || 0) + (Number(oi.quantity) || 0)
                            );
                        }
                    });
                }

                if (cancelled) return;

                const ccmMap = new Map<string, { manual_cost: number; updated_at: string | null }>();
                (ccmRes.data || []).forEach((c: any) => {
                    ccmMap.set(c.product_id, {
                        manual_cost: Number(c.manual_cost || 0),
                        updated_at: c.updated_at || null
                    });
                });

                const nowMs = Date.now();
                const crit: AndonItem[] = [];
                const warn: AndonItem[] = [];
                let missing = 0;
                let over15 = 0;

                (prodsRes.data || []).forEach((p: any) => {
                    const soldQty30d = soldMap.get(p.id) || 0;
                    const isParetoRelevant = p.show_on_web === true || soldQty30d > 0;
                    if (!isParetoRelevant) return;

                    const ccm = ccmMap.get(p.id);
                    const evalRes = evaluateCostAndonStatus(
                        ccm?.manual_cost ?? 0,
                        ccm?.updated_at ?? null,
                        nowMs
                    );

                    if (evalRes.isBlocked) {
                        if (evalRes.status === 'CRITICAL_NO_COST') missing++;
                        else over15++;
                        crit.push({
                            id: p.id,
                            accountingId: p.accounting_id ?? null,
                            name: p.name || 'Producto',
                            soldQty30d,
                            daysOld: evalRes.daysOld
                        });
                    } else if (evalRes.isWarning) {
                        warn.push({
                            id: p.id,
                            accountingId: p.accounting_id ?? null,
                            name: p.name || 'Producto',
                            soldQty30d,
                            daysOld: evalRes.daysOld
                        });
                    }
                });

                crit.sort((a, b) => b.soldQty30d - a.soldQty30d || a.name.localeCompare(b.name, 'es'));
                warn.sort((a, b) => b.soldQty30d - a.soldQty30d || a.name.localeCompare(b.name, 'es'));

                setCriticalItems(crit);
                setNoCostCount(missing);
                setExpiredOver15Count(over15);
                setWarningItems(warn);
            } catch (err) {
                console.warn('Error loading CommercialCostAndonBanner:', err);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        loadAndonStats();
        return () => {
            cancelled = true;
        };
    }, []);

    if (loading || (criticalItems.length === 0 && warningItems.length === 0)) {
        return null;
    }

    const formatPreview = (items: AndonItem[]) =>
        items
            .slice(0, 3)
            .map((it) => (it.accountingId ? `#${it.accountingId} ${it.name}` : it.name))
            .join(' · ');

    return (
        <div
            style={{
                maxWidth: '1600px',
                margin: '0.85rem auto 0 auto',
                padding: '0 2rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem'
            }}
        >
            {criticalItems.length > 0 && (
                <div
                    role="alert"
                    style={{
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FCA5A5',
                        borderLeft: '6px solid #DC2626',
                        borderRadius: '10px',
                        padding: '0.75rem 1rem',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        boxShadow: '0 4px 12px rgba(220, 38, 38, 0.08)'
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: '1 1 420px' }}>
                        <div
                            style={{
                                width: '34px',
                                height: '34px',
                                borderRadius: '8px',
                                backgroundColor: '#DC2626',
                                color: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0
                            }}
                        >
                            <AlertTriangle size={18} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.85rem', fontWeight: 900, color: '#991B1B' }}>
                                    BLOQUEO ACTIVO: {criticalItems.length} SKUs críticos ocultos de Tienda Hogar y bloqueados en Cotizaciones
                                </span>
                                <span
                                    style={{
                                        fontSize: '0.7rem',
                                        fontWeight: 800,
                                        backgroundColor: '#FEE2E2',
                                        color: '#991B1B',
                                        padding: '2px 8px',
                                        borderRadius: '999px',
                                        border: '1px solid #FCA5A5'
                                    }}
                                >
                                    {noCostCount} sin costo ($0) + {expiredOver15Count} vencidos (&gt;15d)
                                </span>
                            </div>
                            <div style={{ fontSize: '0.76rem', color: '#7F1D1D', marginTop: '2px' }}>
                                Prioridad Pareto: <strong>{formatPreview(criticalItems)}</strong>
                                {criticalItems.length > 3 ? ` y ${criticalItems.length - 3} más.` : '.'}
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => onNavigateToCostMatrix('critical')}
                        style={{
                            backgroundColor: '#DC2626',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.55rem 0.95rem',
                            fontSize: '0.78rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            whiteSpace: 'nowrap',
                            flexShrink: 0
                        }}
                    >
                        <span>Recotizar {criticalItems.length} críticos ahora</span>
                        <ArrowRight size={14} />
                    </button>
                </div>
            )}

            {warningItems.length > 0 && (
                <div
                    style={{
                        backgroundColor: '#FFFBEB',
                        border: '1px solid #FDE68A',
                        borderLeft: '6px solid #D97706',
                        borderRadius: '10px',
                        padding: '0.6rem 1rem',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem'
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: '1 1 420px' }}>
                        <div
                            style={{
                                width: '30px',
                                height: '30px',
                                borderRadius: '8px',
                                backgroundColor: '#FEF3C7',
                                color: '#B45309',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0
                            }}
                        >
                            <Clock size={16} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#92400E' }}>
                                ALERTA PREVENTIVA: {warningItems.length} SKUs próximos a vencer (11–15 días · se ocultarán en ≤5 días)
                            </div>
                            <div style={{ fontSize: '0.74rem', color: '#78350F', marginTop: '1px' }}>
                                {formatPreview(warningItems)}
                                {warningItems.length > 3 ? ` y ${warningItems.length - 3} más.` : '.'}
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => onNavigateToCostMatrix('due_soon')}
                        style={{
                            backgroundColor: '#D97706',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '8px',
                            padding: '0.45rem 0.85rem',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            whiteSpace: 'nowrap',
                            flexShrink: 0
                        }}
                    >
                        <span>Revisar {warningItems.length} por vencer</span>
                        <ArrowRight size={13} />
                    </button>
                </div>
            )}
        </div>
    );
}
