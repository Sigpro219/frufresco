'use client';

import React, { useState } from 'react';
import { CheckCircle2, Mail, Phone, UserPlus, XCircle, Building2, Clock } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import type { B2BAccessRequestRow } from '@/lib/b2b/b2bAccessRequests';

interface B2BAccessRequestsPanelProps {
    requests: B2BAccessRequestRow[];
    loading: boolean;
    onApproveAndCreate: (req: B2BAccessRequestRow) => void;
    onReject: (requestId: string) => Promise<void>;
}

const MATCH_BADGE: Record<B2BAccessRequestRow['match_type'], { label: string; bg: string; color: string }> = {
    both: { label: 'Correo + Teléfono', bg: '#DCFCE7', color: '#166534' },
    email: { label: 'Coincide Correo', bg: '#DBEAFE', color: '#1E40AF' },
    phone: { label: 'Coincide Teléfono', bg: '#FEF3C7', color: '#92400E' },
};

export default function B2BAccessRequestsPanel({
    requests,
    loading,
    onApproveAndCreate,
    onReject,
}: B2BAccessRequestsPanelProps) {
    const [rejectingId, setRejectingId] = useState<string | null>(null);
    const pendingRequests = requests.filter((r) => r.status === 'pending');

    if (!loading && pendingRequests.length === 0) {
        return null;
    }

    const handleReject = async (req: B2BAccessRequestRow) => {
        setRejectingId(req.id);
        try {
            await onReject(req.id);
        } finally {
            setRejectingId(null);
        }
    };

    return (
        <div
            style={{
                background: '#FFFDF7',
                border: '1px solid #FDE68A',
                borderRadius: '16px',
                padding: '1rem 1.25rem',
                marginBottom: '1.25rem',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.85rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <UserPlus size={18} color="#B45309" />
                    <span style={{ fontSize: '0.94rem', fontWeight: 900, color: '#0F172A' }}>
                        Solicitudes de Acceso Pendientes
                    </span>
                    <span
                        style={{
                            background: '#B45309',
                            color: '#FFFFFF',
                            borderRadius: '9999px',
                            padding: '2px 8px',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    >
                        {pendingRequests.length}
                    </span>
                </div>
                <span style={{ fontSize: '0.76rem', color: '#78350F', fontWeight: 600 }}>
                    Clientes existentes en BD que solicitaron usuario desde la vitrina
                </span>
            </div>

            {loading ? (
                <div style={{ padding: '0.75rem 0', fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                    Cargando solicitudes pendientes...
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                    {pendingRequests.map((req) => {
                        const badge = MATCH_BADGE[req.match_type] || MATCH_BADGE.email;
                        return (
                            <div
                                key={req.id}
                                style={{
                                    background: '#FFFFFF',
                                    border: `1px solid ${THEME.colors.border}`,
                                    borderRadius: '12px',
                                    padding: '0.85rem 1rem',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '1rem',
                                    flexWrap: 'wrap',
                                }}
                            >
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '240px', flex: 1 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <span style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.88rem' }}>
                                            {req.requester_name}
                                        </span>
                                        <span
                                            style={{
                                                padding: '2px 8px',
                                                borderRadius: '9999px',
                                                background: badge.bg,
                                                color: badge.color,
                                                fontSize: '0.7rem',
                                                fontWeight: 800,
                                            }}
                                        >
                                            {badge.label}
                                        </span>
                                        <span style={{ fontSize: '0.74rem', color: '#64748B', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                            <Clock size={12} />
                                            {formatBogotaDate(req.created_at, { dateStyle: 'short', timeStyle: 'short' })}
                                        </span>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '0.78rem', color: '#334155' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}>
                                            <Building2 size={13} color={THEME.colors.primary} />
                                            {req.company_name} {req.nit ? `(NIT ${req.nit})` : ''}
                                        </span>
                                        {req.company_hint && (
                                            <span style={{ color: '#64748B' }}>Indicó: &quot;{req.company_hint}&quot;</span>
                                        )}
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', fontSize: '0.76rem', color: '#475569' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                            <Mail size={12} /> {req.email}
                                        </span>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                            <Phone size={12} /> {req.phone}
                                        </span>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                    <button
                                        type="button"
                                        onClick={() => onApproveAndCreate(req)}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            padding: '0.45rem 0.85rem',
                                            borderRadius: '9px',
                                            border: 'none',
                                            background: THEME.colors.primary,
                                            color: '#FFFFFF',
                                            fontWeight: 800,
                                            fontSize: '0.78rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <CheckCircle2 size={14} /> Aprobar y Crear Acceso
                                    </button>
                                    <button
                                        type="button"
                                        disabled={rejectingId === req.id}
                                        onClick={() => handleReject(req)}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            padding: '0.45rem 0.75rem',
                                            borderRadius: '9px',
                                            border: '1px solid #FECACA',
                                            background: '#FEF2F2',
                                            color: '#B91C1C',
                                            fontWeight: 700,
                                            fontSize: '0.78rem',
                                            cursor: rejectingId === req.id ? 'wait' : 'pointer',
                                        }}
                                    >
                                        <XCircle size={14} /> {rejectingId === req.id ? 'Rechazando...' : 'Rechazar'}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
