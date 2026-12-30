'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { Clock, Zap, FileWarning, Palmtree } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

const HrAttendanceShiftsSubtab = dynamic(() => import('./HrAttendanceShiftsSubtab'), { ssr: false });
const HrOvertimeSubtab = dynamic(() => import('./HrOvertimeSubtab'), { ssr: false });
const HrNoveltiesSubtab = dynamic(() => import('./HrNoveltiesSubtab'), { ssr: false });
const HrVacationsSubtab = dynamic(() => import('./HrVacationsSubtab'), { ssr: false });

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
        { id: 'vacaciones', label: 'Vacaciones', icon: <Palmtree size={14} /> },
    ];

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', borderBottom: '1px solid #E2E8F0' }}>
                {subs.map((s) => (
                    <button
                        key={s.id}
                        type="button"
                        onClick={() => onChangeSubtab(s.id)}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            minHeight: '44px',
                            padding: '8px 14px',
                            border: 'none',
                            borderBottom: subtab === s.id ? `2.5px solid ${THEME.colors.primary}` : '2.5px solid transparent',
                            backgroundColor: 'transparent',
                            fontSize: '0.82rem',
                            fontWeight: subtab === s.id ? 800 : 600,
                            cursor: 'pointer',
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
            {subtab === 'vacaciones' && <HrVacationsSubtab hrRole={hrRole} onNotify={onNotify} />}
        </div>
    );
}
