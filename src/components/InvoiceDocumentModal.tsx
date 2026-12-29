'use client';

import React, { useEffect, useRef } from 'react';
import { X, Printer, FileText, Loader2 } from 'lucide-react';
import { printViaNewWindow, OfficialRemissionDocument } from '@/components/print';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import type { OfficialRemissionOrder, OfficialRemissionProfile } from '@/lib/print/officialRemissionUtils';

interface InvoiceDocumentModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: (OfficialRemissionOrder & Record<string, any>) | null;
    clientProfile: (OfficialRemissionProfile & Record<string, any>) | null;
    isLoadingDetail?: boolean;
}

export default function InvoiceDocumentModal({
    isOpen,
    onClose,
    order,
    clientProfile,
    isLoadingDetail = false,
}: InvoiceDocumentModalProps) {
    // Rules of Hooks: useRef y useEffect siempre antes de cualquier return condicional
    const printDocRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen || !order) return null;

    const friendlyRef = order.friendly_id || getFriendlyOrderId(order);
    const invoiceNumber = order.invoice_number ? String(order.invoice_number).trim() : null;
    const items = Array.isArray(order.order_items) ? order.order_items : [];

    const resolvedCompany =
        order.branch_name ||
        (Array.isArray(order.profile) ? order.profile[0]?.company_name : order.profile?.company_name) ||
        clientProfile?.company_name ||
        'Cliente Institucional';

    const handlePrint = () => {
        if (printDocRef.current) {
            printViaNewWindow({
                element: printDocRef.current,
                title: invoiceNumber ? `Factura_${invoiceNumber}_Remision_${friendlyRef}` : `Remision_${friendlyRef}`,
                paperSize: 'letter',
                orientation: 'portrait',
                margin: '6mm 8mm',
            });
        }
    };

    return (
        <div
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.75)',
                backdropFilter: 'blur(6px)',
                zIndex: 9999,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                overflowY: 'auto',
                padding: '1.5rem 1rem',
            }}
        >
            {/* Top Toolbar (Excluded from print) */}
            <div
                className="no-print"
                style={{
                    width: '100%',
                    maxWidth: '215.9mm',
                    backgroundColor: 'white',
                    padding: '0.85rem 1.25rem',
                    borderRadius: '16px',
                    marginBottom: '1rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div
                        style={{
                            width: '36px',
                            height: '36px',
                            borderRadius: '10px',
                            backgroundColor: '#ECFDF5',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--primary)',
                        }}
                    >
                        <FileText size={20} strokeWidth={2.2} />
                    </div>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: '#0F172A' }}>
                            {invoiceNumber ? `Factura ${invoiceNumber} · Remisión #${friendlyRef}` : `Remisión #${friendlyRef}`}
                        </h3>
                        <p style={{ margin: 0, fontSize: '0.75rem', color: '#475569', fontWeight: '600' }}>
                            {resolvedCompany}
                        </p>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <button
                        type="button"
                        onClick={handlePrint}
                        disabled={isLoadingDetail && items.length === 0}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            backgroundColor: 'var(--primary)',
                            color: 'white',
                            border: 'none',
                            padding: '0.55rem 1.25rem',
                            borderRadius: '10px',
                            fontWeight: '800',
                            fontSize: '0.85rem',
                            cursor: isLoadingDetail && items.length === 0 ? 'wait' : 'pointer',
                            boxShadow: '0 4px 12px rgba(13, 122, 87, 0.25)',
                            transition: 'all 0.2s',
                        }}
                    >
                        <Printer size={16} strokeWidth={2.2} /> Imprimir / PDF
                    </button>

                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            background: '#F1F5F9',
                            border: 'none',
                            color: '#475569',
                            width: '36px',
                            height: '36px',
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                        }}
                        title="Cerrar"
                        aria-label="Cerrar"
                    >
                        <X size={18} strokeWidth={2.2} />
                    </button>
                </div>
            </div>

            {/* Printable Official Remission Sheet Container */}
            <div
                ref={printDocRef}
                className="printable-sheet-wrapper"
                style={{ width: '100%', display: 'flex', justifyContent: 'center' }}
            >
                {isLoadingDetail && items.length === 0 ? (
                    <div
                        style={{
                            width: '100%',
                            maxWidth: '215.9mm',
                            backgroundColor: '#FFFFFF',
                            borderRadius: '12px',
                            padding: '3rem 1.5rem',
                            textAlign: 'center',
                            color: '#475569',
                            fontSize: '0.9rem',
                            fontWeight: '700',
                            boxShadow: '0 10px 30px rgba(15, 23, 42, 0.12)',
                        }}
                    >
                        <Loader2 className="animate-spin" size={22} style={{ display: 'inline', marginRight: '8px', verticalAlign: 'middle' }} />
                        Cargando detalle de productos...
                    </div>
                ) : (
                    <OfficialRemissionDocument
                        order={order}
                        clientProfileFallback={clientProfile}
                        mode="b2b_single"
                    />
                )}
            </div>
        </div>
    );
}
