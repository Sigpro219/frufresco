'use client';

import React, { useMemo, useState } from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Clock, Package, Scale, Search, Truck, Users } from 'lucide-react';
import type { CockpitItem, CockpitTrayKey } from '@/hooks/usePickingCockpitData';
import {
    groupCockpitItemsByTruck,
    UNASSIGNED_TRUCK_KEY,
    type RelayRecommendation,
} from '@/lib/ops/pickingBoardEngine';

interface PickingTrayListProps {
    activeTray: CockpitTrayKey;
    onSelectTray: (tray: CockpitTrayKey) => void;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    counts: { ready: number; missing: number; completed: number };
    items: CockpitItem[];
    truckOrder?: string[];
    selectedItemId: string | null;
    onSelectItem: (item: CockpitItem) => void;
    relayRecommendations: RelayRecommendation[];
    urgentSeverityByProduct?: Map<string, 'red' | 'amber'>;
}

export default function PickingTrayList({
    activeTray,
    onSelectTray,
    searchQuery,
    onSearchChange,
    counts,
    items,
    truckOrder = [],
    selectedItemId,
    onSelectItem,
    relayRecommendations,
    urgentSeverityByProduct,
}: PickingTrayListProps) {
    const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});

    const trays: { key: CockpitTrayKey; label: string; count: number; accent: string }[] = [
        { key: 'ready', label: 'Listos', count: counts.ready, accent: 'var(--ops-success, #10B981)' },
        { key: 'missing', label: 'Sin stock', count: counts.missing, accent: 'var(--ops-warning, #F59E0B)' },
        { key: 'completed', label: 'Completados', count: counts.completed, accent: 'var(--ops-info, #3B82F6)' },
    ];

    const truckGroups = useMemo(() => {
        if (activeTray !== 'ready') return [];
        const groups = groupCockpitItemsByTruck(items, truckOrder);
        if (!urgentSeverityByProduct || urgentSeverityByProduct.size === 0) return groups;
        return groups.map((g) => ({
            ...g,
            items: [...g.items].sort((a, b) => {
                const sevA = urgentSeverityByProduct.get(a.productId);
                const sevB = urgentSeverityByProduct.get(b.productId);
                const scoreA = sevA === 'red' ? 0 : sevA === 'amber' ? 1 : 2;
                const scoreB = sevB === 'red' ? 0 : sevB === 'amber' ? 1 : 2;
                return scoreA - scoreB;
            }),
        }));
    }, [activeTray, items, truckOrder, urgentSeverityByProduct]);

    const renderItemCard = (item: CockpitItem) => {
        const isSelected = item.id === selectedItemId;
        const isUnassigned = item.truckKey === UNASSIGNED_TRUCK_KEY;
        const isPartialReady =
            !item.isComplete &&
            item.pickedQuantity > 0 &&
            item.pickedQuantity < item.quantity &&
            item.qualityStatus !== 'red';
        const missingQty = Number(Math.max(0, item.quantity - item.pickedQuantity).toFixed(2));
        const overweightDelta =
            item.qualityStatus === 'green' && item.pickedQuantity > item.quantity
                ? Number((item.pickedQuantity - item.quantity).toFixed(2))
                : 0;
        const isWarnCard =
            isPartialReady ||
            (item.isComplete && (item.qualityStatus === 'yellow' || overweightDelta > 0));
        const isRedCard = item.isComplete && item.qualityStatus === 'red';

        return (
            <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item)}
                style={{
                    textAlign: 'left',
                    width: '100%',
                    minHeight: '64px',
                    borderRadius: '14px',
                    padding: '0.75rem 0.9rem',
                    border: isSelected
                        ? '2px solid var(--ops-accent, #10B981)'
                        : isRedCard
                          ? '1px solid var(--ops-card-danger-border)'
                          : isWarnCard
                            ? '1px solid var(--ops-card-partial-border)'
                            : '1px solid var(--ops-border)',
                    backgroundColor: isSelected
                        ? 'var(--ops-card-pending-bg)'
                        : isRedCard
                          ? 'var(--ops-card-danger-bg)'
                          : isWarnCard
                            ? 'var(--ops-card-partial-bg)'
                            : 'var(--ops-surface)',
                    color: 'var(--ops-text)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem',
                    opacity: item.isComplete ? 0.85 : 1,
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <span
                            style={{
                                padding: '0.15rem 0.5rem',
                                borderRadius: '8px',
                                backgroundColor: isUnassigned
                                    ? 'var(--ops-bg)'
                                    : 'var(--ops-info-soft, rgba(59,130,246,0.16))',
                                color: isUnassigned ? 'var(--ops-text-muted)' : 'var(--ops-info, #3B82F6)',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.25rem',
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            {isUnassigned ? <Truck size={12} /> : <Clock size={12} />}
                            {isUnassigned
                                ? 'SIN CAMIÓN'
                                : `${item.departureTime || 'Camión'} · ${item.truckKey.split(' ')[0]}`}
                        </span>
                        <span
                            style={{
                                padding: '0.15rem 0.45rem',
                                borderRadius: '8px',
                                backgroundColor: 'var(--ops-bg)',
                                color: 'var(--ops-text)',
                                border: '1px solid var(--ops-border)',
                                fontSize: '0.76rem',
                                fontWeight: 900,
                            }}
                        >
                            Bahía {item.spaceLabel}
                        </span>
                        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: 'var(--ops-text-muted)' }}>
                            [{item.clientType}]
                        </span>
                        {urgentSeverityByProduct?.has(item.productId) && (
                            <span
                                style={{
                                    padding: '0.14rem 0.45rem',
                                    borderRadius: '999px',
                                    backgroundColor:
                                        urgentSeverityByProduct.get(item.productId) === 'red'
                                            ? 'var(--ops-card-danger-bg)'
                                            : 'var(--ops-card-partial-bg)',
                                    color:
                                        urgentSeverityByProduct.get(item.productId) === 'red'
                                            ? 'var(--ops-badge-danger-text)'
                                            : 'var(--ops-badge-warn-text)',
                                    border:
                                        urgentSeverityByProduct.get(item.productId) === 'red'
                                            ? '1px solid var(--ops-badge-danger-text)'
                                            : '1px solid var(--ops-badge-warn-text)',
                                    fontSize: '0.68rem',
                                    fontWeight: 900,
                                }}
                            >
                                CAMIÓN EN RIESGO
                            </span>
                        )}
                    </div>
                    <span
                        style={{
                            fontSize: '0.95rem',
                            fontWeight: 900,
                            fontVariantNumeric: 'tabular-nums',
                            color: 'var(--ops-text)',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {isPartialReady ? `${item.pickedQuantity}/${item.quantity} ${item.remisionUnit}` : `${item.quantity} ${item.remisionUnit}`}
                    </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.94rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <Package size={15} style={{ flexShrink: 0, color: 'var(--ops-text-muted)' }} />
                        <span>
                            {item.accountingId ? `#${item.accountingId} ` : ''}
                            {item.productName}
                        </span>
                    </div>
                    {item.isComplete && (
                        isRedCard ? (
                            <AlertOctagon size={17} style={{ color: 'var(--ops-badge-danger-text)', flexShrink: 0 }} />
                        ) : isWarnCard ? (
                            <AlertTriangle size={17} style={{ color: 'var(--ops-badge-warn-text)', flexShrink: 0 }} />
                        ) : (
                            <CheckCircle2 size={17} style={{ color: 'var(--ops-pill-done-text)', flexShrink: 0 }} />
                        )
                    )}
                </div>

                {(item.structuredSpec || item.pickingNote) && (
                    <div
                        style={{
                            padding: '0.22rem 0.5rem',
                            borderRadius: '6px',
                            backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.16))',
                            border: '1px solid var(--ops-warning, #F59E0B)',
                            color: 'var(--ops-text)',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            lineHeight: 1.25,
                        }}
                    >
                        {[item.structuredSpec, item.pickingNote].filter(Boolean).join(' · ')}
                    </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--ops-text-muted)' }}>
                        {item.branchName}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                        {isPartialReady && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-pill-partial-bg)',
                                    color: 'var(--ops-pill-partial-text)',
                                    fontSize: '0.72rem',
                                    fontWeight: 900,
                                }}
                            >
                                Faltan {missingQty} {item.remisionUnit}
                            </span>
                        )}
                        {item.isComplete && item.qualityStatus === 'red' && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-card-danger-bg)',
                                    color: 'var(--ops-badge-danger-text)',
                                    border: '1px solid var(--ops-card-danger-border)',
                                    fontSize: '0.72rem',
                                    fontWeight: 900,
                                }}
                            >
                                RECHAZO
                            </span>
                        )}
                        {item.isComplete && item.qualityStatus === 'yellow' && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-pill-partial-bg)',
                                    color: 'var(--ops-badge-warn-text)',
                                    fontSize: '0.72rem',
                                    fontWeight: 900,
                                }}
                            >
                                OBSERVACIÓN
                            </span>
                        )}
                        {item.isComplete && overweightDelta > 0 && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-pill-partial-bg)',
                                    color: 'var(--ops-badge-warn-text)',
                                    fontSize: '0.72rem',
                                    fontWeight: 900,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.2rem',
                                }}
                            >
                                <Scale size={11} /> SOBREPESO +{overweightDelta}
                            </span>
                        )}
                        {item.usesFamilyStock && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.16))',
                                    color: 'var(--ops-warning, #D97706)',
                                    fontSize: '0.72rem',
                                    fontWeight: 800,
                                }}
                            >
                                Usar stock familia
                            </span>
                        )}
                        {item.plazaShortage && (
                            <span
                                style={{
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: '6px',
                                    backgroundColor: 'var(--ops-danger-soft, rgba(239,68,68,0.16))',
                                    color: 'var(--ops-danger, #EF4444)',
                                    fontSize: '0.72rem',
                                    fontWeight: 800,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.2rem',
                                }}
                            >
                                <AlertTriangle size={11} /> ESCASO EN PLAZA
                            </span>
                        )}
                        {item.supplyStage && !item.plazaShortage && (() => {
                            const isInTransit = ['EN_MUELLE', 'EN_RUTA', 'SIN_RECOGER'].includes(item.supplyStage.stage);
                            return (
                                <span
                                    style={{
                                        padding: '0.1rem 0.45rem',
                                        borderRadius: '6px',
                                        backgroundColor: isInTransit ? 'var(--ops-card-partial-bg)' : 'rgba(148, 163, 184, 0.14)',
                                        border: isInTransit ? '1px solid var(--ops-card-partial-border)' : '1px solid rgba(148, 163, 184, 0.35)',
                                        color: isInTransit ? 'var(--ops-badge-warn-text, #D97706)' : '#94A3B8',
                                        fontSize: '0.72rem',
                                        fontWeight: 800,
                                    }}
                                >
                                    {isInTransit ? `EN TRÁNSITO · ${item.supplyStage.label}` : `SIN STOCK · ${item.supplyStage.label}`} · {item.supplyStage.responsible}
                                </span>
                            );
                        })()}
                    </div>
                </div>
            </button>
        );
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', height: '100%' }}>
            {/* Relevo solo lectura desde el motor compartido de TV */}
            {relayRecommendations.length > 0 && (
                <div
                    style={{
                        backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.14))',
                        border: '1px solid var(--ops-warning, #F59E0B)',
                        borderRadius: '12px',
                        padding: '0.65rem 0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        color: 'var(--ops-text)',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                    }}
                >
                    <Users size={16} style={{ flexShrink: 0, color: 'var(--ops-warning, #F59E0B)' }} />
                    <span>
                        Sugerencia de relevo (TV): {relayRecommendations[0].freeTeamLabel.startsWith('Equipo')
                            ? relayRecommendations[0].freeTeamLabel
                            : `Equipo ${relayRecommendations[0].freeTeamLabel}`} libre — apoyar{' '}
                        {relayRecommendations[0].targetCell} (solo lectura; confirmar en TV)
                    </span>
                </div>
            )}

            {/* 3 Bandejas Inteligentes */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}>
                {trays.map((t) => {
                    const isActive = activeTray === t.key;
                    return (
                        <button
                            key={t.key}
                            type="button"
                            onClick={() => onSelectTray(t.key)}
                            style={{
                                minHeight: '48px',
                                borderRadius: '12px',
                                border: isActive ? `2px solid ${t.accent}` : '1px solid var(--ops-border)',
                                backgroundColor: isActive ? 'var(--ops-card-pending-bg)' : 'var(--ops-surface)',
                                color: 'var(--ops-text)',
                                padding: '0.5rem 0.65rem',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '0.35rem',
                                fontWeight: 800,
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                            }}
                        >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {t.key === 'completed' ? 'Completados' : t.label}
                            </span>
                            <span
                                style={{
                                    padding: '0.15rem 0.45rem',
                                    borderRadius: '999px',
                                    backgroundColor: isActive ? t.accent : 'var(--ops-bg)',
                                    color: isActive ? '#0F172A' : 'var(--ops-text-muted)',
                                    fontSize: '0.78rem',
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                {t.count}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Buscador rápido */}
            <div style={{ position: 'relative' }}>
                <Search
                    size={16}
                    style={{
                        position: 'absolute',
                        left: '0.85rem',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--ops-text-muted)',
                    }}
                />
                <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                    placeholder="Buscar producto, #ID, sucursal, bahía o camión..."
                    style={{
                        width: '100%',
                        minHeight: '44px',
                        padding: '0.5rem 0.85rem 0.5rem 2.4rem',
                        borderRadius: '12px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'var(--ops-surface)',
                        color: 'var(--ops-text)',
                        fontSize: '0.9rem',
                        fontWeight: 600,
                    }}
                />
            </div>

            {/* Lista de tarjetas (agrupada por Oleadas de Camión en Listos) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', overflowY: 'auto', flex: 1 }}>
                {items.length === 0 ? (
                    <div
                        style={{
                            padding: '2rem 1rem',
                            borderRadius: '14px',
                            border: '1px dashed var(--ops-border)',
                            backgroundColor: 'var(--ops-surface)',
                            color: 'var(--ops-text-muted)',
                            textAlign: 'center',
                            fontWeight: 600,
                        }}
                    >
                        Sin ítems en esta bandeja para los filtros actuales.
                    </div>
                ) : activeTray === 'ready' ? (
                    truckGroups.map((group, idx) => {
                        const isUnassigned = group.truckKey === UNASSIGNED_TRUCK_KEY;
                        const first = group.items[0];
                        const placa = isUnassigned ? 'SIN CAMIÓN' : group.truckKey.split(' ')[0];
                        const depTime = first?.departureTime || '';
                        const hasRisk = Boolean(
                            urgentSeverityByProduct && group.items.some((it) => urgentSeverityByProduct.has(it.productId))
                        );
                        const defaultExpanded = idx === 0 || searchQuery.trim().length > 0;
                        const isExpanded =
                            collapsedOverrides[group.truckKey] !== undefined
                                ? !collapsedOverrides[group.truckKey]
                                : defaultExpanded;
                        return (
                            <div key={group.truckKey} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setCollapsedOverrides((prev) => ({
                                            ...prev,
                                            [group.truckKey]: isExpanded,
                                        }))
                                    }
                                    style={{
                                        width: '100%',
                                        minHeight: '42px',
                                        padding: '0.45rem 0.75rem',
                                        borderRadius: '11px',
                                        border: idx === 0 && !isUnassigned
                                            ? '1.5px solid var(--ops-accent, #10B981)'
                                            : '1px solid var(--ops-border)',
                                        backgroundColor: idx === 0 && !isUnassigned
                                            ? 'rgba(16, 185, 129, 0.12)'
                                            : 'var(--ops-chip-bg, #111927)',
                                        color: 'var(--ops-text)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '0.5rem',
                                        cursor: 'pointer',
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', textAlign: 'left' }}>
                                        {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        {isUnassigned ? <Truck size={14} /> : <Clock size={14} style={{ color: 'var(--ops-accent, #10B981)' }} />}
                                        <span style={{ fontSize: '0.8rem', fontWeight: 900 }}>
                                            {isUnassigned
                                                ? `SIN CAMIÓN — ${group.items.length} pendientes`
                                                : `${idx + 1}° SALIDA${depTime ? ` · ${depTime}` : ''} · ${placa} — ${group.items.length} pendientes`}
                                        </span>
                                        {hasRisk && (
                                            <span
                                                style={{
                                                    padding: '0.1rem 0.4rem',
                                                    borderRadius: '999px',
                                                    backgroundColor: 'var(--ops-card-danger-bg)',
                                                    color: 'var(--ops-badge-danger-text)',
                                                    fontSize: '0.66rem',
                                                    fontWeight: 900,
                                                }}
                                            >
                                                RIESGO
                                            </span>
                                        )}
                                    </div>
                                </button>
                                {isExpanded && group.items.map(renderItemCard)}
                            </div>
                        );
                    })
                ) : (
                    items.map(renderItemCard)
                )}
            </div>
        </div>
    );
}
