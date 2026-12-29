'use client';

import React, { useState } from 'react';
import {
    CheckCircle2,
    Calendar,
    MapPin,
    Clock,
    FileText,
    Printer,
    PlusCircle,
    AlertTriangle,
    Info,
    X,
    MessageCircle,
    Loader2,
    Building2,
} from 'lucide-react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import { formatBogotaDate } from '@/lib/dateUtils';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import type { B2BSelfServiceLockCode } from '@/lib/b2b/b2bSelfServiceEditGuard';

export interface B2BOrderConfirmationData {
    mode: 'created' | 'updated';
    orderId: string;
    friendlyId: string;
    status: string;
    canEdit: boolean;
    lockReasonCode: B2BSelfServiceLockCode | null;
    deliveryDate: string;
    branchName: string;
    shippingAddress: string;
    itemsCount: number;
    totalWeightKg: number;
    total: number;
    agreedTotal: number;
    previousTotal?: number;
    editWindowDeadlineLabel: string | null;
    splitOrderId?: string | null;
    splitFriendlyId?: string | null;
    isOffAgreementOnly?: boolean;
    offAgreementItems?: Array<{
        product_id: string;
        accounting_id: number | string | null;
        name: string;
        quantity: number;
        unit: string;
    }>;
}

interface B2BOrderConfirmationModalProps {
    data: B2BOrderConfirmationData | null;
    locale?: string;
    onClose: () => void;
    onViewReceipt: (orderId: string) => Promise<boolean>;
    onGoToInvoices: () => void;
    onNewOrder: () => void;
}

export default function B2BOrderConfirmationModal({
    data,
    locale = 'es',
    onClose,
    onViewReceipt,
    onGoToInvoices,
    onNewOrder,
}: B2BOrderConfirmationModalProps) {
    const [loadingReceipt, setLoadingReceipt] = useState(false);
    const [receiptError, setReceiptError] = useState<string | null>(null);

    if (!data) return null;

    const isEn = locale === 'en';
    const isUpdated = data.mode === 'updated';
    const hasSplitNotice = Boolean(data.splitOrderId || data.isOffAgreementOnly);
    const offItems = Array.isArray(data.offAgreementItems) ? data.offAgreementItems : [];

    const formattedDeliveryDate = formatBogotaDate(
        data.deliveryDate,
        { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
        data.deliveryDate
    );

    const handleViewReceiptClick = async () => {
        setReceiptError(null);
        setLoadingReceipt(true);
        try {
            const ok = await onViewReceipt(data.orderId);
            if (!ok) {
                setReceiptError(
                    isEn
                        ? 'Could not load the receipt right now. Please try again or view it in My Invoices.'
                        : 'No fue posible abrir el comprobante en este momento. Intenta de nuevo o consúltalo en Mis Facturas.'
                );
            }
        } catch {
            setReceiptError(
                isEn
                    ? 'Connection error loading the receipt.'
                    : 'Error de conexión al cargar el comprobante.'
            );
        } finally {
            setLoadingReceipt(false);
        }
    };

    const supportWaUrl = `https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=${encodeURIComponent(
        `Hola equipo FruFresco, necesito apoyo con el pedido ${data.friendlyId} (${data.branchName}) programado para ${data.deliveryDate}.`
    )}`;

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="b2b-confirm-modal-title"
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.65)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 2200,
                padding: '1rem',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '22px',
                    width: '100%',
                    maxWidth: '580px',
                    maxHeight: '92dvh',
                    overflowY: 'auto',
                    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.28)',
                    border: '1px solid #E2E8F0',
                    position: 'relative',
                }}
            >
                <button
                    type="button"
                    aria-label={isEn ? 'Close' : 'Cerrar'}
                    onClick={onClose}
                    style={{
                        position: 'absolute',
                        top: '1rem',
                        right: '1rem',
                        width: '34px',
                        height: '34px',
                        borderRadius: '50%',
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#F8FAFC',
                        color: '#475569',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                    }}
                >
                    <X size={17} />
                </button>

                {/* Header editorial */}
                <div
                    style={{
                        padding: '1.65rem 1.75rem 1.25rem',
                        borderBottom: '1px solid #E2E8F0',
                        background: 'linear-gradient(180deg, #ECFDF5 0%, #FFFFFF 100%)',
                        borderRadius: '22px 22px 0 0',
                        textAlign: 'center',
                    }}
                >
                    <div
                        style={{
                            width: '54px',
                            height: '54px',
                            borderRadius: '50%',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 0.75rem',
                            boxShadow: '0 10px 20px rgba(13, 122, 87, 0.22)',
                        }}
                    >
                        <CheckCircle2 size={28} strokeWidth={2.3} />
                    </div>
                    <span
                        style={{
                            display: 'inline-block',
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            letterSpacing: '0.06em',
                            textTransform: 'uppercase',
                            color: '#065F46',
                            backgroundColor: '#D1FAE5',
                            padding: '3px 10px',
                            borderRadius: '999px',
                            marginBottom: '0.45rem',
                        }}
                    >
                        {isUpdated
                            ? isEn
                                ? 'Order Updated'
                                : 'Cambios Guardados'
                            : isEn
                              ? 'Order Confirmed'
                              : 'Pedido Radicado'}
                    </span>
                    <h2
                        id="b2b-confirm-modal-title"
                        style={{
                            margin: 0,
                            fontFamily: 'var(--font-outfit), sans-serif',
                            fontSize: '1.45rem',
                            fontWeight: 900,
                            color: '#0F172A',
                            letterSpacing: '-0.02em',
                        }}
                    >
                        {isUpdated
                            ? `Tu pedido #${data.friendlyId} fue actualizado`
                            : `Recibimos tu pedido #${data.friendlyId}`}
                    </h2>
                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.88rem', color: '#475569', fontWeight: 500 }}>
                        {isUpdated
                            ? 'Los nuevos insumos y cantidades ya quedaron registrados para tu despacho.'
                            : 'Ya quedó en firme en nuestra programación agro-logística.'}
                    </p>
                </div>

                <div style={{ padding: '1.25rem 1.5rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {/* Meta sede / fecha / dirección */}
                    <div
                        style={{
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '14px',
                            padding: '0.9rem 1rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.5rem',
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.85rem', color: '#0F172A', fontWeight: 700 }}>
                            <Calendar size={16} style={{ color: '#0D7A57', flexShrink: 0 }} />
                            <span style={{ textTransform: 'capitalize' }}>Entrega: {formattedDeliveryDate}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', color: '#334155', fontWeight: 600 }}>
                            <Building2 size={16} style={{ color: '#64748B', flexShrink: 0 }} />
                            <span>{data.branchName}</span>
                        </div>
                        {data.shippingAddress && data.shippingAddress.trim().length > 0 && (
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.82rem', color: '#475569', fontWeight: 500 }}>
                                <MapPin size={16} style={{ color: '#64748B', flexShrink: 0, marginTop: '2px' }} />
                                <span>{data.shippingAddress}</span>
                            </div>
                        )}
                    </div>

                    {/* Franja compacta */}
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                            gap: '0.6rem',
                        }}
                    >
                        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.7rem 0.75rem', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                                Insumos
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                                {data.itemsCount}
                            </div>
                        </div>
                        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.7rem 0.75rem', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                                Peso estimado
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                                {data.totalWeightKg} Kg
                            </div>
                        </div>
                        <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '0.7rem 0.75rem', textAlign: 'center' }}>
                            <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#065F46', textTransform: 'uppercase' }}>
                                Total pactado
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#065F46', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                                ${formatB2BPrice(data.total)}
                            </div>
                        </div>
                    </div>

                    {/* Aviso amigable si hubo ítems fuera de convenio */}
                    {hasSplitNotice && (
                        <div
                            style={{
                                backgroundColor: '#FFFBEB',
                                border: '1px solid #FCD34D',
                                borderRadius: '14px',
                                padding: '0.9rem 1rem',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.45rem',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '0.86rem', color: '#92400E' }}>
                                <Info size={17} style={{ color: '#D97706', flexShrink: 0 }} />
                                <span>
                                    {data.isOffAgreementOnly
                                        ? 'Pedido registrado pendiente de valoración comercial ($0)'
                                        : `Incluimos una remisión adicional (#${data.splitFriendlyId || 'pendiente'}) para productos fuera de convenio`}
                                </span>
                            </div>
                            <p style={{ margin: 0, fontSize: '0.8rem', color: '#78350F', lineHeight: 1.45 }}>
                                {data.isOffAgreementOnly
                                    ? 'Estos productos no hacen parte de tu convenio actual. Nuestro equipo comercial asignará el precio oficial antes de la facturación.'
                                    : 'Tus productos del convenio quedaron confirmados con su tarifa pactada. Los ítems fuera de convenio entraron en remisión aparte ($0) para valoración comercial.'}
                            </p>
                            {offItems.length > 0 && (
                                <ul style={{ margin: '0.2rem 0 0', paddingLeft: '1.1rem', fontSize: '0.78rem', color: '#78350F', fontWeight: 600 }}>
                                    {offItems.slice(0, 5).map((item) => (
                                        <li key={`${item.product_id}-${item.unit}`}>
                                            {item.accounting_id ? `#${item.accounting_id} · ` : ''}
                                            {item.name} ({item.quantity} {item.unit})
                                        </li>
                                    ))}
                                    {offItems.length > 5 && <li>+{offItems.length - 5} productos más</li>}
                                </ul>
                            )}
                        </div>
                    )}

                    {/* Bloque Ventana de Cambios */}
                    {data.canEdit && data.editWindowDeadlineLabel ? (
                        <div
                            style={{
                                backgroundColor: '#F0FDF4',
                                border: '1px solid #BBF7D0',
                                borderRadius: '14px',
                                padding: '0.85rem 1rem',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '10px',
                            }}
                        >
                            <Clock size={18} style={{ color: '#0D7A57', flexShrink: 0, marginTop: '2px' }} />
                            <div style={{ fontSize: '0.82rem', color: '#14532D', lineHeight: 1.45 }}>
                                <strong style={{ display: 'block', fontWeight: 800, marginBottom: '2px' }}>
                                    Ventana de cambios abierta · {data.editWindowDeadlineLabel}
                                </strong>
                                Si necesitas ajustar cantidades, cambiar la fecha o cancelar este pedido, puedes hacerlo directamente desde <strong>Mis Facturas</strong> antes del cierre operativo.
                            </div>
                        </div>
                    ) : (
                        <div
                            style={{
                                backgroundColor: '#F8FAFC',
                                border: '1px solid #CBD5E1',
                                borderRadius: '14px',
                                padding: '0.85rem 1rem',
                                display: 'flex',
                                alignItems: 'flex-start',
                                justifyContent: 'space-between',
                                gap: '10px',
                                flexWrap: 'wrap',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: '1 1 260px' }}>
                                <Info size={18} style={{ color: '#475569', flexShrink: 0, marginTop: '2px' }} />
                                <div style={{ fontSize: '0.81rem', color: '#334155', lineHeight: 1.45 }}>
                                    <strong style={{ display: 'block', fontWeight: 800, color: '#0F172A', marginBottom: '2px' }}>
                                        Cambios asistidos por Soporte B2B
                                    </strong>
                                    {hasSplitNotice
                                        ? 'Los pedidos con productos fuera de convenio se ajustan directamente con nuestro equipo comercial.'
                                        : 'La programación para esta fecha ya inició alistamiento; si necesitas un ajuste de última hora, escríbenos.'}
                                </div>
                            </div>
                            <a
                                href={supportWaUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '0.45rem 0.85rem',
                                    borderRadius: '10px',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    fontSize: '0.78rem',
                                    fontWeight: 800,
                                    textDecoration: 'none',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                <MessageCircle size={15} /> Soporte B2B
                            </a>
                        </div>
                    )}

                    {receiptError && (
                        <div
                            style={{
                                backgroundColor: '#FEF2F2',
                                border: '1px solid #FCA5A5',
                                borderRadius: '12px',
                                padding: '0.7rem 0.9rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                color: '#991B1B',
                                fontSize: '0.8rem',
                                fontWeight: 700,
                            }}
                        >
                            <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                            <span>{receiptError}</span>
                        </div>
                    )}

                    {/* Acciones */}
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                            gap: '0.6rem',
                            paddingTop: '0.25rem',
                        }}
                    >
                        <button
                            type="button"
                            onClick={handleViewReceiptClick}
                            disabled={loadingReceipt}
                            style={{
                                minHeight: '44px',
                                padding: '0.65rem 0.9rem',
                                borderRadius: '12px',
                                border: '1.5px solid #0D7A57',
                                backgroundColor: '#0D7A57',
                                color: '#FFFFFF',
                                fontWeight: 800,
                                fontSize: '0.84rem',
                                cursor: loadingReceipt ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '7px',
                            }}
                        >
                            {loadingReceipt ? (
                                <Loader2 size={16} className="animate-spin" />
                            ) : (
                                <Printer size={16} />
                            )}
                            <span>Ver / Imprimir Comprobante</span>
                        </button>

                        <button
                            type="button"
                            onClick={onGoToInvoices}
                            style={{
                                minHeight: '44px',
                                padding: '0.65rem 0.9rem',
                                borderRadius: '12px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#F8FAFC',
                                color: '#0F172A',
                                fontWeight: 800,
                                fontSize: '0.84rem',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '7px',
                            }}
                        >
                            <FileText size={16} />
                            <span>Ir a Mis Facturas</span>
                        </button>

                        <button
                            type="button"
                            onClick={onNewOrder}
                            style={{
                                minHeight: '44px',
                                padding: '0.65rem 0.9rem',
                                borderRadius: '12px',
                                border: '1px solid #E2E8F0',
                                backgroundColor: '#FFFFFF',
                                color: '#475569',
                                fontWeight: 700,
                                fontSize: '0.84rem',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '7px',
                            }}
                        >
                            <PlusCircle size={16} />
                            <span>Hacer otro pedido</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
