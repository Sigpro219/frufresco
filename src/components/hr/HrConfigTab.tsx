'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { Sliders, ShieldCheck, Wrench } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';
import HrPayrollSettingsTab from './HrPayrollSettingsTab';
import HrDayZeroSubtab from './HrDayZeroSubtab';

const HrAuditLogsSubtab = dynamic(() => import('./HrAuditLogsSubtab'), { ssr: false });

export type ConfigSubtab = 'parametros' | 'auditoria' | 'dia-cero';

interface Props {
    hrRole: HrEffectiveRole;
    subtab: ConfigSubtab;
    onChangeSubtab: (sub: ConfigSubtab) => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrConfigTab({ hrRole, subtab, onChangeSubtab, onNotify }: Props) {
    const canSeeAudit = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'auditor';
    const canSeeDayZero = hrRole === 'admin' || hrRole === 'manager';

    const effectiveSub: ConfigSubtab =
        subtab === 'auditoria' && !canSeeAudit
            ? 'parametros'
            : subtab === 'dia-cero' && !canSeeDayZero
                ? 'parametros'
                : subtab;

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                    type="button"
                    onClick={() => onChangeSubtab('parametros')}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '7px 12px',
                        borderRadius: '8px',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: effectiveSub === 'parametros' ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                        backgroundColor: effectiveSub === 'parametros' ? '#ECFDF5' : '#FFFFFF',
                        color: effectiveSub === 'parametros' ? '#065F46' : '#475569',
                    }}
                >
                    <Sliders size={14} /> Parámetros Legales
                </button>
                {canSeeAudit && (
                    <button
                        type="button"
                        onClick={() => onChangeSubtab('auditoria')}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: effectiveSub === 'auditoria' ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                            backgroundColor: effectiveSub === 'auditoria' ? '#ECFDF5' : '#FFFFFF',
                            color: effectiveSub === 'auditoria' ? '#065F46' : '#475569',
                        }}
                    >
                        <ShieldCheck size={14} /> Auditoría Forense
                    </button>
                )}
                {canSeeDayZero && (
                    <button
                        type="button"
                        onClick={() => onChangeSubtab('dia-cero')}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: effectiveSub === 'dia-cero' ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                            backgroundColor: effectiveSub === 'dia-cero' ? '#ECFDF5' : '#FFFFFF',
                            color: effectiveSub === 'dia-cero' ? '#065F46' : '#475569',
                        }}
                    >
                        <Wrench size={14} /> Herramientas Día Cero
                    </button>
                )}
            </div>

            {effectiveSub === 'parametros' && <HrPayrollSettingsTab hrRole={hrRole} onNotify={onNotify} />}
            {effectiveSub === 'dia-cero' && canSeeDayZero && <HrDayZeroSubtab onNotify={onNotify} />}
            {effectiveSub === 'auditoria' && canSeeAudit && <HrAuditLogsSubtab />}
        </div>
    );
}
