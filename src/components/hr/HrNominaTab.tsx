'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { Calculator, FileSpreadsheet } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';
import HrPayslipsTab from './HrPayslipsTab';

const HrSettlementsPilaSubtab = dynamic(() => import('./HrSettlementsPilaSubtab'), { ssr: false });

export type NominaSubtab = 'quincena' | 'prestaciones-pila';

interface Props {
    hrRole: HrEffectiveRole;
    subtab: NominaSubtab;
    onChangeSubtab: (sub: NominaSubtab) => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrNominaTab({ hrRole, subtab, onChangeSubtab, onNotify }: Props) {
    const canSeeSettlementsPila = hrRole !== 'assistant';
    const effectiveSub: NominaSubtab = canSeeSettlementsPila ? subtab : 'quincena';

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                    type="button"
                    onClick={() => onChangeSubtab('quincena')}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '7px 12px',
                        borderRadius: '8px',
                        fontSize: '0.8rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: effectiveSub === 'quincena' ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                        backgroundColor: effectiveSub === 'quincena' ? '#ECFDF5' : '#FFFFFF',
                        color: effectiveSub === 'quincena' ? '#065F46' : '#475569',
                    }}
                >
                    <Calculator size={14} /> Quincena & Desprendibles
                </button>
                {canSeeSettlementsPila && (
                    <button
                        type="button"
                        onClick={() => onChangeSubtab('prestaciones-pila')}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '7px 12px',
                            borderRadius: '8px',
                            fontSize: '0.8rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: effectiveSub === 'prestaciones-pila' ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                            backgroundColor: effectiveSub === 'prestaciones-pila' ? '#ECFDF5' : '#FFFFFF',
                            color: effectiveSub === 'prestaciones-pila' ? '#065F46' : '#475569',
                        }}
                    >
                        <FileSpreadsheet size={14} /> Prestaciones & PILA
                    </button>
                )}
            </div>

            {effectiveSub === 'quincena' ? (
                <HrPayslipsTab hrRole={hrRole} onNotify={onNotify} />
            ) : (
                <HrSettlementsPilaSubtab hrRole={hrRole} onNotify={onNotify} />
            )}
        </div>
    );
}
