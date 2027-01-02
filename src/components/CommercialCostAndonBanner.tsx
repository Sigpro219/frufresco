'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, fetchAllRows } from '@/lib/supabase';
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
    ChevronDown,
    ChevronUp,
    Clock,
    ExternalLink,
    FileCheck2,
    FileText,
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
    const [isRejectDrawerOpen, setIsRejectDrawerOpen] = useState(false);
    const [isTechLogExpanded, setIsTechLogExpanded] = useState(false);

    const closeNcModal = useCallback(() => {
        if (reviewingAction !== null) return;
        setIsNcModalOpen(false);
        setIsRejectDrawerOpen(false);
        setIsTechLogExpanded(false);
    }, [reviewingAction]);

    useEffect(() => {
        if (!isNcModalOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeNcModal();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isNcModalOpen, closeNcModal]);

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
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('products')
                            .select('id, accounting_id, name, show_on_web')
                            .eq('is_active', true)
                            .order('id', { ascending: true })
                            .range(from, to)
                    ),
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('commercial_cost_matrix')
                            .select('product_id, manual_cost, updated_at')
                            .eq('is_active', true)
                            .order('product_id', { ascending: true })
                            .range(from, to)
                    ),
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('orders')
                            .select('id')
                            .gte('delivery_date', start30d)
                            .neq('status', 'cancelled')
                            .order('id', { ascending: true })
                            .range(from, to)
                    ),
                    loadPendingCreditNotes(),
                ]);

                if (cancelled) return;

                const soldMap = new Map<string, number>();
                const orderIds = (ordersRes.data || []).map((o: any) => o.id).filter(Boolean);
                for (let i = 0; i < orderIds.length; i += 25) {
                    const chunk = orderIds.slice(i, i + 25);
                    const { data: oiRows } = await fetchAllRows<any>((from, to) =>
                        supabase
                            .from('order_items')
                            .select('id, product_id, quantity')
                            .in('order_id', chunk)
                            .order('id', { ascending: true })
                            .range(from, to)
                    );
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

    const totalCostAlerts = criticalItems.length + warningItems.length;
    const pendingSummaryParts: string[] = [];
    if (totalCostAlerts > 0) {
        pendingSummaryParts.push(`${totalCostAlerts} ${totalCostAlerts === 1 ? 'costo' : 'costos'}`);
    }
    if (pendingNcGroups.length > 0) {
        pendingSummaryParts.push(`${pendingNcGroups.length} NC`);
    }
    const pendingSummaryLabel = pendingSummaryParts.join(' · ');
    const pendingSummaryTooltip = `${criticalItems.length} críticos · ${warningItems.length} por vencer · ${pendingNcGroups.length} NC pendientes`;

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
            setIsRejectDrawerOpen(false);
            setIsTechLogExpanded(false);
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
                            title={pendingSummaryTooltip}
                            style={{
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                backgroundColor: '#F1F5F9',
                                color: '#334155',
                                padding: '2px 8px',
                                borderRadius: '999px',
                            }}
                        >
                            {pendingSummaryLabel}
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
                                    setIsRejectDrawerOpen(false);
                                    setIsTechLogExpanded(false);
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

            {/* MODAL REVISIÓN Y APROBACIÓN DE NOTAS CRÉDITO DE CALIDAD */}
            {isNcModalOpen && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="nc-approval-modal-title"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) closeNcModal();
                    }}
                    className="fixed inset-0 z-[130] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
                >
                    <div className="bg-white rounded-2xl w-full max-w-[1040px] max-h-[88vh] flex flex-col overflow-hidden border border-slate-200 shadow-2xl">
                        {/* Header limpio onFRU */}
                        <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg p-1.5 shrink-0">
                                    <FileCheck2 size={18} />
                                </div>
                                <div className="min-w-0">
                                    <h2
                                        id="nc-approval-modal-title"
                                        className="text-sm sm:text-base font-bold text-slate-900 truncate"
                                    >
                                        Aprobación de Notas Crédito de Calidad
                                    </h2>
                                    {pendingNcGroups.length > 0 && (
                                        <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                                            <span className="font-semibold text-slate-700">
                                                {pendingNcGroups.length}{' '}
                                                {pendingNcGroups.length === 1 ? 'pendiente' : 'pendientes'}
                                            </span>
                                            <span>·</span>
                                            <span className="tabular-nums font-semibold text-emerald-700">
                                                Total {formatMoney(totalNcAmount)}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={closeNcModal}
                                disabled={reviewingAction !== null}
                                aria-label="Cerrar modal"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-40 cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {pendingNcGroups.length === 0 ? (
                            <div className="px-6 py-12 text-center text-slate-600">
                                <CheckCircle2 size={38} className="text-emerald-600 mx-auto mb-2.5" />
                                <div className="font-bold text-sm text-slate-900">
                                    No hay Notas Crédito pendientes por aprobar
                                </div>
                                {ncFeedback && (
                                    <div className="mt-3 inline-block rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                                        {ncFeedback.message}
                                    </div>
                                )}
                            </div>
                        ) : (
                            activeGroup && (
                                <>
                                    {/* Cuerpo Master-Detail */}
                                    <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
                                        {/* Rail izquierdo: Cola vertical de pendientes */}
                                        {pendingNcGroups.length > 1 && (
                                            <aside className="w-full md:w-[290px] shrink-0 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/80 overflow-y-auto max-h-[180px] md:max-h-none p-2.5 space-y-1.5">
                                                <div className="flex items-center justify-between px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                                    <span>Cola de revisión</span>
                                                    <span className="tabular-nums">
                                                        {selectedGroupIdx + 1} / {pendingNcGroups.length}
                                                    </span>
                                                </div>
                                                {pendingNcGroups.map((g, idx) => {
                                                    const isSelected = idx === selectedGroupIdx;
                                                    return (
                                                        <button
                                                            key={g.groupKey}
                                                            type="button"
                                                            onClick={() => {
                                                                setSelectedGroupIdx(idx);
                                                                setRejectReason('');
                                                                setNcFeedback(null);
                                                                setIsRejectDrawerOpen(false);
                                                                setIsTechLogExpanded(false);
                                                            }}
                                                            className={`w-full text-left rounded-xl p-2.5 border transition-colors cursor-pointer relative ${
                                                                isSelected
                                                                    ? 'bg-white border-emerald-600 shadow-xs ring-1 ring-emerald-600/15'
                                                                    : 'bg-transparent border-transparent hover:bg-white hover:border-slate-200'
                                                            }`}
                                                        >
                                                            {isSelected && (
                                                                <span
                                                                    aria-hidden="true"
                                                                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r bg-emerald-600"
                                                                />
                                                            )}
                                                            <div className="flex items-center justify-between gap-2 text-xs">
                                                                <span className="font-bold text-slate-900 tabular-nums">
                                                                    #{g.sequenceId || 'S/N'}
                                                                </span>
                                                                <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                                                                    {formatMoney(g.totalAmount)}
                                                                </span>
                                                            </div>
                                                            <div
                                                                title={g.clientName}
                                                                className="mt-1 text-xs font-medium text-slate-700 truncate"
                                                            >
                                                                {g.clientName}
                                                            </div>
                                                            <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                                                                {g.createdAt && (
                                                                    <span>{formatBogotaDate(g.createdAt)}</span>
                                                                )}
                                                                {g.referenceInvoiceNumber && (
                                                                    <>
                                                                        <span>·</span>
                                                                        <span className="truncate">
                                                                            {g.referenceInvoiceNumber}
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </button>
                                                    );
                                                })}
                                            </aside>
                                        )}

                                        {/* Lienzo derecho: Detalle financiero y evidencia */}
                                        <div className="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6 space-y-4 bg-white">
                                            {/* Hero fiscal en 1 fila */}
                                            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
                                                <div className="min-w-0 flex-1">
                                                    <h3 className="text-base font-bold text-slate-900 leading-snug">
                                                        {activeGroup.clientName}
                                                    </h3>
                                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                                                        <span className="font-semibold text-slate-800">
                                                            Pedido #{activeGroup.sequenceId || 'S/N'}
                                                        </span>
                                                        <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                                            Ref: {activeGroup.referenceInvoiceNumber || 'Pendiente'}
                                                        </span>
                                                        {activeGroup.shortPqrId && (
                                                            <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                                                PQR #{activeGroup.shortPqrId.toUpperCase()}
                                                            </span>
                                                        )}
                                                        {activeGroup.createdAt && (
                                                            <span className="text-slate-400">
                                                                · {formatBogotaDate(activeGroup.createdAt)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="shrink-0 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-right">
                                                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                                        Valor Nota Crédito
                                                    </div>
                                                    <div className="text-2xl font-extrabold text-slate-900 tabular-nums leading-tight mt-0.5">
                                                        {formatMoney(activeGroup.totalAmount)}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Estado OPS Devoluciones (1 sola línea compacta) */}
                                            {activeOpsEvidence && (
                                                <div
                                                    className={`px-3 py-2 rounded-lg border flex items-center gap-2.5 text-xs ${
                                                        activeOpsEvidence.status === 'verified_returned'
                                                            ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                                                            : 'bg-amber-50/80 border-amber-200 text-amber-900'
                                                    }`}
                                                >
                                                    <PackageCheck
                                                        size={15}
                                                        className={
                                                            activeOpsEvidence.status === 'verified_returned'
                                                                ? 'text-emerald-600 shrink-0'
                                                                : 'text-amber-600 shrink-0'
                                                        }
                                                    />
                                                    <span className="font-medium truncate">
                                                        <strong className="font-semibold">OPS Devoluciones:</strong>{' '}
                                                        {activeOpsEvidence.detailMessage
                                                            .replace(/\s*\[RETORNO_FISICO:\s*(SI|NO)\]/gi, '')
                                                            .trim()}
                                                    </span>
                                                </div>
                                            )}

                                            {/* Tabla de ítems */}
                                            <div className="rounded-xl border border-slate-200 overflow-hidden">
                                                <table className="w-full border-collapse text-xs">
                                                    <thead>
                                                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                                                            <th className="px-3.5 py-2.5 text-left font-semibold">
                                                                Producto (#ID)
                                                            </th>
                                                            <th className="px-3.5 py-2.5 text-right font-semibold">
                                                                Cant.
                                                            </th>
                                                            <th className="px-3.5 py-2.5 text-right font-semibold">
                                                                Valor
                                                            </th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100">
                                                        {activeGroup.rows.map((r) => (
                                                            <tr key={r.id}>
                                                                <td className="px-3.5 py-2.5 text-slate-900">
                                                                    <div className="font-semibold">
                                                                        {r.products?.accounting_id
                                                                            ? `#${r.products.accounting_id} `
                                                                            : ''}
                                                                        {r.products?.name || 'Ajuste Financiero Global'}
                                                                    </div>
                                                                    {r.reason && (
                                                                        <div className="text-xs text-slate-500 mt-0.5 leading-snug">
                                                                            {r.reason}
                                                                        </div>
                                                                    )}
                                                                </td>
                                                                <td className="px-3.5 py-2.5 text-right text-slate-700 tabular-nums whitespace-nowrap align-top">
                                                                    {r.quantity_returned}{' '}
                                                                    {r.products?.unit_of_measure || 'Ud'}
                                                                </td>
                                                                <td className="px-3.5 py-2.5 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap align-top">
                                                                    {formatMoney(Number(r.calculated_amount || 0))}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>

                                            {/* Informe & Evidencias de Calidad (PQR) */}
                                            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
                                                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                                                    <FileText size={14} className="text-slate-500" />
                                                    <span>Informe &amp; Evidencias de Calidad (PQR)</span>
                                                </div>

                                                {activePqr ? (
                                                    <div className="text-xs text-slate-700 space-y-2">
                                                        <div>
                                                            <span className="font-semibold text-slate-900">
                                                                Asunto:
                                                            </span>{' '}
                                                            {activePqr.subject || 'Sin asunto'}
                                                        </div>
                                                        {activePqr.description && (
                                                            <div className="leading-relaxed">
                                                                <span className="font-semibold text-slate-900">
                                                                    Descripción:
                                                                </span>{' '}
                                                                {activePqr.description}
                                                            </div>
                                                        )}

                                                        {(activePqr.primary_photo_url ||
                                                            (activePqr.additional_photos &&
                                                                activePqr.additional_photos.length > 0) ||
                                                            activeGroup.rows.some((r) => r.photo_url)) && (
                                                            <div className="flex flex-wrap gap-2 pt-0.5">
                                                                {activePqr.primary_photo_url && (
                                                                    <a
                                                                        href={activePqr.primary_photo_url}
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                                                                    >
                                                                        Evidencia Principal <ExternalLink size={11} />
                                                                    </a>
                                                                )}
                                                                {(activePqr.additional_photos || []).map(
                                                                    (url, idx) => (
                                                                        <a
                                                                            key={idx}
                                                                            href={url}
                                                                            target="_blank"
                                                                            rel="noreferrer"
                                                                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                                                                        >
                                                                            Foto Adicional {idx + 1}{' '}
                                                                            <ExternalLink size={11} />
                                                                        </a>
                                                                    )
                                                                )}
                                                                {activeGroup.rows
                                                                    .filter((r) => r.photo_url)
                                                                    .map((r, idx) => (
                                                                        <a
                                                                            key={r.id}
                                                                            href={r.photo_url!}
                                                                            target="_blank"
                                                                            rel="noreferrer"
                                                                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                                                                        >
                                                                            Soporte Devolución {idx + 1}{' '}
                                                                            <ExternalLink size={11} />
                                                                        </a>
                                                                    ))}
                                                            </div>
                                                        )}

                                                        {activePqr.resolution_notes && (
                                                            <div className="pt-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        setIsTechLogExpanded((prev) => !prev)
                                                                    }
                                                                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                                                                >
                                                                    {isTechLogExpanded ? (
                                                                        <>
                                                                            <ChevronUp size={14} />
                                                                            <span>Ocultar dictamen técnico</span>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <ChevronDown size={14} />
                                                                            <span>Ver dictamen técnico completo</span>
                                                                        </>
                                                                    )}
                                                                </button>
                                                                {isTechLogExpanded && (
                                                                    <div className="mt-2 whitespace-pre-wrap break-words text-xs text-slate-600 bg-white border border-slate-200 rounded-lg p-3 leading-relaxed">
                                                                        {activePqr.resolution_notes}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="text-xs text-slate-500">
                                                        {activeGroup.rows[0]?.notes ||
                                                            activeGroup.rows[0]?.reason ||
                                                            'Sin detalle adicional de Calidad.'}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Panel de rechazo progresivo */}
                                            {isRejectDrawerOpen && (
                                                <div className="rounded-xl border border-red-200 bg-red-50/60 p-3.5 space-y-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <label
                                                            htmlFor="nc-reject-reason"
                                                            className="text-xs font-bold text-red-900"
                                                        >
                                                            Motivo de rechazo (reabrirá la PQRS como URGENTE en Calidad)
                                                        </label>
                                                        <span className="text-[11px] font-medium text-red-700 tabular-nums">
                                                            {rejectReason.trim().length}/5 mín.
                                                        </span>
                                                    </div>
                                                    <textarea
                                                        id="nc-reject-reason"
                                                        autoFocus
                                                        value={rejectReason}
                                                        onChange={(e) => setRejectReason(e.target.value)}
                                                        rows={2}
                                                        placeholder="Ej. Falta evidencia física de devolución en bodega o el valor acreditado supera lo facturado..."
                                                        className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-400 resize-y"
                                                    />
                                                </div>
                                            )}

                                            {ncFeedback && (
                                                <div
                                                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold ${
                                                        ncFeedback.type === 'success'
                                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                                            : 'bg-red-50 border-red-200 text-red-800'
                                                    }`}
                                                >
                                                    {ncFeedback.message}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Footer fijo */}
                                    <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap shrink-0">
                                        <button
                                            type="button"
                                            onClick={closeNcModal}
                                            disabled={reviewingAction !== null}
                                            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            Cerrar
                                        </button>

                                        <div className="flex items-center gap-2.5 flex-wrap">
                                            {!isRejectDrawerOpen ? (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setNcFeedback(null);
                                                            setIsRejectDrawerOpen(true);
                                                        }}
                                                        disabled={reviewingAction !== null}
                                                        className="px-3.5 py-2 rounded-lg bg-white border border-red-300 text-xs font-bold text-red-700 hover:bg-red-50 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                                                    >
                                                        <XCircle size={14} />
                                                        <span>Rechazar y Reabrir PQRS</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleReviewDecision('approve')}
                                                        disabled={reviewingAction !== null}
                                                        className="px-4 py-2 rounded-lg bg-[#0D7A57] hover:bg-[#095E43] text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
                                                    >
                                                        <ShieldCheck size={14} />
                                                        <span>
                                                            {reviewingAction === 'approve'
                                                                ? 'Aprobando...'
                                                                : 'Aprobar Nota Crédito'}
                                                        </span>
                                                    </button>
                                                </>
                                            ) : (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsRejectDrawerOpen(false);
                                                            setRejectReason('');
                                                            setNcFeedback(null);
                                                        }}
                                                        disabled={reviewingAction !== null}
                                                        className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
                                                    >
                                                        Cancelar rechazo
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleReviewDecision('reject')}
                                                        disabled={
                                                            reviewingAction !== null ||
                                                            rejectReason.trim().length < 5
                                                        }
                                                        className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
                                                    >
                                                        <XCircle size={14} />
                                                        <span>
                                                            {reviewingAction === 'reject'
                                                                ? 'Rechazando...'
                                                                : 'Confirmar Rechazo'}
                                                        </span>
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </>
                            )
                        )}
                    </div>
                </div>
            )}
        </>
    );
}
