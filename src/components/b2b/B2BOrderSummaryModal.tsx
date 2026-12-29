'use client';

import React, { useMemo } from 'react';
import { X, ShoppingBag, AlertTriangle, Sparkles, Calendar, Printer, Edit2, Rocket } from 'lucide-react';
import { formatDateToYYYYMMDD, getNextValidDeliveryDate, isValidDeliveryDate, StoreVacationConfig } from '@/lib/colombianHolidays';
import { B2BOrderItem, formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';

interface B2BOrderSummaryModalProps {
    t: any;
    locale: string;
    isOpen: boolean;
    onClose: () => void;
    orderItems: B2BOrderItem[];
    historicalOrders: any[];
    agreementPricesMap: Record<string, number>;
    deliveryDate: string;
    setDeliveryDate: (val: string) => void;
    minDeliveryDate: string;
    allowSundays: boolean;
    allowHolidays: boolean;
    vacationConfig: StoreVacationConfig | null;
    submitError: string | null;
    setSubmitError: (val: string | null) => void;
    submitting: boolean;
    handleFinalSubmit: () => void;
}

export default function B2BOrderSummaryModal({
    t,
    locale,
    isOpen,
    onClose,
    orderItems,
    historicalOrders,
    agreementPricesMap,
    deliveryDate,
    setDeliveryDate,
    minDeliveryDate,
    allowSundays,
    allowHolidays,
    vacationConfig,
    submitError,
    setSubmitError,
    submitting,
    handleFinalSubmit,
}: B2BOrderSummaryModalProps) {
    const historicalStatsMap = useMemo(() => {
        const byProductId = new Map<string, { totalQty: number; count: number }>();
        const byProductName = new Map<string, { totalQty: number; count: number }>();

        for (const ord of historicalOrders || []) {
            const ordItems = ord?.order_items || ord?.items || [];
            for (const histItem of ordItems) {
                const qty = Number(histItem?.quantity || 0);
                if (histItem?.product_id) {
                    const prev = byProductId.get(histItem.product_id) || { totalQty: 0, count: 0 };
                    byProductId.set(histItem.product_id, {
                        totalQty: prev.totalQty + qty,
                        count: prev.count + 1,
                    });
                }
                if (histItem?.product_name) {
                    const prevName = byProductName.get(histItem.product_name) || { totalQty: 0, count: 0 };
                    byProductName.set(histItem.product_name, {
                        totalQty: prevName.totalQty + qty,
                        count: prevName.count + 1,
                    });
                }
            }
        }
        return { byProductId, byProductName };
    }, [historicalOrders]);

    if (!isOpen) return null;

    const getItemHistoryStats = (item: B2BOrderItem) => {
        const byId = item.product_id ? historicalStatsMap.byProductId.get(item.product_id) : undefined;
        if (byId && byId.count > 0) {
            return { count: byId.count, avgQty: byId.totalQty / byId.count };
        }
        const byName = item.product_name ? historicalStatsMap.byProductName.get(item.product_name) : undefined;
        if (byName && byName.count > 0) {
            return { count: byName.count, avgQty: byName.totalQty / byName.count };
        }
        return { count: 0, avgQty: 0 };
    };

    const activeSubmitItems = orderItems.filter((i) => i.quantity > 0);
    const unusualItems = activeSubmitItems.filter((item) => {
        const stats = getItemHistoryStats(item);
        return stats.count > 0 && item.quantity > stats.avgQty * 3.0;
    });

    const totalEstimated = orderItems.reduce(
        (acc, i) => acc + i.quantity * Number(i.unit_price ?? agreementPricesMap[i.product_id] ?? 0),
        0
    );

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.65)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 2000,
                backdropFilter: 'blur(8px)',
                padding: '1rem',
                cursor: 'pointer',
            }}
        >
            <div
                id="printable-summary-modal"
                onClick={(e) => e.stopPropagation()}
                style={{
                    backgroundColor: 'white',
                    padding: '1.75rem 2rem',
                    borderRadius: '24px',
                    width: '100%',
                    maxWidth: '720px',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
                    maxHeight: '92vh',
                    display: 'flex',
                    flexDirection: 'column',
                    border: '1px solid #CBD5E1',
                    position: 'relative',
                    cursor: 'default',
                }}
            >
                <button
                    onClick={onClose}
                    title="Cerrar ventana"
                    style={{
                        position: 'absolute',
                        top: '1.25rem',
                        right: '1.25rem',
                        background: '#F1F5F9',
                        border: '1px solid #CBD5E1',
                        color: '#64748B',
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        transition: 'all 0.2s',
                        zIndex: 10,
                    }}
                >
                    <X size={18} />
                </button>

                <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
                    <div
                        style={{
                            background: 'linear-gradient(135deg, var(--primary) 0%, #047857 100%)',
                            color: 'white',
                            width: '56px',
                            height: '56px',
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 0.75rem',
                            boxShadow: '0 8px 16px rgba(16, 185, 129, 0.25)',
                        }}
                    >
                        <ShoppingBag size={28} strokeWidth={2} />
                    </div>
                    <h2 style={{ fontFamily: 'var(--font-outfit), sans-serif', fontSize: '1.45rem', fontWeight: '900', color: '#0F172A', margin: 0, letterSpacing: '-0.03em' }}>
                        {t.b2b.dashboard.confirmTitle}
                    </h2>
                    <p style={{ color: '#64748B', fontSize: '0.88rem', marginTop: '0.25rem', fontWeight: '500' }}>
                        {t.b2b.dashboard.confirmDesc}
                    </p>
                </div>

                {unusualItems.length > 0 && (
                    <div
                        style={{
                            backgroundColor: '#FEF3C7',
                            border: '1.5px solid #FCD34D',
                            borderRadius: '16px',
                            padding: '0.85rem 1.15rem',
                            marginBottom: '1rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            color: '#92400E',
                        }}
                    >
                        <div style={{ backgroundColor: '#F59E0B', color: 'white', width: '36px', height: '36px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <AlertTriangle size={20} strokeWidth={2.5} />
                        </div>
                        <div style={{ fontSize: '0.82rem', lineHeight: '1.4' }}>
                            <strong style={{ fontSize: '0.88rem', fontWeight: '900', color: '#78350F', display: 'block', marginBottom: '2px' }}>
                                Verificación Requerida: Cantidad Inusual Detectada ({unusualItems.length} {unusualItems.length === 1 ? 'insumo' : 'insumos'})
                            </strong>
                            {unusualItems
                                .map((i) => {
                                    const stats = getItemHistoryStats(i);
                                    return `${i.product_name} (${i.quantity} ${i.unit} vs habitual ~${Math.round(stats.avgQty)} ${i.unit})`;
                                })
                                .join(', ')}
                            . ¿Deseas confirmar la solicitud?
                        </div>
                    </div>
                )}

                <div style={{ flex: 1, overflowY: 'auto', overflowX: 'auto', marginBottom: '1rem', border: '1px solid #E2E8F0', borderRadius: '16px', backgroundColor: '#F8FAFC' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                        <thead style={{ backgroundColor: 'white', position: 'sticky', top: 0, zIndex: 5 }}>
                            <tr style={{ borderBottom: '1.5px solid #E2E8F0' }}>
                                <th style={{ textAlign: 'left', padding: '0.75rem 1rem', color: '#475569', fontSize: '0.72rem', fontWeight: '900', textTransform: 'uppercase', width: '45%' }}>{t.b2b.dashboard.product}</th>
                                <th style={{ textAlign: 'right', padding: '0.75rem 0.75rem', color: '#475569', fontSize: '0.72rem', fontWeight: '900', textTransform: 'uppercase', width: '20%' }}>PRECIO VIGENTE</th>
                                <th style={{ textAlign: 'center', padding: '0.75rem 0.75rem', color: '#475569', fontSize: '0.72rem', fontWeight: '900', textTransform: 'uppercase', width: '15%' }}>{t.b2b.dashboard.quantity}</th>
                                <th style={{ textAlign: 'right', padding: '0.75rem 1rem', color: '#475569', fontSize: '0.72rem', fontWeight: '900', textTransform: 'uppercase', width: '20%' }}>SUBTOTAL</th>
                            </tr>
                        </thead>
                        <tbody>
                            {activeSubmitItems.map((item) => {
                                const price = Number(item.unit_price ?? agreementPricesMap[item.product_id] ?? 0);
                                const lineSubtotal = item.quantity * price;

                                const stats = getItemHistoryStats(item);
                                const isNewItem = stats.count === 0;
                                const avgQtyBought = stats.avgQty;
                                const isUnusualQty = stats.count > 0 && item.quantity > avgQtyBought * 3.0;

                                return (
                                    <tr key={item.id} style={{ borderBottom: '1px solid #E2E8F0', backgroundColor: isUnusualQty ? '#FFFBEB' : 'white' }}>
                                        <td style={{ padding: '0.75rem 1rem' }}>
                                            <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.88rem' }}>
                                                {locale === 'en' ? item.product_name_en || item.product_name : item.product_name}
                                            </div>
                                            {item.variant_label && <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '600' }}>({item.variant_label})</span>}

                                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
                                                {isNewItem && (
                                                    <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#6D28D9', backgroundColor: '#F3E8FF', padding: '2px 6px', borderRadius: '4px', border: '1px solid #DDD6FE', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <Sparkles size={11} strokeWidth={2} /> Insumo Nuevo
                                                    </span>
                                                )}
                                                {isUnusualQty && (
                                                    <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#92400E', backgroundColor: '#FEF3C7', padding: '2px 6px', borderRadius: '4px', border: '1px solid #FDE68A', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <AlertTriangle size={11} strokeWidth={2} /> Cantidad Inusual (Sueles pedir ~{Math.round(avgQtyBought)} {item.unit})
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td style={{ padding: '0.75rem 0.75rem', textAlign: 'right', fontWeight: '700', color: '#475569' }}>
                                            ${formatB2BPrice(price)} <span style={{ fontSize: '0.65rem', color: '#94A3B8' }}>/ {item.unit}</span>
                                        </td>
                                        <td style={{ padding: '0.75rem 0.75rem', textAlign: 'center', fontWeight: '900', color: isUnusualQty ? '#B45309' : '#059669', backgroundColor: isUnusualQty ? '#FEF3C7' : '#ECFDF5', borderRadius: '6px' }}>
                                            {item.quantity} {item.unit}
                                        </td>
                                        <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '900', color: '#0F172A' }}>
                                            ${formatB2BPrice(lineSubtotal)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                <div style={{ backgroundColor: '#F1F5F9', padding: '0.85rem 1.25rem', borderRadius: '16px', marginBottom: '1.25rem', border: '1px solid #CBD5E1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: '800', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <Calendar size={16} style={{ color: '#2563EB' }} /> {t.b2b.dashboard.deliveryDate}:
                        </span>
                        <input
                            type="date"
                            value={deliveryDate}
                            onChange={(e) => {
                                const picked = e.target.value;
                                if (!picked) return;
                                if (picked < minDeliveryDate || !isValidDeliveryDate(picked, allowSundays, allowHolidays, vacationConfig).valid) {
                                    const nextValid = formatDateToYYYYMMDD(
                                        getNextValidDeliveryDate(picked < minDeliveryDate ? minDeliveryDate : picked, allowSundays, allowHolidays, vacationConfig)
                                    );
                                    setDeliveryDate(nextValid);
                                    setSubmitError(`El día seleccionado no cuenta con despacho (domingo, festivo o receso operativo). Se ajustó automáticamente al ${nextValid}.`);
                                } else {
                                    setSubmitError(null);
                                    setDeliveryDate(picked);
                                }
                            }}
                            min={minDeliveryDate}
                            style={{ fontWeight: '800', color: '#1E40AF', border: '1px solid #93C5FD', borderRadius: '8px', padding: '0.35rem 0.6rem', backgroundColor: 'white', fontSize: '0.82rem', outline: 'none', cursor: 'pointer' }}
                        />
                    </div>

                    <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '700', textTransform: 'uppercase', display: 'block' }}>Total Estimado:</span>
                        <span style={{ fontSize: '1.3rem', fontWeight: '900', color: '#10B981', letterSpacing: '-0.03em' }}>
                            ${formatB2BPrice(totalEstimated)}
                        </span>
                    </div>
                </div>

                {submitError && (
                    <div className="no-print" style={{ padding: '0.65rem 0.85rem', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1.5px solid #FCA5A5', color: '#991B1B', fontSize: '0.82rem', fontWeight: '700', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, color: '#DC2626' }} />
                        <span>{submitError}</span>
                    </div>
                )}

                <div className="no-print" style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
                    <button
                        onClick={() => window.print()}
                        className="btn-glass"
                        style={{ padding: '0.75rem 1rem', color: '#475569', fontWeight: '800', borderRadius: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC' }}
                        title={t.b2b.dashboard.printCopy}
                    >
                        <Printer size={18} />
                    </button>

                    <button
                        onClick={onClose}
                        style={{ flex: 1, backgroundColor: '#F1F5F9', color: '#334155', fontWeight: '800', borderRadius: '12px', padding: '0.75rem 1rem', border: '1px solid #CBD5E1', fontSize: '0.88rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                    >
                        <Edit2 size={15} /> {t.b2b.dashboard.adjustOrder}
                    </button>

                    <button
                        onClick={handleFinalSubmit}
                        disabled={submitting}
                        style={{
                            flex: 1.5,
                            backgroundColor: 'var(--primary)',
                            color: 'white',
                            fontWeight: '900',
                            fontSize: '0.95rem',
                            borderRadius: '12px',
                            padding: '0.75rem 1.25rem',
                            border: 'none',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            cursor: submitting ? 'not-allowed' : 'pointer',
                            boxShadow: '0 8px 16px rgba(16, 185, 129, 0.25)',
                            opacity: submitting ? 0.7 : 1,
                        }}
                    >
                        <Rocket size={18} /> {submitting ? 'Enviando...' : 'Enviar Pedido Ahora'}
                    </button>
                </div>
            </div>
        </div>
    );
}
