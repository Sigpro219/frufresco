'use client';

import React, { useState, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { X, Sparkles, Zap, FileText, Clock, Edit2, Trash2, Calendar, CheckCircle2, Truck } from 'lucide-react';
import type { B2BCratesInfo } from '@/lib/b2b/b2bDashboardTypes';
import type { B2BClientBillingMeta } from '@/lib/b2b/b2bAgreementUtils';
import type { B2BCrateBranchSummary } from '@/lib/b2b/b2bCratesUtils';

const AgreementDocumentModal = dynamic(() => import('@/components/AgreementDocumentModal'), { ssr: false });
const InvoiceDocumentModal = dynamic(() => import('@/components/InvoiceDocumentModal'), { ssr: false });
const B2BReportNoveltyModal = dynamic(() => import('@/components/B2BReportNoveltyModal'), { ssr: false });

export interface B2BAuxModalsProps {
    activeProfile: any;
    cratesInfo: B2BCratesInfo;
    cratesIsMultiBranchScope?: boolean;
    cratesByBranch?: B2BCrateBranchSummary[];
    selectedBranchId?: string;
    isAgreementModalOpen: boolean;
    selectedAgreementForModal: any | null;
    agreementTodayBogota?: string;
    agreementIsMaster?: boolean;
    agreementBillingMeta?: B2BClientBillingMeta | null;
    onCloseAgreementModal: () => void;
    isInvoiceModalOpen: boolean;
    selectedInvoiceOrder: any | null;
    isLoadingInvoiceDetail?: boolean;
    onCloseInvoiceModal: () => void;
    isReportNoveltyOpen: boolean;
    selectedOrderForNovelty: any | null;
    onCloseNoveltyModal: () => void;
    onNoveltySuccess?: () => void;
    clientId?: string;
    branchId?: string;
    getAuthHeaders?: () => Promise<Record<string, string>>;
    isHelpModalOpen: boolean;
    onCloseHelpModal: () => void;
    isPickupModalOpen: boolean;
    onClosePickupModal: () => void;
    isSubmittingPickup: boolean;
    onSubmitCratePickup: (payload: { quantity: number; notes: string; branchId?: string }) => Promise<void>;
}

export default function B2BAuxModals({
    activeProfile,
    cratesInfo,
    cratesIsMultiBranchScope = false,
    cratesByBranch = [],
    selectedBranchId = '',
    isAgreementModalOpen,
    selectedAgreementForModal,
    agreementTodayBogota,
    agreementIsMaster = false,
    agreementBillingMeta = null,
    onCloseAgreementModal,
    isInvoiceModalOpen,
    selectedInvoiceOrder,
    isLoadingInvoiceDetail = false,
    onCloseInvoiceModal,
    isReportNoveltyOpen,
    selectedOrderForNovelty,
    onCloseNoveltyModal,
    onNoveltySuccess,
    clientId,
    branchId,
    getAuthHeaders,
    isHelpModalOpen,
    onCloseHelpModal,
    isPickupModalOpen,
    onClosePickupModal,
    isSubmittingPickup,
    onSubmitCratePickup,
}: B2BAuxModalsProps) {
    const branchesWithBalance = useMemo(
        () => (cratesByBranch || []).filter((b) => b.crateBalance > 0),
        [cratesByBranch]
    );

    const [modalBranchId, setModalBranchId] = useState<string>('');
    const [qtyText, setQtyText] = useState<string>('1');
    const [notes, setNotes] = useState<string>('');

    useEffect(() => {
        if (!isPickupModalOpen) return;
        const defaultBranch = selectedBranchId || branchesWithBalance[0]?.profileId || '';
        setModalBranchId(defaultBranch);
        const branchBal = defaultBranch
            ? cratesByBranch.find((b) => b.profileId === defaultBranch)?.crateBalance ?? cratesInfo.crateBalance
            : cratesInfo.crateBalance;
        setQtyText(String(Math.max(1, Math.min(1, branchBal || 1))));
        setNotes('');
    }, [isPickupModalOpen, selectedBranchId, branchesWithBalance, cratesByBranch, cratesInfo.crateBalance]);

    useEffect(() => {
        if (!isPickupModalOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !isSubmittingPickup) {
                onClosePickupModal();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isPickupModalOpen, isSubmittingPickup, onClosePickupModal]);

    const effectiveMaxBalance = useMemo(() => {
        if (cratesIsMultiBranchScope && modalBranchId) {
            const hit = cratesByBranch.find((b) => b.profileId === modalBranchId);
            if (hit) return Math.max(0, Number(hit.crateBalance || 0));
        }
        return Math.max(0, Number(cratesInfo.crateBalance || 0));
    }, [cratesIsMultiBranchScope, modalBranchId, cratesByBranch, cratesInfo.crateBalance]);

    const parsedQty = parseInt(qtyText, 10);
    const isQtyValid = Number.isInteger(parsedQty) && parsedQty >= 1 && parsedQty <= effectiveMaxBalance;

    const handleApplyPreset = (ratio: number) => {
        if (effectiveMaxBalance <= 0) return;
        const next = ratio >= 1 ? effectiveMaxBalance : Math.max(1, Math.round(effectiveMaxBalance * ratio));
        setQtyText(String(next));
    };

    const handleSubmitPickup = async () => {
        if (!isQtyValid || isSubmittingPickup) return;
        await onSubmitCratePickup({
            quantity: parsedQty,
            notes: notes.trim(),
            ...(cratesIsMultiBranchScope && modalBranchId ? { branchId: modalBranchId } : {}),
        });
    };

    return (
        <>
            {isAgreementModalOpen && (
                <AgreementDocumentModal
                    isOpen={isAgreementModalOpen}
                    onClose={onCloseAgreementModal}
                    agreement={selectedAgreementForModal}
                    clientProfile={activeProfile}
                    todayBogota={agreementTodayBogota}
                    isMasterAgreement={agreementIsMaster}
                    clientBillingMeta={agreementBillingMeta}
                />
            )}

            {isInvoiceModalOpen && (
                <InvoiceDocumentModal
                    isOpen={isInvoiceModalOpen}
                    onClose={onCloseInvoiceModal}
                    order={selectedInvoiceOrder}
                    clientProfile={activeProfile}
                    isLoadingDetail={isLoadingInvoiceDetail}
                />
            )}

            {isReportNoveltyOpen && (
                <B2BReportNoveltyModal
                    isOpen={isReportNoveltyOpen}
                    onClose={onCloseNoveltyModal}
                    order={selectedOrderForNovelty}
                    clientProfile={activeProfile}
                    clientId={clientId}
                    branchId={branchId}
                    getAuthHeaders={getAuthHeaders}
                    isLoadingDetail={isLoadingInvoiceDetail}
                    onSuccess={() => {
                        onNoveltySuccess?.();
                        window.showToast?.('Tu reporte de novedad ha sido recibido por Calidad FruFresco', 'success');
                    }}
                />
            )}

            {isHelpModalOpen && (
                <div
                    onClick={onCloseHelpModal}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 9999,
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(6px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                        animation: 'fadeIn 0.2s ease-out',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            backgroundColor: 'white',
                            borderRadius: '20px',
                            width: '100%',
                            maxWidth: '680px',
                            maxHeight: '90vh',
                            overflowY: 'auto',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            border: '1px solid #E2E8F0',
                            position: 'relative',
                        }}
                    >
                        <div
                            style={{
                                backgroundColor: '#064E3B',
                                backgroundImage: 'linear-gradient(135deg, #064E3B 0%, #047857 100%)',
                                padding: '1.75rem 2rem',
                                borderRadius: '20px 20px 0 0',
                                color: 'white',
                                position: 'relative',
                            }}
                        >
                            <button
                                onClick={onCloseHelpModal}
                                style={{
                                    position: 'absolute',
                                    top: '1.25rem',
                                    right: '1.25rem',
                                    background: 'rgba(255, 255, 255, 0.15)',
                                    border: 'none',
                                    color: 'white',
                                    width: '32px',
                                    height: '32px',
                                    borderRadius: '50%',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'all 0.2s',
                                }}
                            >
                                <X size={18} />
                            </button>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                                <span style={{ backgroundColor: '#10B981', color: 'white', fontSize: '0.7rem', fontWeight: '900', padding: '3px 10px', borderRadius: '12px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                    Portal Institucional B2B
                                </span>
                            </div>
                            <h2 style={{ fontSize: '1.4rem', fontWeight: '900', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Sparkles size={22} style={{ color: '#34D399' }} /> Autogestión de Pedidos Recurrentes
                            </h2>
                            <p style={{ margin: '6px 0 0 0', fontSize: '0.88rem', color: '#A7F3D0', fontWeight: '500' }}>
                                Guía rápida para programar tus entregas en segundos sin depender de llamadas ni mensajes.
                            </p>
                        </div>

                        <div style={{ padding: '1.75rem 2rem' }}>
                            <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '1rem 1.25rem', marginBottom: '1.5rem', display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                                <Zap size={22} style={{ color: '#059669', flexShrink: 0, marginTop: '2px' }} />
                                <div style={{ fontSize: '0.85rem', color: '#065F46', lineHeight: '1.5', fontWeight: '600' }}>
                                    <strong style={{ color: '#047857' }}>Agiliza tus pedidos recurrentes:</strong> Tu portal recuerda tus productos y volúmenes habituales. No necesitas volver a buscar todo el catálogo desde cero para tus entregas de la semana.
                                </div>
                            </div>

                            <h3 style={{ fontSize: '1rem', fontWeight: '800', color: '#1E293B', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <FileText size={18} style={{ color: 'var(--primary)' }} /> ¿Cómo hacer tu pedido en 4 pasos sencillos?
                            </h3>

                            {[
                                {
                                    num: 1,
                                    icon: <Clock size={16} style={{ color: 'var(--primary)' }} />,
                                    title: 'Selecciona un Pedido Anterior',
                                    body: (
                                        <>
                                            En la barra superior <strong>&quot;Repetir Pedido&quot;</strong> verás hasta tus últimos 20 despachos filtrables por día de la semana. Haz clic en cualquiera de ellos y el sistema cargará instantáneamente tu lista completa de productos con los precios vigentes de tu convenio.
                                        </>
                                    ),
                                },
                                {
                                    num: 2,
                                    icon: <Edit2 size={16} style={{ color: 'var(--primary)' }} />,
                                    title: 'Modifica Cantidades o Agrega/Quita Insumos',
                                    body: (
                                        <>
                                            Usa los botones <strong><code style={{ backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px' }}>+</code></strong> y{' '}
                                            <strong><code style={{ backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px' }}>-</code></strong> para ajustar los kilos o unidades requeridos para hoy. Si hoy no necesitas algún producto, elimina ese renglón con la papelera{' '}
                                            <span style={{ display: 'inline-flex', alignItems: 'center', backgroundColor: '#FEE2E2', padding: '2px 5px', borderRadius: '4px', border: '1px solid #FCA5A5' }}>
                                                <Trash2 size={12} style={{ color: '#DC2626' }} />
                                            </span>
                                            . Si deseas añadir nuevos insumos, búscalos en el catálogo de la izquierda y haz clic en &quot;Agregar&quot;.
                                        </>
                                    ),
                                },
                                {
                                    num: 3,
                                    icon: <Calendar size={16} style={{ color: 'var(--primary)' }} />,
                                    title: 'Elige la Fecha de Entrega Futura',
                                    body: '¡Puedes programar pedidos para días posteriores! Selecciona el día de entrega exacto (según los días habilitados en tu calendario de despacho). Esto asegura la reserva de tu inventario fresco en bodega con suficiente anticipación.',
                                },
                                {
                                    num: 4,
                                    icon: <CheckCircle2 size={16} style={{ color: '#10B981' }} />,
                                    title: 'Confirma tu Pedido en 1 Clic',
                                    body: (
                                        <>
                                            Haz clic en el botón verde <strong>&quot;Confirmar Pedido&quot;</strong>. Tu orden entrará de inmediato a nuestro centro de alistamiento y logística, garantizando tu despacho a tiempo y con factura/remisión según tus acuerdos.
                                        </>
                                    ),
                                },
                            ].map((step) => (
                                <div key={step.num} style={{ display: 'flex', gap: '1rem', marginBottom: '1.25rem', padding: '1rem', backgroundColor: '#F8FAFC', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ width: '36px', height: '36px', borderRadius: '50%', backgroundColor: 'var(--primary)', color: 'white', fontWeight: '900', fontSize: '1.1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                        {step.num}
                                    </div>
                                    <div>
                                        <h4 style={{ margin: '0 0 4px 0', fontSize: '0.92rem', fontWeight: '800', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            {step.icon} {step.title}
                                        </h4>
                                        <p style={{ margin: 0, fontSize: '0.82rem', color: '#475569', lineHeight: '1.45' }}>{step.body}</p>
                                    </div>
                                </div>
                            ))}

                            <div style={{ textAlign: 'center', paddingTop: '0.5rem' }}>
                                <button
                                    onClick={onCloseHelpModal}
                                    style={{
                                        width: '100%',
                                        backgroundColor: 'var(--primary)',
                                        color: 'white',
                                        border: 'none',
                                        padding: '0.85rem 1.5rem',
                                        borderRadius: '12px',
                                        fontWeight: '800',
                                        fontSize: '0.95rem',
                                        cursor: 'pointer',
                                        boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)',
                                        transition: 'all 0.2s',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px',
                                    }}
                                >
                                    <CheckCircle2 size={18} /> ¡Entendido! Empezar a Pedir
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {isPickupModalOpen && (
                <div
                    onClick={() => !isSubmittingPickup && onClosePickupModal()}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Solicitar Recogida de Canastillas"
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(4px)',
                        zIndex: 9999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '18px',
                            maxWidth: '480px',
                            width: '100%',
                            padding: '1.65rem',
                            boxShadow: '0 20px 40px rgba(0,0,0,0.22)',
                            border: '1px solid #E2E8F0',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.15rem', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{ backgroundColor: '#ECFDF5', padding: '8px', borderRadius: '10px', color: '#0D7A57', border: '1px solid #A7F3D0' }}>
                                    <Truck size={20} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#0F172A' }}>Solicitar Recogida de Canastillas</h3>
                                    <p style={{ margin: 0, fontSize: '0.75rem', color: '#475569' }}>Torre de Control de Transporte FruFresco</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={onClosePickupModal}
                                disabled={isSubmittingPickup}
                                aria-label="Cerrar"
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#475569', padding: '4px' }}
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            {cratesIsMultiBranchScope && branchesWithBalance.length > 0 && (
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', marginBottom: '6px' }}>
                                        Sede de Recogida
                                    </label>
                                    <select
                                        value={modalBranchId}
                                        onChange={(e) => setModalBranchId(e.target.value)}
                                        style={{ width: '100%', padding: '0.65rem 0.9rem', borderRadius: '10px', border: '1px solid #CBD5E1', fontSize: '0.86rem', fontWeight: 700, color: '#0F172A', backgroundColor: '#F8FAFC' }}
                                    >
                                        {branchesWithBalance.map((b) => (
                                            <option key={b.profileId} value={b.profileId}>
                                                {b.branchName} ({b.crateBalance} und)
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                                <div style={{ fontSize: '0.72rem', color: '#065F46', fontWeight: 800, textTransform: 'uppercase' }}>Saldo Disponible para Recogida</div>
                                <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#065F46' }}>{effectiveMaxBalance} canastillas en custodia</div>
                            </div>

                            <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <label style={{ fontSize: '0.74rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                        Cantidad a entregar
                                    </label>
                                    {effectiveMaxBalance > 0 && (
                                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                                            {[
                                                { label: '25%', ratio: 0.25 },
                                                { label: '50%', ratio: 0.5 },
                                                { label: `Todas (${effectiveMaxBalance})`, ratio: 1 },
                                            ].map((preset) => (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    onClick={() => handleApplyPreset(preset.ratio)}
                                                    style={{
                                                        padding: '2px 8px',
                                                        borderRadius: '6px',
                                                        border: '1px solid #A7F3D0',
                                                        backgroundColor: '#ECFDF5',
                                                        color: '#065F46',
                                                        fontWeight: 800,
                                                        fontSize: '0.72rem',
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={qtyText}
                                    onChange={(e) => setQtyText(e.target.value.replace(/[^0-9]/g, ''))}
                                    style={{
                                        width: '100%',
                                        padding: '0.7rem 0.95rem',
                                        borderRadius: '10px',
                                        border: !qtyText || isQtyValid ? '1px solid #CBD5E1' : '1.5px solid #DC2626',
                                        fontSize: '1.05rem',
                                        fontWeight: 900,
                                        color: '#0F172A',
                                        boxSizing: 'border-box',
                                    }}
                                />
                                {qtyText !== '' && !isQtyValid && (
                                    <div style={{ fontSize: '0.74rem', color: '#B91C1C', fontWeight: 700, marginTop: '4px' }}>
                                        Ingresa un entero entre 1 y {effectiveMaxBalance} canastillas.
                                    </div>
                                )}
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', marginBottom: '6px' }}>
                                    Instrucciones de Recepción / Horario
                                </label>
                                <textarea
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    placeholder="Ej: En muelle de descarga con bodega, disponible de 14:00 a 17:00..."
                                    style={{ width: '100%', padding: '0.7rem 0.95rem', borderRadius: '10px', border: '1px solid #CBD5E1', fontSize: '0.84rem', color: '#0F172A', minHeight: '78px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                                />
                            </div>

                            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.35rem', paddingTop: '0.85rem', borderTop: '1px solid #E2E8F0' }}>
                                <button
                                    type="button"
                                    onClick={onClosePickupModal}
                                    disabled={isSubmittingPickup}
                                    style={{ padding: '0.6rem 1.15rem', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    disabled={isSubmittingPickup || !isQtyValid}
                                    onClick={handleSubmitPickup}
                                    style={{
                                        padding: '0.6rem 1.35rem',
                                        borderRadius: '10px',
                                        border: 'none',
                                        backgroundColor: isSubmittingPickup || !isQtyValid ? '#CBD5E1' : '#0D7A57',
                                        color: isSubmittingPickup || !isQtyValid ? '#334155' : '#FFFFFF',
                                        fontWeight: 900,
                                        fontSize: '0.84rem',
                                        cursor: isSubmittingPickup || !isQtyValid ? 'not-allowed' : 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                    }}
                                >
                                    <Truck size={16} /> {isSubmittingPickup ? 'Radicando...' : 'Confirmar Solicitud'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
