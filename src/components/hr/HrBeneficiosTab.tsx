'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { QrCode, ShoppingBag, Banknote, AlertCircle } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';
import HrPickupQrSubtab from './HrPickupQrSubtab';
import HrInternalStoreTab from './HrInternalStoreTab';

const HrLoansSubtab = dynamic(() => import('./HrLoansSubtab'), { ssr: false });
const HrRncSubtab = dynamic(() => import('./HrRncSubtab'), { ssr: false });

export type BeneficiosSubtab = 'qr' | 'segundas' | 'prestamos' | 'rnc';

interface Props {
    hrRole: HrEffectiveRole;
    subtab: BeneficiosSubtab;
    onChangeSubtab: (sub: BeneficiosSubtab) => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrBeneficiosTab({ hrRole, subtab, onChangeSubtab, onNotify }: Props) {
    const subs: Array<{ id: BeneficiosSubtab; label: string; icon: React.ReactNode }> = [
        { id: 'qr', label: 'Entregas QR Bodega', icon: <QrCode size={14} /> },
        { id: 'segundas', label: 'Tienda Segundas', icon: <ShoppingBag size={14} /> },
        { id: 'prestamos', label: 'Préstamos', icon: <Banknote size={14} /> },
        { id: 'rnc', label: 'Cobros RNC / PQRS', icon: <AlertCircle size={14} /> },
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

            {subtab === 'qr' && <HrPickupQrSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'segundas' && <HrInternalStoreTab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'prestamos' && <HrLoansSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'rnc' && <HrRncSubtab hrRole={hrRole} onNotify={onNotify} />}
        </div>
    );
}
