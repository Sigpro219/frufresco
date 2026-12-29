'use client';

import React from 'react';
import { Clock, Zap, FileWarning, Palmtree, Lock } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

export type OperacionSubtab = 'asistencia' | 'extras' | 'novedades' | 'vacaciones';

interface Props {
    hrRole: HrEffectiveRole;
    subtab: OperacionSubtab;
    onChangeSubtab: (sub: OperacionSubtab) => void;
}

export default function HrOperacionTab({ subtab, onChangeSubtab }: Props) {
    const subs: Array<{ id: OperacionSubtab; label: string; wave: string; icon: React.ReactNode }> = [
        { id: 'asistencia', label: 'Asistencia & Turnos', wave: 'Ola 3', icon: <Clock size={14} /> },
        { id: 'extras', label: 'Horas Extras (24h)', wave: 'Ola 3', icon: <Zap size={14} /> },
        { id: 'novedades', label: 'Novedades & Incapacidades', wave: 'Ola 3', icon: <FileWarning size={14} /> },
        { id: 'vacaciones', label: 'Vacaciones CST', wave: 'Ola 5', icon: <Palmtree size={14} /> },
    ];

    const current = subs.find((s) => s.id === subtab) || subs[0];

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {subs.map((s) => (
                    <button
                        key={s.id}
                        type="button"
                        onClick={() => onChangeSubtab(s.id)}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: subtab === s.id ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                            backgroundColor: subtab === s.id ? '#ECFDF5' : '#FFFFFF',
                            color: subtab === s.id ? '#065F46' : '#475569',
                        }}
                    >
                        {s.icon} {s.label}
                    </button>
                ))}
            </div>

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '2.25rem', textAlign: 'center', color: '#475569' }}>
                <Lock size={28} color="#94A3B8" style={{ marginBottom: '0.5rem' }} />
                <div style={{ fontWeight: 800, fontSize: '0.96rem', color: '#0F172A' }}>
                    {current.label} — Programado para {current.wave}
                </div>
                <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                    Este sub-módulo entrará en operación al ejecutar la {current.wave} del contrato Escenario 695.
                </div>
            </div>
        </div>
    );
}
