'use client';

import React from 'react';
import { QrCode, ShoppingBag, Banknote, AlertCircle, Lock } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';
import HrPickupQrSubtab from './HrPickupQrSubtab';
import HrInternalStoreTab from './HrInternalStoreTab';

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
        { id: 'prestamos', label: 'Préstamos (Ola 3)', icon: <Banknote size={14} /> },
        { id: 'rnc', label: 'Cobros RNC/PQRS (Ola 3)', icon: <AlertCircle size={14} /> },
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

            {subtab === 'qr' && <HrPickupQrSubtab hrRole={hrRole} onNotify={onNotify} />}
            {subtab === 'segundas' && <HrInternalStoreTab hrRole={hrRole} onNotify={onNotify} />}
            {(subtab === 'prestamos' || subtab === 'rnc') && (
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '2rem', textAlign: 'center', color: '#475569' }}>
                    <Lock size={28} color="#94A3B8" style={{ marginBottom: '0.5rem' }} />
                    <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#0F172A' }}>
                        Sub-módulo programado para Ola 3
                    </div>
                    <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                        La gestión de {subtab === 'prestamos' ? 'Créditos y Adelantos (1..60 cuotas)' : 'Cobros RNC / PQRS'} se habilitará al desplegar Ola 3.
                    </div>
                </div>
            )}
        </div>
    );
}
