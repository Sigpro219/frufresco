'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { addBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { formatMoney } from '@/lib/adminTheme';
import { evaluateCostAndonStatus } from '@/lib/commercial/costFreshnessGuard';
import {
    groupPendingCreditNotesByPqr,
    type GroupedPendingCreditNoteRequest,
    type PendingCreditNoteRowLike,
} from '@/lib/commercial/creditNoteReviewUtils';
import { resolvePhysicalReturnEvidence } from '@/lib/ops/physicalReturnAdapter';
import {
    AlertTriangle,
    ArrowRight,
    CheckCircle2,
    Clock,
    ExternalLink,
    FileCheck2,
    Layers,
    PackageCheck,
    ShieldCheck,
    X,
    XCircle,
} from 'lucide-react';

interface AndonItem {
    id: string;
    accountingId: number | string | null;
    name: string;
    soldQty30d: number;
    daysOld: number;
}

interface LinkedPqrDetails {
    id: string;
    order_id?: string | null;
    subject?: string | null;
    description?: string | null;
    category?: string | null;
    status?: string | null;
    priority?: string | null;
    resolution_notes?: string | null;
    primary_photo_url?: string | null;
    additional_photos?: string[] | null;
    created_at?: string | null;
}

interface CommercialCostAndonBannerProps {
    onNavigateToCostMatrix: (filter: 'critical' | 'due_soon') => void;
}

export default function CommercialCostAndonBanner({
    onNavigateToCostMatrix,
}: CommercialCostAndonBannerProps) {
    const [criticalItems, setCriticalItems] = useState<AndonItem[]>([]);
    const [noCostCount, setNoCostCount] = useState(0);
    const [expiredOver15Count, setExpiredOver15Count] = useState(0);
    const [warningItems, setWarningItems] = useState<AndonItem[]>([]);
    const [pendingNcGroups, setPendingNcGroups] = useState<GroupedPendingCreditNoteRequest[]>([]);
    const [pqrMap, setPqrMap] = useState<Map<string, LinkedPqrDetails>>(new Map());
    const [loading, setLoading] = useState(true);

    // Modal F15 State
    const [isNcModalOpen, setIsNcModalOpen] = useState(false);
    const [selectedGroupIdx, setSelectedGroupIdx] = useState(0);
    const [rejectReason, setRejectReason] = useState('');
    const [reviewingAction, setReviewingAction] = useState<'approve' | 'reject' | null>(null);
    const [ncFeedback, setNcFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    const loadPendingCreditNotes = useCallback(async () => {
        const selectWithPqrId = `
            id, order_id, pqr_id, product_id, quantity_returned, calculated_amount, reason, notes, status, source, photo_url, reference_invoice_number, created_at,
            products ( id, name, accounting_id, unit_of_measure ),
            orders ( id, sequence_id, delivery_date, total, admin_notes, profiles ( id, company_name, razon_social, nit ) )
        `;
        const selectWithoutPqrId = `
            id, order_id, product_id, quantity_returned, calculated_amount, reason, notes, status, source, photo_url, reference_invoice_number, created_at,
            products ( id, name, accounting_id, unit_of_measure ),
            orders ( id, sequence_id, delivery_date, total, admin_notes, profiles ( id, company_name, razon_social, nit ) )
        `;

        let rows: any[] = [];
        const res1 = await supabase
            .from('billing_returns')
            .select(selectWithPqrId)
            .eq('source', 'pqr_nota_credito')
            .eq('status', 'pending_review')
            .order('created_at', { ascending: false });

        if (res1.error && (res1.error.code === '42703' || String(res1.error.message || '').includes('pqr_id'))) {
            const res2 = await supabase
                .from('billing_returns')
                .select(selectWithoutPqrId)
                .eq('source', 'pqr_nota_credito')
                .eq('status', 'pending_review')
                .order('created_at', { ascending: false });
            rows = res2.data || [];
        } else {
            rows = res1.data || [];
        }

        const normalizedRows: PendingCreditNoteRowLike[] = rows.map((r: any) => ({
            ...r,
            products: Array.isArray(r.products) ? r.products[0] : r.products,
            orders: Array.isArray(r.orders) ? r.orders[0] : r.orders,
        }));

        const grouped = groupPendingCreditNotesByPqr(normalizedRows);
        setPendingNcGroups(grouped);

        const orderIds = Array.from(new Set(grouped.map((g) => g.orderId).filter(Boolean))) as string[];
        const directPqrIds = Array.from(new Set(grouped.map((g) => g.pqrId).filter(Boolean))) as string[];

        const nextPqrMap = new Map<string, LinkedPqrDetails>();
        if (orderIds.length > 0 || directPqrIds.length > 0) {
            let pqrQuery = supabase
                .from('customer_service_pqrs')
                .select('id, order_id, subject, description, category, status, priority, resolution_notes, primary_photo_url, additional_photos, created_at');

            if (orderIds.length > 0 && directPqrIds.length > 0) {
                pqrQuery = pqrQuery.or(`order_id.in.(${orderIds.join(',')}),id.in.(${directPqrIds.join(',')})`);
            } else if (orderIds.length > 0) {
                pqrQuery = pqrQuery.in('order_id', orderIds);
            } else {
                pqrQuery = pqrQuery.in('id', directPqrIds);
            }

            const { data: pqrsData } = await pqrQuery;
            for (const p of (pqrsData || []) as LinkedPqrDetails[]) {
                nextPqrMap.set(p.id, p);
            }
        }
        setPqrMap(nextPqrMap);
    }, []);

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
                        .neq('status', 'cancelled'),
                    loadPendingCreditNotes(),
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
                        updated_at: c.updated_at || null,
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
                            daysOld: evalRes.daysOld,
                        });
                    } else if (evalRes.isWarning) {
                        warn.push({
                            id: p.id,
                            accountingId: p.accounting_id ?? null,
                            name: p.name || 'Producto',
                            soldQty30d,
                            daysOld: evalRes.daysOld,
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
    }, [loadPendingCreditNotes]);

    if (
        loading ||
        (criticalItems.length === 0 && warningItems.length === 0 && pendingNcGroups.length === 0)
    ) {
        return null;
    }

    const formatPreview = (items: AndonItem[]) =>
        items
            .slice(0, 3)
            .map((it) => (it.accountingId ? `#${it.accountingId} ${it.name}` : it.name))
            .join(' · ');

    const totalPendingTasks =
        (criticalItems.length > 0 ? 1 : 0) +
        (warningItems.length > 0 ? 1 : 0) +
        pendingNcGroups.length;

    const totalNcAmount = pendingNcGroups.reduce((sum, g) => sum + g.totalAmount, 0);
    const activeGroup = pendingNcGroups[selectedGroupIdx] || pendingNcGroups[0] || null;

    const findLinkedPqr = (group: GroupedPendingCreditNoteRequest | null): LinkedPqrDetails | null => {
        if (!group) return null;
        if (group.pqrId && pqrMap.has(group.pqrId)) {
            return pqrMap.get(group.pqrId) || null;
        }
        const allPqrs = Array.from(pqrMap.values());
        if (group.shortPqrId) {
            const byPrefix = allPqrs.find((p) =>
                String(p.id).toLowerCase().startsWith(group.shortPqrId!.toLowerCase())
            );
            if (byPrefix) return byPrefix;
        }
        if (group.orderId) {
            return allPqrs.find((p) => p.order_id === group.orderId) || null;
        }
        return null;
    };

    const activePqr = findLinkedPqr(activeGroup);
    const activeOpsEvidence = activeGroup
        ? resolvePhysicalReturnEvidence({
              orderId: activeGroup.orderId,
              productIds: activeGroup.rows.map((r) => r.product_id),
              returnNotes: activeGroup.rows.map((r) => r.notes),
          })
        : null;

    const handleReviewDecision = async (action: 'approve' | 'reject') => {
        if (!activeGroup) return;
        if (action === 'reject' && rejectReason.trim().length < 5) {
            setNcFeedback({
                type: 'error',
                message: 'Ingresa un motivo de rechazo (mínimo 5 caracteres) para reabrir la PQRS en Calidad.',
            });
            return;
        }

        setReviewingAction(action);
        setNcFeedback(null);
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const accessToken = sessionData?.session?.access_token;
            if (!accessToken) throw new Error('Sesión expirada. Recarga la página.');

            const resp = await fetch('/api/commercial/credit-notes/review', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${accessToken}`,
                },
                body: JSON.stringify({
                    action,
                    returnIds: activeGroup.returnIds,
                    pqrId: activePqr?.id || activeGroup.pqrId,
                    justification: rejectReason.trim(),
                }),
            });
            const payload = await resp.json().catch(() => ({}));
            if (!resp.ok || !payload?.success) {
                throw new Error(payload?.error || 'Error procesando la Nota Crédito.');
            }

            setNcFeedback({
                type: 'success',
                message:
                    action === 'approve'
                        ? 'Nota Crédito aprobada y liberada al Corte ADJ de Facturación.'
                        : 'Nota Crédito rechazada. La PQRS fue reabierta como URGENTE en Calidad.',
            });
            setRejectReason('');
            await loadPendingCreditNotes();
            setSelectedGroupIdx(0);
        } catch (err: any) {
            setNcFeedback({
                type: 'error',
                message: err?.message || 'No se pudo completar la acción.',
            });
        } finally {
            setReviewingAction(null);
        }
    };

    return (
        <>
            {/* BARRA UNIFICADA: TAREAS PENDIENTES */}
            <div
                style={{
                    maxWidth: '1600px',
                    margin: '0.65rem auto 0 auto',
                    padding: '0 2rem',
                }}
            >
                <div
                    role="region"
                    aria-label="Tareas Pendientes Comerciales"
                    style={{
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderLeft: '5px solid #0F172A',
                        borderRadius: '10px',
                        padding: '0.55rem 0.9rem',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.65rem',
                        boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                        <div
                            style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '7px',
                                backgroundColor: '#0F172A',
                                color: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}
                        >
                            <Layers size={15} />
                        </div>
                        <span style={{ fontSize: '0.82rem', fontWeight: 900, color: '#0F172A' }}>
                            Tareas Pendientes
                        </span>
                        <span
                            style={{
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                backgroundColor: '#F1F5F9',
                                color: '#334155',
                                padding: '2px 8px',
                                borderRadius: '999px',
                            }}
                        >
                            {totalPendingTasks}
                        </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        {criticalItems.length > 0 && (
                            <button
                                type="button"
                                onClick={() => onNavigateToCostMatrix('critical')}
                                title={`Prioridad Pareto (${noCostCount} sin costo + ${expiredOver15Count} vencidos >15d): ${formatPreview(criticalItems)}`}
                                style={{
                                    backgroundColor: '#FEF2F2',
                                    color: '#991B1B',
                                    border: '1px solid #FCA5A5',
                                    borderRadius: '999px',
                                    padding: '0.35rem 0.8rem',
                                    fontSize: '0.75rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.4rem',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                <AlertTriangle size={14} style={{ color: '#DC2626' }} />
                                <span>
                                    Costos críticos: {criticalItems.length} productos
                                </span>
                                <span style={{ fontSize: '0.68rem', opacity: 0.85 }}>
                                    ({noCostCount} $0 · {expiredOver15Count} &gt;15d)
                                </span>
                                <ArrowRight size={12} />
                            </button>
                        )}

                        {warningItems.length > 0 && (
                            <button
                                type="button"
                                onClick={() => onNavigateToCostMatrix('due_soon')}
                                title={`Próximos a vencer (11-15 días): ${formatPreview(warningItems)}`}
                                style={{
                                    backgroundColor: '#FFFBEB',
                                    color: '#92400E',
                                    border: '1px solid #FDE68A',
                                    borderRadius: '999px',
                                    padding: '0.35rem 0.8rem',
                                    fontSize: '0.75rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.4rem',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                <Clock size={14} style={{ color: '#D97706' }} />
                                <span>Costos por vencer: {warningItems.length} productos</span>
                                <ArrowRight size={12} />
                            </button>
                        )}

                        {pendingNcGroups.length > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedGroupIdx(0);
                                    setRejectReason('');
                                    setNcFeedback(null);
                                    setIsNcModalOpen(true);
                                }}
                                style={{
                                    backgroundColor: '#EEF2FF',
                                    color: '#3730A3',
                                    border: '1px solid #A5B4FC',
                                    borderRadius: '999px',
                                    padding: '0.35rem 0.85rem',
                                    fontSize: '0.75rem',
                                    fontWeight: 900,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.4rem',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                <FileCheck2 size={14} style={{ color: '#4F46E5' }} />
                                <span>
                                    Notas Crédito por aprobar: {pendingNcGroups.length} ({formatMoney(totalNcAmount)})
                                </span>
                                <ArrowRight size={12} />
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* MODAL F15: REVISIÓN Y APROBACIÓN DE NOTAS CRÉDITO DE CALIDAD */}
            {isNcModalOpen && (
                <div
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 130,
                        backgroundColor: 'rgba(15, 23, 42, 0.58)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                >
                    <div
                        style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '14px',
                            width: '100%',
                            maxWidth: '820px',
                            maxHeight: '90vh',
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.28)',
                        }}
                    >
                        <div
                            style={{
                                padding: '0.95rem 1.25rem',
                                backgroundColor: '#EEF2FF',
                                borderBottom: '1px solid #C7D2FE',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#312E81', fontWeight: 900, fontSize: '0.95rem' }}>
                                <FileCheck2 size={19} style={{ color: '#4F46E5' }} />
                                <span>Aprobación de Notas Crédito de Calidad (F15)</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsNcModalOpen(false)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#312E81' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {pendingNcGroups.length === 0 ? (
                            <div style={{ padding: '2.5rem 1.5rem', textAlign: 'center', color: '#475569' }}>
                                <CheckCircle2 size={36} style={{ color: '#10B981', margin: '0 auto 8px auto', display: 'block' }} />
                                <div style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A' }}>
                                    No hay Notas Crédito pendientes por aprobar
                                </div>
                                {ncFeedback && (
                                    <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', fontWeight: 700, color: '#065F46' }}>
                                        {ncFeedback.message}
                                    </div>
                                )}
                            </div>
                        ) : activeGroup && (
                            <>
                                {/* Selector de solicitud cuando hay varias NC pendientes */}
                                {pendingNcGroups.length > 1 && (
                                    <div style={{ padding: '0.6rem 1.25rem', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', gap: '0.45rem', overflowX: 'auto' }}>
                                        {pendingNcGroups.map((g, idx) => (
                                            <button
                                                key={g.groupKey}
                                                type="button"
                                                onClick={() => {
                                                    setSelectedGroupIdx(idx);
                                                    setRejectReason('');
                                                    setNcFeedback(null);
                                                }}
                                                style={{
                                                    padding: '0.32rem 0.7rem',
                                                    borderRadius: '8px',
                                                    fontSize: '0.73rem',
                                                    fontWeight: 800,
                                                    cursor: 'pointer',
                                                    whiteSpace: 'nowrap',
                                                    border: idx === selectedGroupIdx ? '1px solid #4F46E5' : '1px solid #CBD5E1',
                                                    backgroundColor: idx === selectedGroupIdx ? '#4F46E5' : '#FFFFFF',
                                                    color: idx === selectedGroupIdx ? '#FFFFFF' : '#334155',
                                                }}
                                            >
                                                #{g.sequenceId || 'S/N'} · {g.clientName} ({formatMoney(g.totalAmount)})
                                            </button>
                                        ))}
                                    </div>
                                )}

                                <div style={{ padding: '1rem 1.25rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                                    {/* Contexto Fiscal */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem', backgroundColor: '#F8FAFC', padding: '0.75rem 0.9rem', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                                        <div>
                                            <div style={{ fontWeight: 900, fontSize: '0.9rem', color: '#0F172A' }}>
                                                {activeGroup.clientName}
                                            </div>
                                            <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '2px' }}>
                                                Pedido #{activeGroup.sequenceId || 'S/N'} · Ref: <strong>{activeGroup.referenceInvoiceNumber || 'Pendiente'}</strong>
                                                {activeGroup.shortPqrId ? ` · PQR #${activeGroup.shortPqrId.toUpperCase()}` : ''}
                                                {activeGroup.createdAt ? ` · ${formatBogotaDate(activeGroup.createdAt)}` : ''}
                                            </div>
                                        </div>
                                        <div style={{ textAlign: 'right' }}>
                                            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                                                Valor Nota Crédito
                                            </div>
                                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#3730A3', fontVariantNumeric: 'tabular-nums' }}>
                                                {formatMoney(activeGroup.totalAmount)}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Cable Pelado OPS Devoluciones */}
                                    {activeOpsEvidence && (
                                        <div style={{ padding: '0.65rem 0.85rem', borderRadius: '8px', backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                            <PackageCheck size={17} style={{ color: '#D97706', flexShrink: 0, marginTop: '2px' }} />
                                            <div style={{ fontSize: '0.75rem', color: '#78350F' }}>
                                                <div style={{ fontWeight: 800, color: '#92400E' }}>
                                                    Verificación Física OPS (Devoluciones): {activeOpsEvidence.badgeLabel}
                                                </div>
                                                <div style={{ marginTop: '2px' }}>{activeOpsEvidence.detailMessage}</div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Ítems de la Nota Crédito */}
                                    <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                                            <thead>
                                                <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569' }}>
                                                    <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left' }}>Producto (#ID)</th>
                                                    <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Cant.</th>
                                                    <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Valor</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {activeGroup.rows.map((r) => (
                                                    <tr key={r.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                                        <td style={{ padding: '0.5rem 0.65rem', fontWeight: 700, color: '#0F172A' }}>
                                                            {r.products?.accounting_id ? `#${r.products.accounting_id} ` : ''}
                                                            {r.products?.name || 'Ajuste Financiero Global'}
                                                            <div style={{ fontSize: '0.7rem', fontWeight: 500, color: '#64748B', marginTop: '2px' }}>
                                                                {r.reason}
                                                            </div>
                                                        </td>
                                                        <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                                            {r.quantity_returned} {r.products?.unit_of_measure || 'Ud'}
                                                        </td>
                                                        <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontWeight: 800, color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>
                                                            {formatMoney(Number(r.calculated_amount || 0))}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    {/* Informe & Evidencias de Calidad (PQR) */}
                                    <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', padding: '0.75rem 0.85rem', backgroundColor: '#FFFFFF' }}>
                                        <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>
                                            Informe &amp; Justificación de Calidad (PQR)
                                        </div>
                                        {activePqr ? (
                                            <div style={{ fontSize: '0.74rem', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                <div><strong>Asunto:</strong> {activePqr.subject || 'Sin asunto'}</div>
                                                {activePqr.description && <div><strong>Descripción cliente:</strong> {activePqr.description}</div>}
                                                {activePqr.resolution_notes && (
                                                    <pre style={{ margin: '4px 0 0 0', whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '0.72rem', backgroundColor: '#F8FAFC', padding: '0.5rem', borderRadius: '6px', border: '1px solid #E2E8F0', maxHeight: '140px', overflowY: 'auto' }}>
                                                        {activePqr.resolution_notes}
                                                    </pre>
                                                )}
                                                {(activePqr.primary_photo_url || (activePqr.additional_photos && activePqr.additional_photos.length > 0) || activeGroup.rows.some((r) => r.photo_url)) && (
                                                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '4px' }}>
                                                        {activePqr.primary_photo_url && (
                                                            <a href={activePqr.primary_photo_url} target="_blank" rel="noreferrer" style={{ fontSize: '0.72rem', fontWeight: 700, color: '#4F46E5', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                Evidencia Principal <ExternalLink size={11} />
                                                            </a>
                                                        )}
                                                        {(activePqr.additional_photos || []).map((url, idx) => (
                                                            <a key={idx} href={url} target="_blank" rel="noreferrer" style={{ fontSize: '0.72rem', fontWeight: 700, color: '#4F46E5', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                Foto Adicional {idx + 1} <ExternalLink size={11} />
                                                            </a>
                                                        ))}
                                                        {activeGroup.rows.filter((r) => r.photo_url).map((r, idx) => (
                                                            <a key={r.id} href={r.photo_url!} target="_blank" rel="noreferrer" style={{ fontSize: '0.72rem', fontWeight: 700, color: '#4F46E5', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                Soporte Devolución {idx + 1} <ExternalLink size={11} />
                                                            </a>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                                {activeGroup.rows[0]?.notes || activeGroup.rows[0]?.reason || 'Sin detalle adicional de Calidad.'}
                                            </div>
                                        )}
                                    </div>

                                    {/* Motivo de rechazo */}
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                            Motivo de rechazo (obligatorio si rechazas — reabrirá la PQRS como URGENTE en Calidad):
                                        </label>
                                        <textarea
                                            value={rejectReason}
                                            onChange={(e) => setRejectReason(e.target.value)}
                                            rows={2}
                                            placeholder="Ej. Falta evidencia física de devolución en bodega o el valor acreditado supera lo facturado..."
                                            style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.77rem', resize: 'vertical' }}
                                        />
                                    </div>

                                    {ncFeedback && (
                                        <div
                                            style={{
                                                padding: '0.55rem 0.75rem',
                                                borderRadius: '8px',
                                                fontSize: '0.76rem',
                                                fontWeight: 700,
                                                backgroundColor: ncFeedback.type === 'success' ? '#ECFDF5' : '#FEF2F2',
                                                color: ncFeedback.type === 'success' ? '#065F46' : '#991B1B',
                                                border: `1px solid ${ncFeedback.type === 'success' ? '#A7F3D0' : '#FECACA'}`,
                                            }}
                                        >
                                            {ncFeedback.message}
                                        </div>
                                    )}
                                </div>

                                <div style={{ padding: '0.85rem 1.25rem', borderTop: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        onClick={() => setIsNcModalOpen(false)}
                                        disabled={reviewingAction !== null}
                                        style={{ backgroundColor: '#FFFFFF', color: '#64748B', border: '1px solid #CBD5E1', padding: '0.45rem 0.9rem', borderRadius: '8px', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                                    >
                                        Cerrar
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleReviewDecision('reject')}
                                        disabled={reviewingAction !== null}
                                        style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', padding: '0.45rem 0.95rem', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                    >
                                        <XCircle size={14} /> {reviewingAction === 'reject' ? 'Rechazando...' : 'Rechazar y Reabrir PQRS'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleReviewDecision('approve')}
                                        disabled={reviewingAction !== null}
                                        style={{ backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', padding: '0.45rem 1rem', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                    >
                                        <ShieldCheck size={14} /> {reviewingAction === 'approve' ? 'Aprobando...' : 'Aprobar Nota Crédito'}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </>
    );
}
