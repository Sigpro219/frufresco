'use client';

import React from 'react';
import { Camera, KeyRound, QrCode, RefreshCw, UserCheck } from 'lucide-react';
import type { PunchType } from '@/lib/hr/biometriaOfflineQueue';

const PUNCH_OPTIONS: Array<{ id: PunchType; label: string }> = [
    { id: 'clock_in', label: 'Entrada' },
    { id: 'clock_out', label: 'Salida' },
    { id: 'lunch_out', label: 'Sal. Almuerzo' },
    { id: 'lunch_in', label: 'Ent. Almuerzo' },
    { id: 'break_out', label: 'Sal. Descanso' },
    { id: 'break_in', label: 'Ent. Descanso' },
];

interface BiometriaKioskActionDockProps {
    punchType: PunchType;
    onSelectPunchType: (next: PunchType) => void;
    showFallback: boolean;
    onToggleFallback: (show: boolean) => void;
    fallbackCode: string;
    onChangeFallbackCode: (val: string) => void;
    onSubmitFallback: (e: React.FormEvent) => void;
    onFacePunch: () => void;
    busy: boolean;
    queueCount: number;
    onFlushQueue: () => void;
    showTokenCard: boolean;
    kioskToken: string;
    onChangeKioskToken: (val: string) => void;
    onSaveToken: () => void;
}

export default function BiometriaKioskActionDock(props: BiometriaKioskActionDockProps) {
    const {
        punchType, onSelectPunchType, showFallback, onToggleFallback, fallbackCode,
        onChangeFallbackCode, onSubmitFallback, onFacePunch, busy, queueCount,
        onFlushQueue, showTokenCard, kioskToken, onChangeKioskToken, onSaveToken,
    } = props;

    return (
        <aside style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '12px', backgroundColor: 'rgba(6, 78, 59, 0.45)', border: '1px solid #047857', borderRadius: '16px', padding: '12px' }}>
            {showTokenCard && (
                <div style={{ backgroundColor: '#064E3B', border: '1px solid #34D399', borderRadius: '10px', padding: '0.65rem' }}>
                    <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#FFFFFF', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <KeyRound size={14} /> Código de estación
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                        <input
                            type="password"
                            value={kioskToken}
                            onChange={(e) => onChangeKioskToken(e.target.value)}
                            placeholder="Pegue el código de la estación..."
                            style={{ flex: 1, minHeight: '44px', padding: '6px 10px', borderRadius: '6px', border: 'none', color: '#0F172A', fontSize: '0.82rem' }}
                        />
                        <button type="button" onClick={onSaveToken} style={{ minHeight: '44px', backgroundColor: '#10B981', color: '#022C22', fontWeight: 800, border: 'none', borderRadius: '6px', padding: '6px 14px', cursor: 'pointer', fontSize: '0.8rem' }}>
                            Activar
                        </button>
                    </div>
                </div>
            )}

            {queueCount > 0 && (
                <button type="button" onClick={onFlushQueue} style={{ alignSelf: 'flex-end', display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '44px', backgroundColor: '#F59E0B', color: '#0F172A', border: 'none', borderRadius: '999px', padding: '6px 14px', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer' }}>
                    <RefreshCw size={13} /> Sincronizar cola ({queueCount})
                </button>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#A7F3D0', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                    Tipo de marcación
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    {PUNCH_OPTIONS.slice(0, 2).map((p) => {
                        const active = punchType === p.id;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => onSelectPunchType(p.id)}
                                style={{
                                    minHeight: '48px', padding: '8px 10px', borderRadius: '10px', cursor: 'pointer', fontWeight: 900, fontSize: '0.9rem',
                                    border: active ? '2px solid #A7F3D0' : '1px solid #10B981',
                                    backgroundColor: active ? '#10B981' : '#064E3B',
                                    color: active ? '#022C22' : '#FFFFFF',
                                }}
                            >
                                {p.label}
                            </button>
                        );
                    })}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                    {PUNCH_OPTIONS.slice(2).map((p) => {
                        const active = punchType === p.id;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => onSelectPunchType(p.id)}
                                style={{
                                    minHeight: '46px', padding: '6px 8px', borderRadius: '9px', cursor: 'pointer', fontWeight: 800, fontSize: '0.76rem',
                                    border: active ? '2px solid #A7F3D0' : '1px solid #047857',
                                    backgroundColor: active ? '#10B981' : '#064E3B',
                                    color: active ? '#022C22' : '#D1FAE5',
                                }}
                            >
                                {p.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            {showFallback ? (
                <form onSubmit={onSubmitFallback} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <input
                        type="text"
                        value={fallbackCode}
                        onChange={(e) => onChangeFallbackCode(e.target.value)}
                        placeholder="Escanee QR o digite su Cédula..."
                        autoFocus
                        style={{ flex: '1 1 160px', minHeight: '48px', padding: '10px 12px', borderRadius: '10px', border: 'none', fontSize: '0.92rem', color: '#0F172A', fontWeight: 700 }}
                    />
                    <button type="submit" disabled={busy} style={{ minHeight: '48px', backgroundColor: '#F59E0B', color: '#0F172A', border: 'none', borderRadius: '10px', padding: '0 16px', fontWeight: 900, cursor: 'pointer' }}>
                        Marcar
                    </button>
                    <button type="button" onClick={() => onToggleFallback(false)} style={{ minHeight: '48px', backgroundColor: '#065F46', color: '#FFFFFF', border: '1px solid #34D399', borderRadius: '10px', padding: '0 12px', fontWeight: 700, cursor: 'pointer' }}>
                        Volver
                    </button>
                </form>
            ) : (
                <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onFacePunch}
                        style={{
                            flex: 1, minHeight: '52px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                            padding: '12px 14px', borderRadius: '12px', border: 'none', backgroundColor: '#10B981', color: '#022C22',
                            fontWeight: 900, fontSize: '1rem', cursor: busy ? 'not-allowed' : 'pointer',
                        }}
                    >
                        {busy ? <UserCheck size={20} /> : <Camera size={20} />}
                        {busy ? 'Validando...' : 'Marcar con Rostro'}
                    </button>
                    <button
                        type="button"
                        onClick={() => onToggleFallback(true)}
                        style={{
                            minHeight: '52px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            padding: '12px 14px', borderRadius: '12px', border: '1px solid #34D399', backgroundColor: '#065F46',
                            color: '#FFFFFF', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer', whiteSpace: 'nowrap',
                        }}
                    >
                        <QrCode size={18} /> QR / CC
                    </button>
                </div>
            )}
        </aside>
    );
}
