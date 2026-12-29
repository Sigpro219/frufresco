'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { Clock, Zap, FileWarning, Palmtree, Lock } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

const HrAttendanceShiftsSubtab = dynamic(() => import('./HrAttendanceShiftsSubtab'), { ssr: false });
const HrOvertimeSubtab = dynamic(() => import('./HrOvertimeSubtab'), { ssr: false });
const HrNoveltiesSubtab = dynamic(() => import('./HrNoveltiesSubtab'), { ssr: false });

export type OperacionSubtab = 'asistencia' | 'extras' | 'novedades' | 'vacaciones';

interface Props {
    hrRole: HrEffectiveRole;
    subtab: OperacionSubtab;
    onChangeSubtab: (sub: OperacionSubtab) => void;
    onNotify?: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrOperacionTab({ hrRole, subtab, onChangeSubtab, onNotify }: Props) {
    const subs: Array<{ id: OperacionSubtab; label: string; icon: React.ReactNode }> = [
        { id: 'asistencia', label: 'Asistencia & Turnos', icon: <Clock size={14} /> },
        { id: 'extras', label: 'Horas Extras (24h)', icon: <Zap size={14} /> },
        { id: 'novedades', label: 'Novedades & Incapacidades', icon: <FileWarning size={14} /> },
        { id: 'vacaciones', label: 'Vacaciones CST (Ola 5)', icon: <Palmtree size={14} /> },
    ];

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

            {subtab === 'asistencia' && <HrAttendanceShiftsSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'extras' && <HrOvertimeSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'novedades' && <HrNoveltiesSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'vacaciones' && (
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '2.25rem', textAlign: 'center', color: '#475569' }}>
                    <Lock size={28} color="#94A3B8" style={{ marginBottom: '0.5rem' }} />
                    <div style={{ fontWeight: 800, fontSize: '0.96rem', color: '#0F172A' }}>
                        Vacaciones CST — Programado para Ola 5
                    </div>
                    <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                        Este sub-módulo entrará en operación al ejecutar la Ola 5 del contrato Escenario 695.
                    </div>
                </div>
            )}
        </div>
    );
}
