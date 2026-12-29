'use client';

import React from 'react';
import { X, Sparkles, Zap, FileText, Clock, Edit2, Trash2, Calendar, CheckCircle2, Truck } from 'lucide-react';
import InvoiceDocumentModal from '@/components/InvoiceDocumentModal';
import AgreementDocumentModal from '@/components/AgreementDocumentModal';
import B2BReportNoveltyModal from '@/components/B2BReportNoveltyModal';
import { B2BCratesInfo } from '@/lib/b2b/b2bDashboardTypes';

interface B2BAuxModalsProps {
    activeProfile: any;
    cratesInfo: B2BCratesInfo;
    isAgreementModalOpen: boolean;
    selectedAgreementForModal: any | null;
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
    pickupQuantity: number;
    setPickupQuantity: (val: number) => void;
    pickupNotes: string;
    setPickupNotes: (val: string) => void;
    isSubmittingPickup: boolean;
    onSubmitCratePickup: () => Promise<void>;
}

export default function B2BAuxModals({
    activeProfile,
    cratesInfo,
    isAgreementModalOpen,
    selectedAgreementForModal,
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
    pickupQuantity,
    setPickupQuantity,
    pickupNotes,
    setPickupNotes,
    isSubmittingPickup,
    onSubmitCratePickup,
}: B2BAuxModalsProps) {
    return (
        <>
            <AgreementDocumentModal
                isOpen={isAgreementModalOpen}
                onClose={onCloseAgreementModal}
                agreement={selectedAgreementForModal}
                clientProfile={activeProfile}
            />

            <InvoiceDocumentModal
                isOpen={isInvoiceModalOpen}
                onClose={onCloseInvoiceModal}
                order={selectedInvoiceOrder}
                clientProfile={activeProfile}
                isLoadingDetail={isLoadingInvoiceDetail}
            />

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
                                    <strong style={{ color: '#047857' }}>¡Ahorra hasta un 80% de tiempo diario!</strong> Tu portal recuerda tus productos y volúmenes habituales. No necesitas volver a buscar todo el catálogo desde cero para tus entregas de la semana.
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
                                            En la barra superior <strong>&quot;Repetir Pedido&quot;</strong> verás tus últimos 5 despachos (ej:{' '}
                                            <code style={{ backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px', color: '#1E293B' }}>#639 (24 jul)</code>). Haz clic en cualquiera de ellos y el sistema cargará instantáneamente tu lista completa de insumos con los precios vigentes de tu convenio.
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
                                    body: '¡Puedes programar pedidos para días posteriores! Selecciona el día de entrega exacto (de lunes a viernes). Esto asegura la reserva de tu inventario fresco en bodega con suficiente anticipación.',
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
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <div style={{ backgroundColor: 'white', borderRadius: '20px', maxWidth: '480px', width: '100%', padding: '1.75rem', boxShadow: '0 20px 40px rgba(0,0,0,0.2)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{ backgroundColor: '#E0F2FE', padding: '8px', borderRadius: '12px', color: '#0284C7' }}>
                                    <Truck size={20} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: '#0F172A' }}>Solicitar Recogida de Canastillas</h3>
                                    <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748B' }}>Torre de Control de Transporte FruFresco</p>
                                </div>
                            </div>
                            <button onClick={onClosePickupModal} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B', padding: '4px' }}>
                                <X size={20} />
                            </button>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                            <div style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                                <div style={{ fontSize: '0.75rem', color: '#166534', fontWeight: '800', textTransform: 'uppercase' }}>Saldo Actual en Custodia</div>
                                <div style={{ fontSize: '1.4rem', fontWeight: '950', color: '#15803D' }}>{cratesInfo.crateBalance} canastillas prestadas</div>
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', marginBottom: '6px' }}>
                                    ¿Cuántas canastillas vacías tienes listas para entregar?
                                </label>
                                <input
                                    type="number"
                                    min="1"
                                    max={cratesInfo.crateBalance || 500}
                                    value={pickupQuantity}
                                    onChange={(e) => setPickupQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                                    style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #CBD5E1', fontSize: '1.1rem', fontWeight: '900', color: '#0F172A', boxSizing: 'border-box' }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', marginBottom: '6px' }}>
                                    Instrucciones de Recepción / Horario
                                </label>
                                <textarea
                                    value={pickupNotes}
                                    onChange={(e) => setPickupNotes(e.target.value)}
                                    placeholder="Ej: En muelle de descarga con el chef ejecutivo, disponible de 14:00 a 17:00..."
                                    style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #CBD5E1', fontSize: '0.85rem', color: '#0F172A', minHeight: '80px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                                />
                            </div>

                            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem', paddingTop: '0.85rem', borderTop: '1px solid #E2E8F0' }}>
                                <button
                                    onClick={onClosePickupModal}
                                    style={{ padding: '0.65rem 1.25rem', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#64748B', fontWeight: '700', fontSize: '0.85rem', cursor: 'pointer' }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    disabled={isSubmittingPickup}
                                    onClick={onSubmitCratePickup}
                                    style={{ padding: '0.65rem 1.5rem', borderRadius: '10px', border: 'none', backgroundColor: '#0284C7', color: 'white', fontWeight: '900', fontSize: '0.85rem', cursor: isSubmittingPickup ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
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
