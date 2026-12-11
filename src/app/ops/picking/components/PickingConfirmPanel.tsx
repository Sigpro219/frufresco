'use client';

import React, { useState } from 'react';
import { AlertTriangle, Check, Scale, SlidersHorizontal, Truck } from 'lucide-react';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import type { CockpitItem } from '@/hooks/usePickingCockpitData';
import { UNASSIGNED_TRUCK_KEY } from '@/lib/ops/pickingBoardEngine';

interface PickingConfirmPanelProps {
    item: CockpitItem | null;
    saving: boolean;
    onOneTapConfirm: (item: CockpitItem) => Promise<boolean>;
    onOpenAdjustDrawer: (item: CockpitItem) => void;
}

export default function PickingConfirmPanel({
    item,
    saving,
    onOneTapConfirm,
    onOpenAdjustDrawer,
}: PickingConfirmPanelProps) {
    const [pendingDt17ItemId, setPendingDt17ItemId] = useState<string | null>(null);

    if (!item) {
        return (
            <div
                style={{
                    borderRadius: '16px',
                    border: '1px dashed var(--ops-border)',
                    backgroundColor: 'var(--ops-surface)',
                    padding: '2.5rem 1.5rem',
                    textAlign: 'center',
                    color: 'var(--ops-text-muted)',
                    fontWeight: 700,
                }}
            >
                Selecciona una tarjeta de la izquierda para confirmar o ajustar el alistamiento.
            </div>
        );
    }

    const showDt17Step = pendingDt17ItemId === item.id;
    const isUnassigned = item.truckKey === UNASSIGNED_TRUCK_KEY;

    const handlePrimaryTap = async () => {
        if (item.hasNoStock && !showDt17Step) {
            setPendingDt17ItemId(item.id);
            return;
        }
        const ok = await onOneTapConfirm(item);
        if (ok) setPendingDt17ItemId(null);
    };

    return (
        <div
            style={{
                borderRadius: '16px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-surface)',
                padding: '1.15rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.95rem',
                color: 'var(--ops-text)',
            }}
        >
            {/* Cabecera paridad Sábana: Bahía + Sucursal + TIPO + SpecialClientBadge */}
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                    <div
                        style={{
                            minWidth: '58px',
                            padding: '0.45rem 0.65rem',
                            borderRadius: '12px',
                            backgroundColor: 'var(--ops-bg)',
                            border: '2px solid var(--ops-border)',
                            textAlign: 'center',
                        }}
                    >
                        <div style={{ fontSize: '0.68rem', fontWeight: 800, color: 'var(--ops-text-muted)' }}>LUGAR</div>
                        <div style={{ fontSize: '1.25rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
                            {item.spaceLabel}
                        </div>
                    </div>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '1.05rem', fontWeight: 900 }}>{item.branchName}</span>
                            <SpecialClientBadge state={item.specialAttention} compact />
                            <span
                                style={{
                                    padding: '0.15rem 0.45rem',
                                    borderRadius: '6px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: 'var(--ops-bg)',
                                    fontSize: '0.75rem',
                                    fontWeight: 900,
                                }}
                                title={item.clientType === 'I' ? 'Institucional' : 'Hogar'}
                            >
                                TIPO {item.clientType}
                            </span>
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--ops-text-muted)', fontWeight: 700, marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                            <Truck size={14} />
                            <span>
                                {isUnassigned
                                    ? 'SIN CAMIÓN ASIGNADO'
                                    : `${item.truckKey} · Salida ${item.departureTime || 'N/D'}`}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Bloque Producto + #accounting_id + INV[x] + Stock Familia */}
            <div
                style={{
                    borderRadius: '14px',
                    backgroundColor: 'var(--ops-bg)',
                    border: '1px solid var(--ops-border)',
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900 }}>
                        {item.accountingId ? `#${item.accountingId} · ` : ''}
                        {item.productName}
                    </div>
                    <div style={{ fontSize: '1.45rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: 'var(--ops-accent, #10B981)' }}>
                        {item.quantity} {item.remisionUnit}
                    </div>
                </div>
                {item.pickedQuantity > 0 && item.pickedQuantity < item.quantity && item.qualityStatus !== 'red' && (
                    <div
                        style={{
                            padding: '0.35rem 0.65rem',
                            borderRadius: '8px',
                            backgroundColor: 'var(--ops-card-partial-bg)',
                            border: '1px solid var(--ops-card-partial-border)',
                            color: 'var(--ops-badge-warn-text)',
                            fontSize: '0.8rem',
                            fontWeight: 900,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    >
                        Alistado: {item.pickedQuantity} {item.remisionUnit} · Faltan: {Number((item.quantity - item.pickedQuantity).toFixed(2))} {item.remisionUnit}
                    </div>
                )}

                {/* Inventario vivo INV[x] + Stock Familia */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span
                        style={{
                            padding: '0.2rem 0.55rem',
                            borderRadius: '8px',
                            backgroundColor: item.ownStock > 0 ? 'var(--ops-success-soft, rgba(16,185,129,0.16))' : 'var(--ops-danger-soft, rgba(239,68,68,0.16))',
                            color: item.ownStock > 0 ? 'var(--ops-success, #10B981)' : 'var(--ops-danger, #EF4444)',
                            fontSize: '0.8rem',
                            fontWeight: 900,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    >
                        INV[{item.ownStock % 1 === 0 ? item.ownStock : item.ownStock.toFixed(1)}] ({item.productUnit})
                    </span>

                    {item.familySummary && item.familySummary.siblingsWithStock.length > 0 && item.familyStock > 0 && (
                        <span
                            style={{
                                padding: '0.2rem 0.55rem',
                                borderRadius: '8px',
                                backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.16))',
                                color: 'var(--ops-warning, #D97706)',
                                fontSize: '0.8rem',
                                fontWeight: 800,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            Stock Familia: {item.familyStock % 1 === 0 ? item.familyStock : item.familyStock.toFixed(1)} {item.productUnit}
                        </span>
                    )}

                    {item.usesFamilyStock && (
                        <span
                            style={{
                                padding: '0.2rem 0.55rem',
                                borderRadius: '8px',
                                border: '1px solid var(--ops-warning, #F59E0B)',
                                color: 'var(--ops-warning, #D97706)',
                                fontSize: '0.78rem',
                                fontWeight: 900,
                            }}
                        >
                            Usar stock familia
                        </span>
                    )}
                </div>

                {/* Píldora ámbar Gemba (especificación + nota alistamiento) */}
                {(item.structuredSpec || item.pickingNote) && (
                    <div
                        style={{
                            marginTop: '0.25rem',
                            padding: '0.5rem 0.75rem',
                            borderRadius: '10px',
                            backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.16))',
                            border: '1px solid var(--ops-warning, #F59E0B)',
                            color: 'var(--ops-text)',
                            fontSize: '0.88rem',
                            fontWeight: 800,
                        }}
                    >
                        {[item.structuredSpec, item.pickingNote].filter(Boolean).join(' · ')}
                    </div>
                )}

                {item.plazaShortage && (
                    <div
                        style={{
                            padding: '0.5rem 0.75rem',
                            borderRadius: '10px',
                            backgroundColor: 'var(--ops-danger-soft, rgba(239,68,68,0.16))',
                            border: '1px solid var(--ops-danger, #EF4444)',
                            color: 'var(--ops-danger, #EF4444)',
                            fontSize: '0.84rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                        }}
                    >
                        <AlertTriangle size={16} />
                        <span>ESCASO EN PLAZA: {item.plazaShortage.reason}</span>
                    </div>
                )}

                {item.supplyStage && !item.plazaShortage && (() => {
                    const isInTransit = ['EN_MUELLE', 'EN_RUTA', 'SIN_RECOGER'].includes(item.supplyStage.stage);
                    return (
                        <div
                            style={{
                                padding: '0.5rem 0.75rem',
                                borderRadius: '10px',
                                backgroundColor: isInTransit ? 'var(--ops-card-partial-bg)' : 'rgba(148, 163, 184, 0.12)',
                                border: isInTransit ? '1px solid var(--ops-card-partial-border)' : '1px solid rgba(148, 163, 184, 0.35)',
                                color: 'var(--ops-text)',
                                fontSize: '0.84rem',
                                fontWeight: 800,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '0.5rem',
                                flexWrap: 'wrap',
                            }}
                        >
                            <span>
                                {isInTransit ? `En tránsito: ${item.supplyStage.label}` : `Sin stock: ${item.supplyStage.label}`}
                            </span>
                            <span style={{ color: isInTransit ? 'var(--ops-badge-warn-text, #D97706)' : '#94A3B8' }}>
                                Responsable: {item.supplyStage.responsible}
                            </span>
                        </div>
                    );
                })()}
            </div>

            {/* Confirmación DT-17 inline (sin bloqueo duro) */}
            {showDt17Step && (
                <div
                    style={{
                        borderRadius: '12px',
                        padding: '0.8rem 0.95rem',
                        backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.18))',
                        border: '2px solid var(--ops-warning, #F59E0B)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem',
                    }}
                >
                    <div style={{ fontWeight: 900, fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <AlertTriangle size={16} style={{ color: 'var(--ops-warning, #D97706)' }} />
                        <span>AVISO DT-17: Stock propio y de familia en 0.</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                        Si hay físico en bodega, puedes confirmar sin parar la operación. Se guardará la marca{' '}
                        <code>[SIN_STOCK_BODEGA]</code> en las notas del ítem.
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button
                            type="button"
                            disabled={saving}
                            onClick={handlePrimaryTap}
                            style={{
                                flex: 1,
                                minHeight: '44px',
                                borderRadius: '10px',
                                border: 'none',
                                backgroundColor: 'var(--ops-warning, #F59E0B)',
                                color: '#0F172A',
                                fontWeight: 900,
                                cursor: 'pointer',
                            }}
                        >
                            Confirmar con [SIN_STOCK_BODEGA]
                        </button>
                        <button
                            type="button"
                            onClick={() => setPendingDt17ItemId(null)}
                            style={{
                                minHeight: '44px',
                                padding: '0 0.9rem',
                                borderRadius: '10px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-surface)',
                                color: 'var(--ops-text)',
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            Cancelar
                        </button>
                    </div>
                </div>
            )}

            {/* Botones táctiles principales */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <button
                    type="button"
                    disabled={saving}
                    onClick={handlePrimaryTap}
                    style={{
                        width: '100%',
                        minHeight: '54px',
                        borderRadius: '14px',
                        border: 'none',
                        backgroundColor: 'var(--ops-accent, #10B981)',
                        color: '#0F172A',
                        fontSize: '1rem',
                        fontWeight: 900,
                        cursor: saving ? 'wait' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.5rem',
                    }}
                >
                    <Check size={20} />
                    <span>
                        {saving
                            ? 'Guardando...'
                            : item.pickedQuantity > 0 && item.pickedQuantity < item.quantity && item.qualityStatus !== 'red'
                              ? `Completar ${item.quantity} ${item.remisionUnit} (+${Number((item.quantity - item.pickedQuantity).toFixed(2))} faltantes)`
                              : `1-Tap Confirmar ${item.quantity} ${item.remisionUnit}`}
                    </span>
                </button>

                <button
                    type="button"
                    disabled={saving}
                    onClick={() => onOpenAdjustDrawer(item)}
                    style={{
                        width: '100%',
                        minHeight: '48px',
                        borderRadius: '12px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'var(--ops-bg)',
                        color: 'var(--ops-text)',
                        fontSize: '0.9rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.5rem',
                    }}
                >
                    <Scale size={17} />
                    <SlidersHorizontal size={15} />
                    <span>Ajustar pesada / faltante / calidad</span>
                </button>
            </div>
        </div>
    );
}
