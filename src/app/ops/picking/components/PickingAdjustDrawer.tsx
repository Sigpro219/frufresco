'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X, XCircle } from 'lucide-react';
import type { CockpitItem } from '@/hooks/usePickingCockpitData';
import { sanitize5BDecimalInput } from '@/lib/ops/pickingDisplayHelpers';

interface PickingAdjustDrawerProps {
    item: CockpitItem | null;
    saving: boolean;
    onClose: () => void;
    onConfirm: (args: {
        item: CockpitItem;
        pickedQuantity: number;
        qualityStatus: 'green' | 'yellow' | 'red';
        qualityNoteInput?: string;
    }) => Promise<boolean>;
}

export default function PickingAdjustDrawer({ item, saving, onClose, onConfirm }: PickingAdjustDrawerProps) {
    const [qtyInput, setQtyInput] = useState('');
    const [quality, setQuality] = useState<'green' | 'yellow' | 'red'>('green');
    const [note, setNote] = useState('');
    const [confirmStep, setConfirmStep] = useState<'none' | 'anti_dedo' | 'dt17'>('none');
    const [antiDedoMessage, setAntiDedoMessage] = useState('');
    const [validationError, setValidationError] = useState<string | null>(null);

    useEffect(() => {
        if (!item) return;
        setQtyInput(String(item.pickedQuantity > 0 ? item.pickedQuantity : item.quantity));
        setQuality((item.qualityStatus as 'green' | 'yellow' | 'red') || 'green');
        setNote(item.qualityNotes || '');
        setConfirmStep('none');
        setAntiDedoMessage('');
        setValidationError(null);
    }, [item]);

    if (!item) return null;

    const executeSave = async (parsedQty: number) => {
        const ok = await onConfirm({
            item,
            pickedQuantity: parsedQty,
            qualityStatus: quality,
            qualityNoteInput: note,
        });
        if (ok) onClose();
    };

    const handleSubmit = async () => {
        setValidationError(null);
        const parsed = Number.parseFloat(qtyInput);
        if (!Number.isFinite(parsed) || parsed < 0) {
            setValidationError('Ingresa un peso o cantidad numérica válida (>= 0).');
            return;
        }

        // Paso 1: Anti-dedo Escenario 488 §2 (<= 0 o > +25%)
        if (confirmStep === 'none') {
            if (parsed <= 0) {
                setAntiDedoMessage(
                    `ALERTA ANTI-DEDO: Vas a registrar ${parsed} ${item.remisionUnit} (<= 0) frente a ${item.quantity} ${item.remisionUnit} pedidos.`
                );
                setConfirmStep('anti_dedo');
                return;
            }
            if (item.quantity > 0 && parsed > item.quantity * 1.25) {
                const pct = (((parsed - item.quantity) / item.quantity) * 100).toFixed(1);
                setAntiDedoMessage(
                    `ALERTA ANTI-DEDO (+${pct}%): Vas a registrar ${parsed} ${item.remisionUnit} frente a ${item.quantity} ${item.remisionUnit} pedidos.`
                );
                setConfirmStep('anti_dedo');
                return;
            }
        }

        // Paso 2 (separado): DT-17 cuando stock propio y de familia son 0
        if (confirmStep !== 'dt17' && parsed > 0 && item.hasNoStock) {
            setConfirmStep('dt17');
            return;
        }

        await executeSave(parsed);
    };

    const qualityButtons: { key: 'green' | 'yellow' | 'red'; label: string; icon: React.ReactNode; color: string }[] = [
        { key: 'green', label: 'Óptimo', icon: <CheckCircle2 size={16} />, color: 'var(--ops-success, #10B981)' },
        { key: 'yellow', label: 'Observación', icon: <AlertTriangle size={16} />, color: 'var(--ops-warning, #F59E0B)' },
        { key: 'red', label: 'Rechazo', icon: <XCircle size={16} />, color: 'var(--ops-danger, #EF4444)' },
    ];

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1050,
                backgroundColor: 'rgba(2, 6, 23, 0.78)',
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
                padding: '1rem',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    width: '100%',
                    maxWidth: '520px',
                    borderRadius: '18px',
                    backgroundColor: 'var(--ops-surface)',
                    border: '1px solid var(--ops-border)',
                    color: 'var(--ops-text)',
                    padding: '1.15rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.85rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                        <div style={{ fontSize: '1rem', fontWeight: 900 }}>
                            {item.accountingId ? `#${item.accountingId} · ` : ''}
                            {item.productName}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>
                            {item.branchName} · Pedido: {item.quantity} {item.remisionUnit}
                            {item.pickedQuantity > 0 && (
                                <>
                                    {' · '}Ya alistado: {item.pickedQuantity} {item.remisionUnit}
                                    {item.pickedQuantity < item.quantity
                                        ? ` · Faltan: ${Number((item.quantity - item.pickedQuantity).toFixed(2))} ${item.remisionUnit}`
                                        : ''}
                                </>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            minWidth: '44px',
                            minHeight: '44px',
                            borderRadius: '10px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-bg)',
                            color: 'var(--ops-text)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Input 5B */}
                <div>
                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, marginBottom: '0.35rem' }}>
                        Cantidad real alistada ({item.remisionUnit})
                    </label>
                    <input
                        type="text"
                        inputMode="decimal"
                        value={qtyInput}
                        onChange={(e) => {
                            setConfirmStep('none');
                            setQtyInput(sanitize5BDecimalInput(e.target.value));
                        }}
                        style={{
                            width: '100%',
                            minHeight: '52px',
                            padding: '0.6rem 0.9rem',
                            borderRadius: '12px',
                            border: '2px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '1.35rem',
                            fontWeight: 900,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    />
                </div>

                {/* Calidad */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}>
                    {qualityButtons.map((b) => {
                        const active = quality === b.key;
                        return (
                            <button
                                key={b.key}
                                type="button"
                                onClick={() => {
                                    setQuality(b.key);
                                    if (b.key === 'red' && !(item.pickedQuantity > 0) && qtyInput === String(item.quantity)) {
                                        setConfirmStep('none');
                                        setQtyInput('0');
                                    }
                                }}
                                style={{
                                    minHeight: '46px',
                                    borderRadius: '10px',
                                    border: active ? `2px solid ${b.color}` : '1px solid var(--ops-border)',
                                    backgroundColor: active ? 'var(--ops-card-pending-bg)' : 'var(--ops-bg)',
                                    color: active ? b.color : 'var(--ops-text)',
                                    fontWeight: 800,
                                    fontSize: '0.82rem',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '0.35rem',
                                    cursor: 'pointer',
                                }}
                            >
                                {b.icon}
                                <span>{b.label}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Nota */}
                <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, marginBottom: '0.3rem' }}>
                        Observación operativa (opcional)
                    </label>
                    <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Ej: faltante en plaza, merma por calidad..."
                        style={{
                            width: '100%',
                            minHeight: '44px',
                            padding: '0.5rem 0.85rem',
                            borderRadius: '10px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.88rem',
                        }}
                    />
                </div>

                {validationError && (
                    <div style={{ color: 'var(--ops-danger, #EF4444)', fontSize: '0.84rem', fontWeight: 800 }}>
                        {validationError}
                    </div>
                )}

                {confirmStep === 'anti_dedo' && (
                    <div
                        style={{
                            borderRadius: '12px',
                            padding: '0.75rem',
                            backgroundColor: 'var(--ops-danger-soft, rgba(239,68,68,0.16))',
                            border: '2px solid var(--ops-danger, #EF4444)',
                            fontSize: '0.84rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '0.5rem',
                        }}
                    >
                        <ShieldAlert size={18} style={{ flexShrink: 0, color: 'var(--ops-danger, #EF4444)' }} />
                        <span>{antiDedoMessage} Presiona confirmar de nuevo para validar esta pesada.</span>
                    </div>
                )}

                {confirmStep === 'dt17' && (
                    <div
                        style={{
                            borderRadius: '12px',
                            padding: '0.75rem',
                            backgroundColor: 'var(--ops-warning-soft, rgba(245,158,11,0.18))',
                            border: '2px solid var(--ops-warning, #F59E0B)',
                            fontSize: '0.84rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '0.5rem',
                        }}
                    >
                        <AlertTriangle size={18} style={{ flexShrink: 0, color: 'var(--ops-warning, #D97706)' }} />
                        <span>
                            AVISO DT-17: Stock en 0. Se confirmará sin frenar la operación agregando{' '}
                            <code>[SIN_STOCK_BODEGA]</code>. Presiona confirmar para guardar.
                        </span>
                    </div>
                )}

                <button
                    type="button"
                    disabled={saving}
                    onClick={handleSubmit}
                    style={{
                        width: '100%',
                        minHeight: '52px',
                        borderRadius: '12px',
                        border: 'none',
                        backgroundColor:
                            confirmStep === 'anti_dedo'
                                ? 'var(--ops-danger, #EF4444)'
                                : confirmStep === 'dt17'
                                  ? 'var(--ops-warning, #F59E0B)'
                                  : 'var(--ops-accent, #10B981)',
                        color: confirmStep === 'anti_dedo' ? '#FFFFFF' : '#0F172A',
                        fontSize: '0.96rem',
                        fontWeight: 900,
                        cursor: saving ? 'wait' : 'pointer',
                    }}
                >
                    {saving
                        ? 'Guardando...'
                        : confirmStep === 'anti_dedo'
                          ? 'Sí, confirmo esta pesada real'
                          : confirmStep === 'dt17'
                            ? 'Confirmar con [SIN_STOCK_BODEGA]'
                            : 'Guardar Alistamiento'}
                </button>
            </div>
        </div>
    );
}
