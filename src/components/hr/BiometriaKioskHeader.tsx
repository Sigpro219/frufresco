'use client';

import React, { useEffect, useState } from 'react';
import { Settings, UserPlus, Wifi, WifiOff } from 'lucide-react';

interface BiometriaKioskHeaderProps {
    rosterCount: number;
    modelReady: boolean;
    online: boolean;
    queueCount: number;
    onOpenEnroll: () => void;
    onToggleTokenConfig: () => void;
}

function formatBogotaClock(now: Date): { time: string; date: string } {
    const time = new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    }).format(now);
    const date = new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
    }).format(now);
    return { time, date };
}

export default function BiometriaKioskHeader({
    rosterCount,
    modelReady,
    online,
    queueCount,
    onOpenEnroll,
    onToggleTokenConfig,
}: BiometriaKioskHeaderProps) {
    const [clock, setClock] = useState<{ time: string; date: string }>({ time: '--:--:--', date: '' });

    useEffect(() => {
        setClock(formatBogotaClock(new Date()));
        const timer = setInterval(() => {
            setClock(formatBogotaClock(new Date()));
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    return (
        <header style={{ display: 'flex', flexDirection: 'column', gap: '8px', flexShrink: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '9px', backgroundColor: '#FFFFFF', borderRadius: '12px', padding: '5px 11px 5px 8px', border: '1px solid #A7F3D0' }}>
                    <img
                        src="/logosimbolo.png?v=2"
                        alt="onFRU"
                        style={{ width: '28px', height: '28px', objectFit: 'contain', display: 'block', flexShrink: 0 }}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
                        <span style={{ fontWeight: 900, fontSize: '0.92rem', letterSpacing: '-0.02em', color: '#0F172A' }}>
                            on<span style={{ color: '#0D7A57' }}>FRU</span>
                        </span>
                        <span style={{ fontSize: '0.5rem', fontWeight: 800, letterSpacing: '0.14em', color: '#475569', textTransform: 'uppercase' }}>
                            OPERATIONAL SYSTEM
                        </span>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                        type="button"
                        onClick={onOpenEnroll}
                        style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#064E3B', color: '#ECFDF5', border: '1px solid #34D399', borderRadius: '999px', padding: '6px 12px', fontSize: '0.73rem', fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap' }}
                    >
                        <UserPlus size={14} /> Enrolar RH
                    </button>
                    <button
                        type="button"
                        onClick={onToggleTokenConfig}
                        title="Configurar código de estación"
                        aria-label="Configurar código de estación"
                        style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#064E3B', color: '#ECFDF5', border: '1px solid #34D399', borderRadius: '999px', cursor: 'pointer' }}
                    >
                        <Settings size={15} />
                    </button>
                </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', rowGap: '4px', backgroundColor: '#064E3B', border: '1px solid #10B981', borderRadius: '12px', padding: '7px 10px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', whiteSpace: 'nowrap', minWidth: 0 }}>
                    <span style={{ fontSize: '1.05rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums', letterSpacing: '0.02em', color: '#FFFFFF' }}>
                        {clock.time}
                    </span>
                    <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#A7F3D0', whiteSpace: 'nowrap' }}>
                        {clock.date}
                    </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                    <span style={{ fontSize: '0.66rem', fontWeight: 700, color: '#ECFDF5', whiteSpace: 'nowrap' }}>
                        {rosterCount} rostros · {modelReady ? 'IA Lista' : 'Cargando IA'}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: online ? '#047857' : '#B45309', color: '#FFFFFF', padding: '3px 8px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: 800, whiteSpace: 'nowrap' }}>
                        {online ? <Wifi size={11} /> : <WifiOff size={11} />}
                        {online ? 'En línea' : `Sin red (${queueCount})`}
                    </span>
                </div>
            </div>
        </header>
    );
}
