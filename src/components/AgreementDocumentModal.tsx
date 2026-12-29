'use client';

import React, { useEffect, useRef } from 'react';
import { X, Printer, FileCheck2 } from 'lucide-react';
import { OfficialAgreementDocument, printViaNewWindow } from '@/components/print';
import type { B2BClientBillingMeta } from '@/lib/b2b/b2bAgreementUtils';

export interface AgreementDocumentModalProps {
    isOpen: boolean;
    onClose: () => void;
    agreement: any | null;
    clientProfile: any | null;
    todayBogota?: string;
    isMasterAgreement?: boolean;
    clientBillingMeta?: B2BClientBillingMeta | null;
}

export default function AgreementDocumentModal({
    isOpen,
    onClose,
    agreement,
    clientProfile,
    todayBogota,
    isMasterAgreement = false,
    clientBillingMeta = null,
}: AgreementDocumentModalProps) {
    const printDocRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen || !agreement) return null;

    const refCode = agreement.quote_number
        ? `ACU-${agreement.quote_number}`
        : `ACU-${String(agreement.id || '').substring(0, 8).toUpperCase()}`;

    const handlePrint = () => {
        if (printDocRef.current) {
            printViaNewWindow({
                element: printDocRef.current,
                title: `Acuerdo_Comercial_${refCode}`,
                paperSize: 'letter',
                orientation: 'portrait',
                margin: '6mm 8mm',
            });
        }
    };

    return (
        <div
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-label="Documento Oficial de Acuerdo Comercial"
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
                padding: '1rem',
            }}
        >
            <div
                id="printable-agreement-modal"
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '18px',
                    width: '100%',
                    maxWidth: '940px',
                    maxHeight: '92vh',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    fontFamily: 'var(--font-inter), sans-serif',
                }}
            >
                <div
                    className="no-print"
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '0.95rem 1.35rem',
                        backgroundColor: '#0F172A',
                        color: '#FFFFFF',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <FileCheck2 size={20} color="#34D399" />
                        <span style={{ fontWeight: 800, fontSize: '0.95rem', letterSpacing: '-0.01em' }}>
                            Acuerdo Comercial Institucional · {refCode}
                        </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <button
                            type="button"
                            onClick={handlePrint}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                backgroundColor: '#0D7A57',
                                color: '#FFFFFF',
                                border: 'none',
                                padding: '0.5rem 1rem',
                                borderRadius: '8px',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                            }}
                        >
                            <Printer size={15} /> Imprimir / PDF
                        </button>

                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Cerrar"
                            style={{
                                backgroundColor: 'rgba(255,255,255,0.12)',
                                color: '#E2E8F0',
                                border: 'none',
                                width: '32px',
                                height: '32px',
                                borderRadius: '50%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                            }}
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                <div
                    ref={printDocRef}
                    style={{
                        flex: 1,
                        overflowY: 'auto',
                        padding: '1.5rem 1.75rem',
                        backgroundColor: '#FFFFFF',
                    }}
                >
                    <OfficialAgreementDocument
                        agreement={agreement}
                        clientProfile={clientProfile}
                        todayBogota={todayBogota}
                        isMasterAgreement={isMasterAgreement}
                        clientBillingMeta={clientBillingMeta}
                    />
                </div>
            </div>
        </div>
    );
}
