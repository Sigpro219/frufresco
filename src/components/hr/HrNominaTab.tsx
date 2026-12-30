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
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', borderBottom: '1px solid #E2E8F0' }}>
                <button
                    type="button"
                    onClick={() => onChangeSubtab('quincena')}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        minHeight: '44px',
                        padding: '8px 14px',
                        border: 'none',
                        borderBottom: effectiveSub === 'quincena' ? `2.5px solid ${THEME.colors.primary}` : '2.5px solid transparent',
                        backgroundColor: 'transparent',
                        fontSize: '0.82rem',
                        fontWeight: effectiveSub === 'quincena' ? 800 : 600,
                        cursor: 'pointer',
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
                            minHeight: '44px',
                            padding: '8px 14px',
                            border: 'none',
                            borderBottom: effectiveSub === 'prestaciones-pila' ? `2.5px solid ${THEME.colors.primary}` : '2.5px solid transparent',
                            backgroundColor: 'transparent',
                            fontSize: '0.82rem',
                            fontWeight: effectiveSub === 'prestaciones-pila' ? 800 : 600,
                            cursor: 'pointer',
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
