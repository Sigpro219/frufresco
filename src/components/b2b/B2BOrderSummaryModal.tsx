'use client';

import React, { useMemo } from 'react';
import { X, ShoppingBag, AlertTriangle, Sparkles, Calendar, Printer, Edit2, Rocket, MessageCircle } from 'lucide-react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import { formatDateToYYYYMMDD, getNextValidDeliveryDate, isValidDeliveryDate, StoreVacationConfig } from '@/lib/colombianHolidays';
import { B2BOrderItem, formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import { buildB2BLineKey, type B2BOrderEditDiffSummary } from '@/lib/b2b/b2bSelfServiceEditGuard';
import type { B2BEditLockConflict, B2BEditingOrderState } from '@/hooks/useB2BCartAndSearch';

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
    editingOrder?: B2BEditingOrderState | null;
    editDiff?: B2BOrderEditDiffSummary | null;
    editLockConflict?: B2BEditLockConflict | null;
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
    editingOrder = null,
    editDiff = null,
    editLockConflict = null,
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

    const isEditingMode = Boolean(editingOrder);
    const originalLineMap = useMemo(() => {
        const m = new Map<string, number>();
        if (!editingOrder) return m;
        for (const orig of editingOrder.originalItems) {
            const lk = buildB2BLineKey(orig.product_id, orig.variant_label);
            m.set(lk, (m.get(lk) || 0) + Number(orig.quantity || 0));
        }
        return m;
    }, [editingOrder]);

    const conflictWaUrl = useMemo(() => {
        if (!editLockConflict) return '';
        const diffLines: string[] = [];
        if (editDiff) {
            editDiff.added.forEach((a) => diffLines.push(`+ ${a.name}: ${a.quantity} ${a.unit}`));
            editDiff.adjusted.forEach((a) => diffLines.push(`* ${a.name}: ${a.previousQty} -> ${a.nextQty} ${a.unit}`));
            editDiff.removed.forEach((r) => diffLines.push(`- Quitar ${r.name} (${r.previousQty} ${r.unit})`));
        }
        const summaryText = diffLines.length > 0 ? `\nCambios solicitados:\n${diffLines.slice(0, 12).join('\n')}` : '';
        return `https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=${encodeURIComponent(
            `Hola equipo FruFresco, intenté ajustar el pedido #${editLockConflict.friendlyId} (${editLockConflict.deliveryDate}) pero ya entró a preparación.${summaryText}`
        )}`;
    }, [editLockConflict, editDiff]);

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
                            background: isEditingMode
                                ? 'linear-gradient(135deg, #D97706 0%, #B45309 100%)'
                                : 'linear-gradient(135deg, var(--primary) 0%, #047857 100%)',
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
                        {isEditingMode
                            ? `Confirmar cambios · #${editingOrder?.friendlyId}`
                            : t.b2b.dashboard.confirmTitle}
                    </h2>
                    <p style={{ color: '#64748B', fontSize: '0.88rem', marginTop: '0.25rem', fontWeight: '500' }}>
                        {isEditingMode
                            ? 'Revisa qué cambió antes de guardar la nueva versión de tu pedido.'
                            : t.b2b.dashboard.confirmDesc}
                    </p>
                </div>

                {isEditingMode && editDiff && (
                    <div
                        style={{
                            backgroundColor: '#FFFBEB',
                            border: '1px solid #FDE68A',
                            borderRadius: '14px',
                            padding: '0.75rem 1rem',
                            marginBottom: '0.9rem',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                        }}
                    >
                        <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#92400E' }}>
                            Qué cambió en este pedido:
                        </span>
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.74rem', fontWeight: 800 }}>
                            <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: '#DCFCE7', color: '#166534' }}>
                                +{editDiff.added.length} agregados
                            </span>
                            <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
                                {editDiff.adjusted.length} ajustados
                            </span>
                            <span style={{ padding: '2px 8px', borderRadius: '999px', backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                                {editDiff.removed.length} quitados
                            </span>
                        </div>
                    </div>
                )}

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

                <div className="b2b-summary-print-table-wrap" style={{ flex: 1, overflowY: 'auto', overflowX: 'auto', marginBottom: '1rem', border: '1px solid #E2E8F0', borderRadius: '16px', backgroundColor: '#F8FAFC' }}>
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
                                            {(() => {
                                                if (!isEditingMode) return `${item.quantity} ${item.unit}`;
                                                const origQ = originalLineMap.get(buildB2BLineKey(item.product_id, item.variant_label));
                                                if (origQ === undefined) {
                                                    return (
                                                        <span>
                                                            <span style={{ fontSize: '0.68rem', color: '#065F46', display: 'block' }}>Nuevo</span>
                                                            {item.quantity} {item.unit}
                                                        </span>
                                                    );
                                                }
                                                if (Math.abs(origQ - item.quantity) > 0.0001) {
                                                    return (
                                                        <span>
                                                            <span style={{ fontSize: '0.68rem', color: '#64748B', textDecoration: 'line-through', marginRight: '4px' }}>
                                                                {origQ}
                                                            </span>
                                                            → {item.quantity} {item.unit}
                                                        </span>
                                                    );
                                                }
                                                return `${item.quantity} ${item.unit}`;
                                            })()}
                                        </td>
                                        <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '900', color: '#0F172A' }}>
                                            ${formatB2BPrice(lineSubtotal)}
                                        </td>
                                    </tr>
                                );
                            })}
                            {isEditingMode && editDiff && editDiff.removed.map((rem) => (
                                <tr key={`removed-${rem.lineKey}`} style={{ borderBottom: '1px solid #E2E8F0', backgroundColor: '#FEF2F2', opacity: 0.75 }}>
                                    <td style={{ padding: '0.65rem 1rem', textDecoration: 'line-through', color: '#991B1B' }}>
                                        <div style={{ fontWeight: '700', fontSize: '0.84rem' }}>{rem.name}</div>
                                        <span style={{ fontSize: '0.65rem', fontWeight: 800 }}>Quitado en edición</span>
                                    </td>
                                    <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', color: '#991B1B', fontWeight: 600 }}>
                                        ${formatB2BPrice(rem.unit_price)}
                                    </td>
                                    <td style={{ padding: '0.65rem 0.75rem', textAlign: 'center', color: '#991B1B', fontWeight: 800, textDecoration: 'line-through' }}>
                                        {rem.previousQty} {rem.unit}
                                    </td>
                                    <td style={{ padding: '0.65rem 1rem', textAlign: 'right', color: '#991B1B', fontWeight: 800 }}>
                                        $0
                                    </td>
                                </tr>
                            ))}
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
                        {isEditingMode && editingOrder ? (
                            <>
                                <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '700', display: 'block' }}>
                                    Anterior: ${formatB2BPrice(editingOrder.originalTotal)}
                                </span>
                                <span style={{ fontSize: '1.25rem', fontWeight: '900', color: '#0F172A', letterSpacing: '-0.03em' }}>
                                    ${formatB2BPrice(totalEstimated)}
                                </span>
                                {(() => {
                                    const delta = Math.round(totalEstimated - editingOrder.originalTotal);
                                    if (delta === 0) return null;
                                    return (
                                        <span style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: delta > 0 ? '#B45309' : '#059669' }}>
                                            {delta > 0 ? `+$${formatB2BPrice(delta)}` : `-$${formatB2BPrice(Math.abs(delta))}`}
                                        </span>
                                    );
                                })()}
                            </>
                        ) : (
                            <>
                                <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '700', textTransform: 'uppercase', display: 'block' }}>Total Estimado:</span>
                                <span style={{ fontSize: '1.3rem', fontWeight: '900', color: '#10B981', letterSpacing: '-0.03em' }}>
                                    ${formatB2BPrice(totalEstimated)}
                                </span>
                            </>
                        )}
                    </div>
                </div>

                {editLockConflict && (
                    <div className="no-print" style={{ padding: '0.8rem 1rem', borderRadius: '12px', backgroundColor: '#FFFBEB', border: '1.5px solid #FCD34D', color: '#78350F', fontSize: '0.82rem', marginBottom: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div style={{ fontWeight: 800 }}>{editLockConflict.message}</div>
                        <a
                            href={conflictWaUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.45rem 0.85rem', borderRadius: '10px', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.78rem', textDecoration: 'none' }}
                        >
                            <MessageCircle size={15} /> Enviar cambios por WhatsApp a Soporte B2B
                        </a>
                    </div>
                )}

                {submitError && !editLockConflict && (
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
                            backgroundColor: isEditingMode ? '#D97706' : 'var(--primary)',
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
                        <Rocket size={18} />{' '}
                        {submitting
                            ? 'Guardando...'
                            : isEditingMode
                              ? 'Guardar cambios del pedido'
                              : 'Enviar Pedido Ahora'}
                    </button>
                </div>
            </div>
        </div>
    );
}
