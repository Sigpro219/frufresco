'use client';

import React from 'react';
import { AlertTriangle, ArrowRight, Building2, Layers, ShieldCheck, X } from 'lucide-react';
import type { AgreementConflict, BranchAgreementException } from '@/lib/commercial/agreementConflictGuard';

export interface AgreementPathSwitchModalProps {
    isOpen: boolean;
    targetChannel: 'master' | 'individual';
    targetAgreementName: string;
    conflicts: AgreementConflict[];
    branchExceptions?: BranchAgreementException[];
    isSubmitting?: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}

export function AgreementPathSwitchModal({
    isOpen,
    targetChannel,
    targetAgreementName,
    conflicts,
    branchExceptions = [],
    isSubmitting = false,
    onCancel,
    onConfirm,
}: AgreementPathSwitchModalProps) {
    if (!isOpen) return null;

    const hasMasterSource = conflicts.some((c) => c.channel === 'master');
    const hasIndividualSource = conflicts.some((c) => c.channel === 'individual');
    const sourceLabel = hasMasterSource && hasIndividualSource
        ? 'Camino 2 / Camino 3 previo'
        : hasMasterSource
            ? 'Camino 2 (Lista Maestra)'
            : 'Camino 3 (Acuerdo 1 a 1)';
    const targetLabel = targetChannel === 'master'
        ? 'Camino 2 (Lista Maestra)'
        : 'Camino 3 (Acuerdo 1 a 1)';

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="agreement-switch-modal-title"
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 9999,
                backgroundColor: 'rgba(15, 23, 42, 0.6)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                style={{
                    width: '100%',
                    maxWidth: '620px',
                    backgroundColor: '#FFFFFF',
                    borderRadius: '14px',
                    border: '1px solid #E2E8F0',
                    boxShadow: '0 24px 48px rgba(15, 23, 42, 0.22)',
                    overflow: 'hidden',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '16px 20px',
                        backgroundColor: '#FFFBEB',
                        borderBottom: '1px solid #FDE68A',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                            style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: '10px',
                                backgroundColor: '#FEF3C7',
                                color: '#B45309',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}
                        >
                            <AlertTriangle size={20} />
                        </div>
                        <div>
                            <h3
                                id="agreement-switch-modal-title"
                                style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#78350F' }}
                            >
                                Confirmar cambio de camino comercial
                            </h3>
                            <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#92400E' }}>
                                Regla de exclusividad: un cliente solo puede estar activo en Camino 2 o en Camino 3.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={isSubmitting}
                        aria-label="Cerrar"
                        style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#92400E',
                            cursor: isSubmitting ? 'not-allowed' : 'pointer',
                            padding: '4px',
                            display: 'flex',
                            alignItems: 'center',
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '10px',
                            flexWrap: 'wrap',
                            padding: '10px 14px',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '10px',
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            color: '#1E293B',
                        }}
                    >
                        <span style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                            {sourceLabel}
                        </span>
                        <ArrowRight size={16} color="#64748B" />
                        <span style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#DCFCE7', color: '#166534' }}>
                            {targetLabel}
                        </span>
                    </div>

                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#334155', lineHeight: 1.5 }}>
                        Al confirmar, se desactivará automáticamente el acuerdo anterior de los{' '}
                        <strong>{conflicts.length}</strong> perfil(es) listados abajo para pasar exclusivamente a{' '}
                        <strong>{targetAgreementName}</strong>.
                    </p>

                    <div
                        style={{
                            maxHeight: '220px',
                            overflowY: 'auto',
                            border: '1px solid #E2E8F0',
                            borderRadius: '10px',
                            backgroundColor: '#FFFFFF',
                        }}
                    >
                        {conflicts.map((c, idx) => (
                            <div
                                key={`${c.clientId}-${c.existingModelId || c.existingQuoteId || idx}`}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '12px',
                                    padding: '10px 14px',
                                    borderBottom: idx < conflicts.length - 1 ? '1px solid #F1F5F9' : 'none',
                                    fontSize: '0.8rem',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                    {c.channel === 'master' ? (
                                        <Layers size={15} color="#0369A1" style={{ flexShrink: 0 }} />
                                    ) : (
                                        <Building2 size={15} color="#B45309" style={{ flexShrink: 0 }} />
                                    )}
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {c.clientName}
                                        </div>
                                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                            Actual: {c.channel === 'master' ? 'Camino 2' : 'Camino 3'} — {c.existingName}
                                        </div>
                                    </div>
                                </div>
                                <span
                                    style={{
                                        fontSize: '0.72rem',
                                        fontWeight: 700,
                                        color: '#475569',
                                        backgroundColor: '#F1F5F9',
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    {c.validUntil ? `Vence ${c.validUntil}` : 'Sin fecha'}
                                </span>
                            </div>
                        ))}
                    </div>

                    {branchExceptions.length > 0 && (
                        <div
                            style={{
                                padding: '10px 14px',
                                borderRadius: '10px',
                                backgroundColor: '#F0FDF4',
                                border: '1px solid #BBF7D0',
                                fontSize: '0.78rem',
                                color: '#166534',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '8px',
                            }}
                        >
                            <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: '1px' }} />
                            <div>
                                <strong>Sedes con acuerdo propio independiente preservadas intactas ({branchExceptions.length}):</strong>{' '}
                                {branchExceptions.slice(0, 6).map((b) => `${b.branchName} (${b.existingName})`).join(', ')}
                                {branchExceptions.length > 6 ? ` y ${branchExceptions.length - 6} más.` : '.'}
                            </div>
                        </div>
                    )}
                </div>

                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'flex-end',
                        gap: '10px',
                        padding: '14px 20px',
                        backgroundColor: '#F8FAFC',
                        borderTop: '1px solid #E2E8F0',
                    }}
                >
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={isSubmitting}
                        style={{
                            padding: '9px 16px',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            color: '#475569',
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            cursor: isSubmitting ? 'not-allowed' : 'pointer',
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        disabled={isSubmitting}
                        style={{
                            padding: '9px 18px',
                            borderRadius: '8px',
                            border: 'none',
                            backgroundColor: isSubmitting ? '#94A3B8' : '#0D7A57',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: isSubmitting ? 'not-allowed' : 'pointer',
                        }}
                    >
                        {isSubmitting ? 'Aplicando cambio...' : 'Confirmar cambio de camino'}
                    </button>
                </div>
            </div>
        </div>
    );
}
