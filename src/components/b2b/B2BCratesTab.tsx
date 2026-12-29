'use client';

import React, { useState, useMemo, useEffect, useRef, useDeferredValue } from 'react';
import {
    Package,
    Truck,
    CheckCircle2,
    AlertTriangle,
    RotateCcw,
    ExternalLink,
    Search,
    X,
    FileSpreadsheet,
    RotateCw,
    Clock,
    Building2,
    FileText,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
} from 'lucide-react';
import { addBogotaDays, diffBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import type { B2BCratesInfo } from '@/lib/b2b/b2bDashboardTypes';
import {
    classifyCrateMovement,
    formatCrateOrderReference,
    matchesCrateOmnibox,
    type B2BCrateBranchSummary,
    type B2BCrateMovementBucket,
    type B2BCrateMovementRow,
    type B2BCratePendingPickup,
} from '@/lib/b2b/b2bCratesUtils';

type CratePeriodFilter = 'all' | '30d' | 'this_month' | 'last_month';
type CrateSortField = 'created_at' | 'delivered_qty' | 'received_qty' | 'balance_after';
type SortDir = 'asc' | 'desc' | null;

interface B2BCratesTabProps {
    cratesInfo: B2BCratesInfo;
    crateMovements: B2BCrateMovementRow[];
    isLoadingCrateMovements: boolean;
    cratesError?: string | null;
    onRetryCrates?: () => void;
    canRequestPickup?: boolean;
    isMultiBranchScope?: boolean;
    byBranch?: B2BCrateBranchSummary[];
    pendingPickups?: B2BCratePendingPickup[];
    hasMore?: boolean;
    onSelectBranch?: (branchId: string) => void;
    onViewOrder?: (orderId: string) => void;
    onOpenPickupModal: () => void;
}

const B2BCratesTab = React.memo(function B2BCratesTab({
    cratesInfo,
    crateMovements,
    isLoadingCrateMovements,
    cratesError = null,
    onRetryCrates,
    canRequestPickup = true,
    isMultiBranchScope = false,
    byBranch = [],
    pendingPickups = [],
    hasMore = false,
    onSelectBranch,
    onViewOrder,
    onOpenPickupModal,
}: B2BCratesTabProps) {
    const [searchText, setSearchText] = useState('');
    const deferredSearch = useDeferredValue(searchText);
    const [bucketFilter, setBucketFilter] = useState<B2BCrateMovementBucket>('all');
    const [periodFilter, setPeriodFilter] = useState<CratePeriodFilter>('all');
    const [sortField, setSortField] = useState<CrateSortField | null>(null);
    const [sortDir, setSortDir] = useState<SortDir>(null);
    const [isExporting, setIsExporting] = useState(false);

    const searchInputRef = useRef<HTMLInputElement>(null);
    const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);

    const todayBogota = useMemo(() => getBogotaDateString(), []);

    useEffect(() => {
        if (!toolbarEl) {
            document.documentElement.style.removeProperty('--b2b-crates-toolbar-height');
            return;
        }
        const update = () => {
            document.documentElement.style.setProperty('--b2b-crates-toolbar-height', `${toolbarEl.offsetHeight}px`);
        };
        update();
        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(update);
            ro.observe(toolbarEl);
        }
        return () => {
            ro?.disconnect();
            document.documentElement.style.removeProperty('--b2b-crates-toolbar-height');
        };
    }, [toolbarEl]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const activeEl = document.activeElement as HTMLElement | null;
            if (
                e.key === '/' &&
                activeEl?.tagName !== 'INPUT' &&
                activeEl?.tagName !== 'TEXTAREA' &&
                activeEl?.tagName !== 'SELECT' &&
                !activeEl?.isContentEditable
            ) {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    // Pre-computar clasificación, referencia y fecha formateada en America/Bogota
    const enrichedMovements = useMemo(() => {
        return (crateMovements || []).map((mov) => {
            const classification = classifyCrateMovement(mov);
            const ref = formatCrateOrderReference(mov);
            const bogotaDay = mov.created_at ? getBogotaDateString(mov.created_at) : '';
            const formattedDate = mov.created_at
                ? formatBogotaDate(
                      mov.created_at,
                      { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
                      '—'
                  )
                : '—';
            return {
                mov,
                classification,
                ref,
                bogotaDay,
                formattedDate,
            };
        });
    }, [crateMovements]);

    const periodMatched = useMemo(() => {
        if (periodFilter === 'all') return enrichedMovements;
        if (periodFilter === '30d') {
            const minDay = addBogotaDays(todayBogota, -30);
            return enrichedMovements.filter((e) => !e.bogotaDay || e.bogotaDay >= minDay);
        }
        const [yStr, mStr] = todayBogota.split('-');
        const thisMonthPrefix = `${yStr}-${mStr}`;
        if (periodFilter === 'this_month') {
            return enrichedMovements.filter((e) => e.bogotaDay.startsWith(thisMonthPrefix));
        }
        const yNum = Number(yStr);
        const mNum = Number(mStr);
        const prevY = mNum === 1 ? yNum - 1 : yNum;
        const prevM = mNum === 1 ? 12 : mNum - 1;
        const lastMonthPrefix = `${prevY}-${String(prevM).padStart(2, '0')}`;
        return enrichedMovements.filter((e) => e.bogotaDay.startsWith(lastMonthPrefix));
    }, [enrichedMovements, periodFilter, todayBogota]);

    const searchMatched = useMemo(() => {
        if (!deferredSearch.trim()) return periodMatched;
        return periodMatched.filter((e) => matchesCrateOmnibox(e.mov, deferredSearch));
    }, [periodMatched, deferredSearch]);

    const bucketTelemetry = useMemo(() => {
        const totals: Record<B2BCrateMovementBucket, number> = {
            all: periodMatched.length,
            exchange: 0,
            delivery: 0,
            pickup: 0,
            adjustment: 0,
        };
        const matched: Record<B2BCrateMovementBucket, number> = {
            all: searchMatched.length,
            exchange: 0,
            delivery: 0,
            pickup: 0,
            adjustment: 0,
        };
        for (const e of periodMatched) {
            totals[e.classification.bucket] += 1;
        }
        for (const e of searchMatched) {
            matched[e.classification.bucket] += 1;
        }
        return { totals, matched };
    }, [periodMatched, searchMatched]);

    const visibleRows = useMemo(() => {
        const base =
            bucketFilter === 'all'
                ? searchMatched
                : searchMatched.filter((e) => e.classification.bucket === bucketFilter);

        if (!sortField || !sortDir) return base;
        const dir = sortDir === 'asc' ? 1 : -1;
        return [...base].sort((a, b) => {
            if (sortField === 'created_at') {
                return (new Date(a.mov.created_at).getTime() - new Date(b.mov.created_at).getTime()) * dir;
            }
            const va = Number((a.mov as any)[sortField] || 0);
            const vb = Number((b.mov as any)[sortField] || 0);
            return (va - vb) * dir;
        });
    }, [searchMatched, bucketFilter, sortField, sortDir]);

    const periodFlow = useMemo(() => {
        let delivered = 0;
        let received = 0;
        for (const r of visibleRows) {
            delivered += Number(r.mov.delivered_qty || 0);
            received += Number(r.mov.received_qty || 0);
        }
        return { delivered, received };
    }, [visibleRows]);

    const lastPickupInfo = useMemo(() => {
        const hit = enrichedMovements.find(
            (e) =>
                Number(e.mov.received_qty || 0) > 0 ||
                e.classification.bucket === 'pickup' ||
                e.classification.bucket === 'exchange'
        );
        if (!hit || !hit.bogotaDay) return { dateLabel: 'Sin registros', ageLabel: 'Sin devoluciones previas' };
        const days = Math.max(0, diffBogotaDays(hit.bogotaDay, todayBogota));
        return {
            dateLabel: formatBogotaDate(hit.bogotaDay, undefined, 'Sin registros'),
            ageLabel: days === 0 ? 'Hoy' : `Hace ${days} ${days === 1 ? 'día' : 'días'}`,
        };
    }, [enrichedMovements, todayBogota]);

    const toggleSort = (field: CrateSortField) => {
        if (sortField !== field) {
            setSortField(field);
            setSortDir('asc');
        } else if (sortDir === 'asc') {
            setSortDir('desc');
        } else {
            setSortField(null);
            setSortDir(null);
        }
    };

    const renderSortIcon = (field: CrateSortField) => {
        if (sortField !== field || !sortDir) return <ArrowUpDown size={13} style={{ opacity: 0.45 }} />;
        return sortDir === 'asc' ? <ArrowUp size={13} color="#0D7A57" /> : <ArrowDown size={13} color="#0D7A57" />;
    };

    const handleExportExcel = async () => {
        if (visibleRows.length === 0 || isExporting) return;
        setIsExporting(true);
        try {
            const XLSX = await import('xlsx');
            const rows = visibleRows.map(({ mov, classification, ref, formattedDate }) => ({
                Fecha: formattedDate,
                ...(isMultiBranchScope ? { Sede: mov.branch_name || '' } : {}),
                Tipo: classification.label,
                Referencia: ref.label,
                Entregadas: Number(mov.delivered_qty || 0),
                Recogidas: Number(mov.received_qty || 0),
                'Saldo Resultante': mov.balance_after != null ? Number(mov.balance_after) : '',
                Notas: mov.notes || '',
            }));
            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Kardex_Canastillas');
            XLSX.writeFile(wb, `Canastillas_Kardex_${todayBogota}.xlsx`);
        } catch (err) {
            console.error('Error exportando Kardex de canastillas:', err);
            (window as any).showToast?.('No se pudo exportar el extracto de canastillas.', 'error');
        } finally {
            setIsExporting(false);
        }
    };

    const isHonestZeroMode =
        !cratesInfo.needsCrates &&
        cratesInfo.crateBalance === 0 &&
        crateMovements.length === 0 &&
        pendingPickups.length === 0;

    const renderMovementBadge = (kind: ReturnType<typeof classifyCrateMovement>['kind'], label: string) => {
        if (kind === 'exchange') {
            return (
                <span style={{ fontSize: '0.72rem', padding: '3px 8px', borderRadius: '6px', backgroundColor: '#EFF6FF', color: '#1E40AF', fontWeight: 800, border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <RotateCcw size={11} /> {label}
                </span>
            );
        }
        if (kind === 'yard_return' || kind === 'warehouse_return' || kind === 'pickup') {
            return (
                <span style={{ fontSize: '0.72rem', padding: '3px 8px', borderRadius: '6px', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: 800, border: '1px solid #A7F3D0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <CheckCircle2 size={11} /> {label}
                </span>
            );
        }
        if (kind === 'delivery') {
            return (
                <span style={{ fontSize: '0.72rem', padding: '3px 8px', borderRadius: '6px', backgroundColor: '#FEF2F2', color: '#991B1B', fontWeight: 800, border: '1px solid #FCA5A5', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <Package size={11} /> {label}
                </span>
            );
        }
        if (kind === 'damage') {
            return (
                <span style={{ fontSize: '0.72rem', padding: '3px 8px', borderRadius: '6px', backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: 800, border: '1px solid #FCD34D', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <AlertTriangle size={11} /> {label}
                </span>
            );
        }
        return (
            <span style={{ fontSize: '0.72rem', padding: '3px 8px', borderRadius: '6px', backgroundColor: '#F1F5F9', color: '#334155', fontWeight: 800, border: '1px solid #CBD5E1', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                {label}
            </span>
        );
    };

    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 'var(--radius-lg)',
                padding: '1.75rem 2rem',
                border: '1px solid #E2E8F0',
                boxShadow: 'var(--shadow-lg)',
                overflow: 'visible',
            }}
        >
            {/* Header 1 fila */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                    <h2
                        style={{
                            margin: 0,
                            fontSize: '1.45rem',
                            fontWeight: 900,
                            fontFamily: 'var(--font-outfit), sans-serif',
                            color: '#0F172A',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                        }}
                    >
                        <Package size={24} color="#0D7A57" /> Mis Canastillas de Logística
                    </h2>
                    <p style={{ color: '#475569', margin: '0.25rem 0 0', fontSize: '0.88rem', fontWeight: 500 }}>
                        Control de canastillas plásticas en custodia, historial de entregas y solicitudes de recogida.
                    </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    {canRequestPickup && (
                        <button
                            type="button"
                            onClick={onOpenPickupModal}
                            disabled={cratesInfo.crateBalance <= 0}
                            title={
                                cratesInfo.crateBalance <= 0
                                    ? 'No tienes canastillas pendientes por devolver'
                                    : 'Programar recogida de canastillas vacías'
                            }
                            style={{
                                padding: '0.55rem 1.05rem',
                                borderRadius: '10px',
                                backgroundColor: cratesInfo.crateBalance <= 0 ? '#CBD5E1' : '#0D7A57',
                                color: cratesInfo.crateBalance <= 0 ? '#334155' : '#FFFFFF',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: cratesInfo.crateBalance <= 0 ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '7px',
                                border: 'none',
                            }}
                        >
                            <Truck size={16} /> Solicitar Recogida de Vacías
                        </button>
                    )}
                </div>
            </div>

            {cratesError ? (
                <div
                    style={{
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        borderRadius: '14px',
                        padding: '1.5rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '1rem',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#991B1B', fontWeight: 700, fontSize: '0.9rem' }}>
                        <AlertTriangle size={20} /> {cratesError}
                    </div>
                    {onRetryCrates && (
                        <button
                            type="button"
                            onClick={onRetryCrates}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '0.5rem 1rem',
                                borderRadius: '8px',
                                border: '1px solid #FCA5A5',
                                backgroundColor: '#FFFFFF',
                                color: '#991B1B',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                            }}
                        >
                            <RotateCw size={14} /> Reintentar
                        </button>
                    )}
                </div>
            ) : (
                <>
                    {/* 4 KPIs sin duplicación */}
                    <div className="b2b-crates-kpi-grid">
                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#065F46', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Saldo en Custodia
                            </div>
                            <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#065F46', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                {cratesInfo.crateBalance} <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>und</span>
                            </div>
                            <div style={{ fontSize: '0.73rem', color: cratesInfo.crateBalance > 40 ? '#92400E' : '#047857', fontWeight: 700, marginTop: '4px' }}>
                                {cratesInfo.crateBalance === 0
                                    ? 'Sin canastillas pendientes'
                                    : cratesInfo.crateBalance > 40
                                        ? 'Retención alta (> 40 und)'
                                        : 'Saldo en rango normal'}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Flujo del Período
                            </div>
                            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', marginTop: '6px', fontVariantNumeric: 'tabular-nums', display: 'flex', gap: '0.75rem', alignItems: 'baseline' }}>
                                <span style={{ color: '#B91C1C' }}>+{periodFlow.delivered}</span>
                                <span style={{ color: '#475569', fontSize: '0.85rem' }}>/</span>
                                <span style={{ color: '#047857' }}>-{periodFlow.received}</span>
                            </div>
                            <div style={{ fontSize: '0.73rem', color: '#475569', fontWeight: 600, marginTop: '4px' }}>
                                {hasMore ? 'Últimos 100 mov. · Entregadas / Recogidas' : 'Entregadas / Recogidas'}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Última Recogida
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', marginTop: '6px' }}>
                                {lastPickupInfo.dateLabel}
                            </div>
                            <div style={{ fontSize: '0.73rem', color: '#475569', fontWeight: 600, marginTop: '4px' }}>
                                {lastPickupInfo.ageLabel}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Recogidas Solicitadas
                            </div>
                            <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#0F172A', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                {pendingPickups.length}
                            </div>
                            <div style={{ fontSize: '0.73rem', color: '#475569', fontWeight: 600, marginTop: '4px' }}>
                                {pendingPickups.length > 0 ? 'En programación logística' : 'Sin solicitudes abiertas'}
                            </div>
                        </div>
                    </div>

                    {/* Desglose por sede en vista matriz consolidada */}
                    {isMultiBranchScope && byBranch.length > 1 && (
                        <div style={{ marginBottom: '1rem', padding: '0.85rem 1rem', borderRadius: '12px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.55rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Building2 size={14} color="#0D7A57" /> Saldo por Sede
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                {byBranch.map((b) => (
                                    <button
                                        key={b.profileId}
                                        type="button"
                                        onClick={() => onSelectBranch?.(b.profileId)}
                                        style={{
                                            padding: '0.42rem 0.8rem',
                                            borderRadius: '10px',
                                            border: '1px solid #CBD5E1',
                                            backgroundColor: '#FFFFFF',
                                            color: '#0F172A',
                                            fontSize: '0.78rem',
                                            fontWeight: 700,
                                            cursor: onSelectBranch ? 'pointer' : 'default',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                        }}
                                    >
                                        <span>{b.branchName}</span>
                                        <span style={{ fontWeight: 900, color: b.crateBalance > 0 ? '#065F46' : '#475569' }}>
                                            {b.crateBalance} und
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Franja de recogidas activas */}
                    {pendingPickups.length > 0 && (
                        <div style={{ marginBottom: '1rem', padding: '0.8rem 1rem', borderRadius: '12px', border: '1px solid #A7F3D0', backgroundColor: '#ECFDF5', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#065F46', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Clock size={14} /> Solicitudes de recogida en trámite ({pendingPickups.length})
                            </div>
                            {pendingPickups.map((p) => (
                                <div key={p.id} style={{ fontSize: '0.78rem', color: '#065F46', fontWeight: 600 }}>
                                    • <strong>{p.subject}</strong>
                                    {p.branchName ? ` (${p.branchName})` : ''} · Radicada el{' '}
                                    {formatBogotaDate(p.createdAt, { day: '2-digit', month: 'short', year: 'numeric' }, '')}
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Modo Honesto en Cero */}
                    {!isLoadingCrateMovements && isHonestZeroMode ? (
                        <div
                            style={{
                                backgroundColor: '#F8FAFC',
                                borderRadius: '16px',
                                padding: '2.5rem 1.75rem',
                                border: '1px solid #E2E8F0',
                                textAlign: 'center',
                            }}
                        >
                            <Package size={38} color="#475569" style={{ margin: '0 auto 0.75rem', display: 'block' }} />
                            <div style={{ fontWeight: 900, color: '#0F172A', fontSize: '1.05rem' }}>
                                Sin comodato de canastillas activo · Saldo 0 und
                            </div>
                            <p style={{ fontSize: '0.85rem', color: '#475569', margin: '0.45rem auto 0', maxWidth: '520px', lineHeight: 1.5 }}>
                                Tu operación actual no registra canastillas plásticas en comodato ni movimientos pendientes en Kardex. Cuando se habilite el control de canastillas en tus entregas, verás aquí cada movimiento en tiempo real.
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* Toolbar Sticky 1 fila */}
                            <div
                                ref={setToolbarEl}
                                className="b2b-crates-sticky-toolbar"
                                style={{
                                    padding: '0.75rem 0.9rem',
                                    border: '1px solid #E2E8F0',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.65rem',
                                    flexWrap: 'wrap',
                                }}
                            >
                                <div style={{ position: 'relative', flex: '1 1 230px', minWidth: '200px' }}>
                                    <Search size={15} color="#0D7A57" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                    <input
                                        ref={searchInputRef}
                                        type="text"
                                        placeholder="Buscar por remisión, nota o sede..."
                                        value={searchText}
                                        onChange={(e) => setSearchText(e.target.value)}
                                        style={{
                                            width: '100%',
                                            padding: '0.46rem 2.7rem 0.46rem 2.15rem',
                                            borderRadius: '9px',
                                            border: '1px solid #CBD5E1',
                                            fontSize: '0.82rem',
                                            fontWeight: 600,
                                            color: '#0F172A',
                                            backgroundColor: '#F8FAFC',
                                            outline: 'none',
                                            boxSizing: 'border-box',
                                        }}
                                    />
                                    {searchText ? (
                                        <button
                                            type="button"
                                            onClick={() => setSearchText('')}
                                            aria-label="Limpiar búsqueda"
                                            style={{
                                                position: 'absolute',
                                                right: '8px',
                                                top: '50%',
                                                transform: 'translateY(-50%)',
                                                border: 'none',
                                                background: '#E2E8F0',
                                                color: '#334155',
                                                borderRadius: '50%',
                                                width: '20px',
                                                height: '20px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <X size={12} />
                                        </button>
                                    ) : (
                                        <kbd style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.7rem', fontWeight: 800, color: '#475569', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '5px', padding: '1px 6px' }}>
                                            /
                                        </kbd>
                                    )}
                                </div>

                                <div className="b2b-sticky-pills-strip" style={{ flex: '1 1 auto' }}>
                                    {(
                                        [
                                            { key: 'all', label: 'Todos' },
                                            { key: 'exchange', label: 'Canjes' },
                                            { key: 'delivery', label: 'Entregas' },
                                            { key: 'pickup', label: 'Recogidas' },
                                            { key: 'adjustment', label: 'Daños / Ajustes' },
                                        ] as { key: B2BCrateMovementBucket; label: string }[]
                                    ).map((pill) => {
                                        const active = bucketFilter === pill.key;
                                        const totalCount = bucketTelemetry.totals[pill.key];
                                        const matchCount = bucketTelemetry.matched[pill.key];
                                        return (
                                            <button
                                                key={pill.key}
                                                type="button"
                                                onClick={() => setBucketFilter(pill.key)}
                                                style={{
                                                    padding: '0.36rem 0.72rem',
                                                    borderRadius: '999px',
                                                    border: active ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                                    backgroundColor: active ? '#0D7A57' : '#FFFFFF',
                                                    color: active ? '#FFFFFF' : '#334155',
                                                    fontWeight: 800,
                                                    fontSize: '0.74rem',
                                                    cursor: 'pointer',
                                                    whiteSpace: 'nowrap',
                                                    flexShrink: 0,
                                                }}
                                            >
                                                {pill.label} ({deferredSearch ? `${matchCount}/${totalCount}` : totalCount})
                                            </button>
                                        );
                                    })}
                                </div>

                                <select
                                    aria-label="Período"
                                    value={periodFilter}
                                    onChange={(e) => setPeriodFilter(e.target.value as CratePeriodFilter)}
                                    style={{
                                        padding: '0.42rem 0.75rem',
                                        borderRadius: '9px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#FFFFFF',
                                        color: '#0F172A',
                                        fontWeight: 700,
                                        fontSize: '0.78rem',
                                        cursor: 'pointer',
                                        flexShrink: 0,
                                    }}
                                >
                                    <option value="all">Todo el historial</option>
                                    <option value="30d">Últimos 30 días</option>
                                    <option value="this_month">Este mes</option>
                                    <option value="last_month">Mes pasado</option>
                                </select>

                                <button
                                    type="button"
                                    onClick={handleExportExcel}
                                    disabled={isExporting || visibleRows.length === 0}
                                    title="Exportar Kardex a Excel (.xlsx)"
                                    aria-label="Exportar Kardex a Excel (.xlsx)"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        padding: '0.45rem',
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#FFFFFF',
                                        color: visibleRows.length === 0 ? '#94A3B8' : '#0D7A57',
                                        cursor: visibleRows.length === 0 ? 'not-allowed' : 'pointer',
                                        flexShrink: 0,
                                    }}
                                >
                                    <FileSpreadsheet size={16} strokeWidth={2.2} />
                                </button>
                            </div>

                            {/* Tabla Desktop Sticky */}
                            <div className="b2b-crates-desktop-table b2b-crates-table-wrap" style={{ border: '1px solid #E2E8F0', borderRadius: '0 0 12px 12px' }}>
                                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.84rem' }}>
                                    <thead>
                                        <tr>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left' }}>
                                                <button type="button" onClick={() => toggleSort('created_at')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase' }}>
                                                    Fecha {renderSortIcon('created_at')}
                                                </button>
                                            </th>
                                            {isMultiBranchScope && (
                                                <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left', textTransform: 'uppercase' }}>
                                                    Sede
                                                </th>
                                            )}
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left', textTransform: 'uppercase' }}>
                                                Movimiento
                                            </th>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left', textTransform: 'uppercase' }}>
                                                Referencia / Remisión
                                            </th>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'right' }}>
                                                <button type="button" onClick={() => toggleSort('delivered_qty')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase', marginLeft: 'auto' }}>
                                                    Entregadas {renderSortIcon('delivered_qty')}
                                                </button>
                                            </th>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'right' }}>
                                                <button type="button" onClick={() => toggleSort('received_qty')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase', marginLeft: 'auto' }}>
                                                    Recogidas {renderSortIcon('received_qty')}
                                                </button>
                                            </th>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'right' }}>
                                                <button type="button" onClick={() => toggleSort('balance_after')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase', marginLeft: 'auto' }}>
                                                    Saldo {renderSortIcon('balance_after')}
                                                </button>
                                            </th>
                                            <th className="b2b-crates-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'center', textTransform: 'uppercase' }}>
                                                Soporte
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {isLoadingCrateMovements ? (
                                            <tr>
                                                <td colSpan={isMultiBranchScope ? 8 : 7} style={{ textAlign: 'center', padding: '2.5rem', color: '#475569', fontWeight: 600 }}>
                                                    Cargando historial de canastillas...
                                                </td>
                                            </tr>
                                        ) : visibleRows.length === 0 ? (
                                            <tr>
                                                <td colSpan={isMultiBranchScope ? 8 : 7} style={{ textAlign: 'center', padding: '2.5rem', color: '#475569', fontWeight: 600 }}>
                                                    No hay movimientos que coincidan con el filtro seleccionado.
                                                </td>
                                            </tr>
                                        ) : (
                                            visibleRows.map(({ mov, classification, ref, formattedDate }) => {
                                                const delivered = Number(mov.delivered_qty || 0);
                                                const received = Number(mov.received_qty || 0);
                                                return (
                                                    <tr key={mov.id} style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: '#FFFFFF' }}>
                                                        <td style={{ padding: '0.75rem 0.9rem', color: '#334155', fontWeight: 600, fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                                                            {formattedDate}
                                                        </td>
                                                        {isMultiBranchScope && (
                                                            <td style={{ padding: '0.75rem 0.9rem', color: '#0F172A', fontWeight: 700, fontSize: '0.8rem' }}>
                                                                {mov.branch_name || '—'}
                                                            </td>
                                                        )}
                                                        <td style={{ padding: '0.75rem 0.9rem' }}>
                                                            {renderMovementBadge(classification.kind, classification.label)}
                                                        </td>
                                                        <td style={{ padding: '0.75rem 0.9rem', fontWeight: 800, color: '#0F172A' }}>
                                                            {ref.orderId && onViewOrder ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => onViewOrder(ref.orderId!)}
                                                                    style={{ border: 'none', background: 'none', padding: 0, color: '#0D7A57', fontWeight: 800, cursor: 'pointer', textDecoration: 'underline', fontSize: '0.84rem' }}
                                                                >
                                                                    {ref.label}
                                                                </button>
                                                            ) : (
                                                                ref.label
                                                            )}
                                                        </td>
                                                        <td style={{ padding: '0.75rem 0.9rem', textAlign: 'right', color: delivered > 0 ? '#B91C1C' : '#475569', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                                                            {delivered > 0 ? `+${delivered} und` : '—'}
                                                        </td>
                                                        <td style={{ padding: '0.75rem 0.9rem', textAlign: 'right', color: received > 0 ? '#047857' : '#475569', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                                                            {received > 0 ? `-${received} und` : '—'}
                                                        </td>
                                                        <td style={{ padding: '0.75rem 0.9rem', textAlign: 'right', color: '#0F172A', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
                                                            {mov.balance_after != null ? `${mov.balance_after} und` : '—'}
                                                        </td>
                                                        <td style={{ padding: '0.75rem 0.9rem', textAlign: 'center' }}>
                                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                                                                {ref.orderId && onViewOrder && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => onViewOrder(ref.orderId!)}
                                                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', color: '#0F172A', fontSize: '0.72rem', fontWeight: 800, cursor: 'pointer' }}
                                                                    >
                                                                        <FileText size={12} color="#0D7A57" /> Remisión
                                                                    </button>
                                                                )}
                                                                {mov.evidence_url && (
                                                                    <a
                                                                        href={mov.evidence_url}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: '#0D7A57', fontWeight: 800, textDecoration: 'none' }}
                                                                    >
                                                                        <ExternalLink size={12} /> Foto
                                                                    </a>
                                                                )}
                                                                {!ref.orderId && !mov.evidence_url && (
                                                                    <span style={{ color: '#475569', fontWeight: 700 }}>—</span>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            {/* Vista Mobile Cards < 768px */}
                            <div className="b2b-crates-mobile-cards" style={{ marginTop: '0.75rem' }}>
                                {visibleRows.map(({ mov, classification, ref, formattedDate }) => {
                                    const delivered = Number(mov.delivered_qty || 0);
                                    const received = Number(mov.received_qty || 0);
                                    return (
                                        <div key={`m_${mov.id}`} style={{ border: '1px solid #E2E8F0', borderRadius: '14px', padding: '0.9rem 1rem', backgroundColor: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                                {renderMovementBadge(classification.kind, classification.label)}
                                                <span style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 600 }}>{formattedDate}</span>
                                            </div>
                                            <div style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.9rem' }}>{ref.label}</div>
                                            {isMultiBranchScope && mov.branch_name && (
                                                <div style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 600 }}>{mov.branch_name}</div>
                                            )}
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', fontWeight: 800 }}>
                                                <span style={{ color: delivered > 0 ? '#B91C1C' : '#475569' }}>Entregadas: {delivered > 0 ? `+${delivered}` : '—'}</span>
                                                <span style={{ color: received > 0 ? '#047857' : '#475569' }}>Recogidas: {received > 0 ? `-${received}` : '—'}</span>
                                                <span style={{ color: '#0F172A' }}>Saldo: {mov.balance_after != null ? mov.balance_after : '—'}</span>
                                            </div>
                                            {(ref.orderId || mov.evidence_url) && (
                                                <div style={{ display: 'flex', gap: '0.5rem', paddingTop: '0.25rem' }}>
                                                    {ref.orderId && onViewOrder && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onViewOrder(ref.orderId!)}
                                                            style={{ padding: '0.4rem 0.75rem', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', color: '#0F172A', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                                                        >
                                                            Ver Remisión
                                                        </button>
                                                    )}
                                                    {mov.evidence_url && (
                                                        <a
                                                            href={mov.evidence_url}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            style={{ padding: '0.4rem 0.75rem', borderRadius: '8px', border: '1px solid #A7F3D0', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: 800, fontSize: '0.76rem', textDecoration: 'none' }}
                                                        >
                                                            Ver Foto
                                                        </a>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </>
            )}
        </div>
    );
});

export default B2BCratesTab;
