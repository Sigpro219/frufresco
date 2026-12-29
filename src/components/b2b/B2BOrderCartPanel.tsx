'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import {
    Package,
    Trash2,
    ShoppingCart,
    Smile,
    CalendarDays,
    ChevronDown,
    Check,
    HelpCircle,
    Layers,
    AlertTriangle,
    CheckCircle2,
    Zap,
    History,
    ArrowDownAZ,
    Sparkles,
    BookmarkCheck,
    Edit3,
    RotateCcw,
} from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { B2BOrderItem, formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';
import { buildB2BLineKey } from '@/lib/b2b/b2bSelfServiceEditGuard';
import type { B2BEditingOrderState } from '@/hooks/useB2BCartAndSearch';
import {
    buildHistoricalOrderSummaries,
    filterHistoricalOrdersByWeekday,
    getAvailableWeekdays,
    type WeekdayFilterKey,
} from '@/lib/b2b/b2bHistoricalOrders';

interface B2BOrderCartPanelProps {
    t: any;
    locale: string;
    orderItems: B2BOrderItem[];
    displayedCartItems: B2BOrderItem[];
    cartSortOrder: 'newest' | 'oldest' | 'alpha';
    setCartSortOrder: (val: 'newest' | 'oldest' | 'alpha') => void;
    historicalOrders: any[];
    selectedHistoricalOrderId: string;
    setSelectedHistoricalOrderId: (id: string) => void;
    applyHistoricalOrderToCart: (ord: any) => void;
    agreementPricesMap: Record<string, number>;
    itemInputs: Record<string, string>;
    setItemInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    updateQuantity: (id: string, newQty: number) => void;
    removeItem: (id: string) => void;
    confirmClearCart: boolean;
    handleClearOrder: () => void;
    cartNotice: string | null;
    canOrder: boolean;
    isUnpricedNoAgreement: boolean;
    submitting: boolean;
    storeStatus: 'open' | 'vacation_preorder' | 'closed';
    b2bCartSavedNotice: boolean;
    handleSubmit: () => void;
    setIsHelpModalOpen: (val: boolean) => void;
    setSelectedCategory: (cat: string | null) => void;
    activeProfile: any;
    profile: any;
    editingOrder?: B2BEditingOrderState | null;
    hasUnsavedEditChanges?: boolean;
    onDiscardEditing?: () => void;
    onRestoreOriginalEditingItems?: () => void;
    onCancelEditingOrder?: () => void;
}

export default function B2BOrderCartPanel({
    t,
    locale,
    orderItems,
    displayedCartItems,
    cartSortOrder,
    setCartSortOrder,
    historicalOrders,
    selectedHistoricalOrderId,
    setSelectedHistoricalOrderId,
    applyHistoricalOrderToCart,
    agreementPricesMap,
    itemInputs,
    setItemInputs,
    updateQuantity,
    removeItem,
    confirmClearCart,
    handleClearOrder,
    cartNotice,
    canOrder,
    isUnpricedNoAgreement,
    submitting,
    storeStatus,
    b2bCartSavedNotice,
    handleSubmit,
    setIsHelpModalOpen,
    setSelectedCategory,
    activeProfile,
    profile,
    editingOrder = null,
    hasUnsavedEditChanges = false,
    onDiscardEditing,
    onRestoreOriginalEditingItems,
    onCancelEditingOrder,
}: B2BOrderCartPanelProps) {
    const isEn = locale === 'en';
    const [isRepeatDropdownOpen, setIsRepeatDropdownOpen] = useState(false);
    const [weekdayFilter, setWeekdayFilter] = useState<WeekdayFilterKey>('ALL');
    const repeatDropdownRef = useRef<HTMLDivElement>(null);

    const orderSummaries = useMemo(
        () => buildHistoricalOrderSummaries(historicalOrders, locale),
        [historicalOrders, locale]
    );
    const availableWeekdays = useMemo(
        () => getAvailableWeekdays(orderSummaries, locale),
        [orderSummaries, locale]
    );
    const filteredSummaries = useMemo(
        () => filterHistoricalOrdersByWeekday(orderSummaries, weekdayFilter),
        [orderSummaries, weekdayFilter]
    );
    const selectedOrderSummary = useMemo(
        () => (selectedHistoricalOrderId ? orderSummaries.find((s) => s.id === selectedHistoricalOrderId) || null : null),
        [orderSummaries, selectedHistoricalOrderId]
    );

    useEffect(() => {
        if (orderSummaries.length === 0) {
            setIsRepeatDropdownOpen(false);
        }
    }, [orderSummaries.length]);

    useEffect(() => {
        if (weekdayFilter !== 'ALL' && !availableWeekdays.some((w) => w.key === weekdayFilter)) {
            setWeekdayFilter('ALL');
        }
    }, [availableWeekdays, weekdayFilter]);

    useEffect(() => {
        if (!isRepeatDropdownOpen) return;

        const handleMouseDown = (event: MouseEvent) => {
            if (repeatDropdownRef.current && !repeatDropdownRef.current.contains(event.target as Node)) {
                setIsRepeatDropdownOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsRepeatDropdownOpen(false);
            }
        };

        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isRepeatDropdownOpen]);

    const isEditingMode = Boolean(editingOrder);
    const originalQtyByLineKey = useMemo(() => {
        const map = new Map<string, { quantity: number; unit: string }>();
        if (!editingOrder) return map;
        for (const orig of editingOrder.originalItems) {
            const lk = buildB2BLineKey(orig.product_id, orig.variant_label);
            const prev = map.get(lk);
            map.set(lk, {
                quantity: (prev?.quantity || 0) + Number(orig.quantity || 0),
                unit: orig.unit || 'Kg',
            });
        }
        return map;
    }, [editingOrder]);

    const activeItemsCount = orderItems.filter((i) => i.quantity > 0).length;
    const totalSubtotal = orderItems.reduce(
        (acc, i) => acc + Number(i.quantity || 0) * Number(i.unit_price ?? agreementPricesMap[i.product_id] ?? 0),
        0
    );
    const isSubmitDisabled =
        !canOrder ||
        isUnpricedNoAgreement ||
        submitting ||
        activeItemsCount === 0 ||
        (isEditingMode && (!hasUnsavedEditChanges || storeStatus === 'closed'));
    const showUtilityBar = (!isEditingMode && orderSummaries.length > 0) || orderItems.length > 1;
    const selectedDateLabel = selectedOrderSummary
        ? [selectedOrderSummary.weekdayShort, selectedOrderSummary.dateShort].filter(Boolean).join(' ')
        : '';
    const repeatTriggerLabel =
        selectedOrderSummary && activeItemsCount > 0
            ? isEn
                ? `Repeat: ${selectedDateLabel ? `${selectedDateLabel} · ` : ''}${selectedOrderSummary.orderNumberLabel} (${selectedOrderSummary.itemCount})`
                : `Repetir: ${selectedDateLabel ? `${selectedDateLabel} · ` : ''}${selectedOrderSummary.orderNumberLabel} (${selectedOrderSummary.itemCount})`
            : isEn
              ? `Repeat previous order (${orderSummaries.length})`
              : `Repetir pedido anterior (${orderSummaries.length})`;

    return (
        <div id="b2b-cart-sidebar" className="b2b-cart-sidebar">
            <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.lg, boxShadow: THEME.shadow.md, border: isEditingMode ? '2px solid #F59E0B' : `1px solid ${THEME.colors.border}`, overflow: 'visible' }}>
                <div className="b2b-sticky-cart-header" style={{ position: 'relative', zIndex: 30, backgroundColor: isEditingMode ? '#FFFBEB' : '#F8FAFC', padding: '0.55rem 1rem', borderBottom: `1px solid ${isEditingMode ? '#FDE68A' : THEME.colors.border}`, borderRadius: `${THEME.radius.lg} ${THEME.radius.lg} 0 0`, flexShrink: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                        <h3 style={{ fontFamily: THEME.typography.fontFamilyMain, fontSize: '0.98rem', fontWeight: '800', margin: 0, display: 'flex', alignItems: 'center', gap: '6px', color: THEME.colors.textMain }}>
                            {isEditingMode ? (
                                <Edit3 size={17} strokeWidth={2.2} style={{ color: '#D97706' }} />
                            ) : (
                                <ShoppingCart size={17} strokeWidth={2} style={{ color: THEME.colors.primary }} />
                            )}
                            <span>{isEditingMode ? `Editando #${editingOrder?.friendlyId}` : t.b2b.dashboard.cardTitle}</span>
                            {activeItemsCount > 0 && (
                                <span
                                    style={{
                                        fontSize: '0.7rem',
                                        fontWeight: '800',
                                        color: 'var(--primary)',
                                        backgroundColor: '#ECFDF5',
                                        border: '1px solid #A7F3D0',
                                        padding: '1px 7px',
                                        borderRadius: '999px',
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    {activeItemsCount}
                                </span>
                            )}
                        </h3>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <button
                                type="button"
                                onClick={() => setIsHelpModalOpen(true)}
                                title={isEn ? 'How does recurring order self-service work?' : '¿Cómo funciona la autogestión de pedidos recurrentes?'}
                                style={{ padding: '0.3rem 0.45rem', borderRadius: THEME.radius.md, border: '1px solid transparent', background: 'transparent', color: '#64748B', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.71rem', fontWeight: '700', transition: 'all 0.2s' }}
                            >
                                <HelpCircle size={15} strokeWidth={2} />
                                <span>{isEn ? 'Help' : '¿Cómo funciona?'}</span>
                            </button>

                            {orderItems.length > 0 && (
                                <button
                                    type="button"
                                    onClick={handleClearOrder}
                                    title={confirmClearCart ? 'Haz clic de nuevo para confirmar' : 'Borrar todo el pedido y empezar de cero'}
                                    style={{ padding: confirmClearCart ? '0.35rem 0.65rem' : '0.35rem 0.45rem', borderRadius: THEME.radius.md, border: confirmClearCart ? '1.5px solid #DC2626' : '1px solid #FCA5A5', background: confirmClearCart ? '#DC2626' : '#FEF2F2', color: confirmClearCart ? '#FFFFFF' : '#DC2626', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: '800', transition: 'all 0.2s' }}
                                >
                                    {confirmClearCart ? (
                                        <>
                                            <AlertTriangle size={13} strokeWidth={2.5} />
                                            <span>¿Vaciar?</span>
                                        </>
                                    ) : (
                                        <Trash2 size={15} strokeWidth={2} />
                                    )}
                                </button>
                            )}
                        </div>
                    </div>

                    {showUtilityBar && (
                        <div style={{ marginTop: '0.45rem', paddingTop: '0.45rem', borderTop: '1px solid #E2E8F0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                            {!isEditingMode && orderSummaries.length > 0 && (
                                <div ref={repeatDropdownRef} style={{ flex: '1 1 160px', minWidth: 0 }}>
                                    <button
                                        type="button"
                                        aria-expanded={isRepeatDropdownOpen}
                                        aria-haspopup="dialog"
                                        onClick={() => setIsRepeatDropdownOpen((prev) => !prev)}
                                        style={{
                                            width: '100%',
                                            maxWidth: '100%',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '0.35rem',
                                            padding: '0.32rem 0.55rem',
                                            borderRadius: THEME.radius.md,
                                            border: isRepeatDropdownOpen ? '1.5px solid var(--primary)' : '1px solid #CBD5E1',
                                            backgroundColor: isRepeatDropdownOpen ? '#ECFDF5' : '#FFFFFF',
                                            color: isRepeatDropdownOpen ? 'var(--primary)' : '#1E293B',
                                            fontSize: '0.72rem',
                                            fontWeight: '700',
                                            cursor: 'pointer',
                                            transition: 'all 0.15s ease',
                                        }}
                                    >
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0, flex: 1 }}>
                                            <CalendarDays size={13} strokeWidth={2.2} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {repeatTriggerLabel}
                                            </span>
                                        </span>
                                        <ChevronDown
                                            size={13}
                                            strokeWidth={2.2}
                                            style={{
                                                flexShrink: 0,
                                                color: '#64748B',
                                                transform: isRepeatDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                                transition: 'transform 0.15s ease',
                                            }}
                                        />
                                    </button>

                                    {isRepeatDropdownOpen && (
                                        <div
                                            role="dialog"
                                            aria-label={isEn ? 'Repeat previous order' : 'Repetir pedido anterior'}
                                            style={{
                                                position: 'absolute',
                                                top: 'calc(100% + 6px)',
                                                left: 0,
                                                right: 0,
                                                zIndex: 40,
                                                backgroundColor: '#FFFFFF',
                                                borderRadius: THEME.radius.lg,
                                                border: '1px solid #CBD5E1',
                                                boxShadow: '0 14px 32px rgba(15, 23, 42, 0.16)',
                                                overflow: 'hidden',
                                            }}
                                        >
                                            {availableWeekdays.length >= 2 && (
                                                <div
                                                    style={{
                                                        padding: '0.5rem 0.65rem',
                                                        backgroundColor: '#F8FAFC',
                                                        borderBottom: '1px solid #E2E8F0',
                                                        display: 'flex',
                                                        flexWrap: 'wrap',
                                                        gap: '0.3rem',
                                                        alignItems: 'center',
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        onClick={() => setWeekdayFilter('ALL')}
                                                        style={{
                                                            padding: '0.2rem 0.5rem',
                                                            borderRadius: '999px',
                                                            border: weekdayFilter === 'ALL' ? '1.5px solid var(--primary)' : '1px solid #CBD5E1',
                                                            backgroundColor: weekdayFilter === 'ALL' ? 'var(--primary)' : '#FFFFFF',
                                                            color: weekdayFilter === 'ALL' ? '#FFFFFF' : '#475569',
                                                            fontSize: '0.68rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                        }}
                                                    >
                                                        {isEn ? `All (${orderSummaries.length})` : `Todos (${orderSummaries.length})`}
                                                    </button>
                                                    {availableWeekdays.map((day) => {
                                                        const active = weekdayFilter === day.key;
                                                        return (
                                                            <button
                                                                key={day.key}
                                                                type="button"
                                                                onClick={() => setWeekdayFilter(day.key)}
                                                                style={{
                                                                    padding: '0.2rem 0.5rem',
                                                                    borderRadius: '999px',
                                                                    border: active ? '1.5px solid var(--primary)' : '1px solid #CBD5E1',
                                                                    backgroundColor: active ? 'var(--primary)' : '#FFFFFF',
                                                                    color: active ? '#FFFFFF' : '#475569',
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: '800',
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                {day.label} ({day.count})
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}

                                            <div className="custom-scrollbar" style={{ maxHeight: 'min(340px, 50dvh)', overflowY: 'auto' }}>
                                                {filteredSummaries.map((summary) => {
                                                    const isActive =
                                                        Boolean(selectedHistoricalOrderId) &&
                                                        summary.id === selectedHistoricalOrderId &&
                                                        activeItemsCount > 0;
                                                    return (
                                                        <button
                                                            key={summary.id}
                                                            type="button"
                                                            className={isActive ? 'b2b-repeat-row b2b-repeat-row--active' : 'b2b-repeat-row'}
                                                            onClick={() => {
                                                                setSelectedHistoricalOrderId(summary.id);
                                                                applyHistoricalOrderToCart(summary.order);
                                                                setIsRepeatDropdownOpen(false);
                                                            }}
                                                            style={{
                                                                width: '100%',
                                                                textAlign: 'left',
                                                                padding: '0.55rem 0.75rem',
                                                                borderTop: 'none',
                                                                borderRight: 'none',
                                                                borderBottom: '1px solid #F1F5F9',
                                                                backgroundColor: isActive ? '#ECFDF5' : '#FFFFFF',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.2rem',
                                                                transition: 'background-color 0.12s ease',
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem', minWidth: 0 }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', minWidth: 0 }}>
                                                                    {isActive && <Check size={13} strokeWidth={2.8} style={{ color: 'var(--primary)', flexShrink: 0 }} />}
                                                                    {summary.weekdayShort && (
                                                                        <span
                                                                            style={{
                                                                                fontSize: '0.64rem',
                                                                                fontWeight: '900',
                                                                                padding: '1px 6px',
                                                                                borderRadius: '5px',
                                                                                backgroundColor: isActive ? 'var(--primary)' : '#E2E8F0',
                                                                                color: isActive ? '#FFFFFF' : '#334155',
                                                                                letterSpacing: '0.03em',
                                                                            }}
                                                                        >
                                                                            {summary.weekdayShort.toUpperCase()}
                                                                        </span>
                                                                    )}
                                                                    {summary.dateShort && (
                                                                        <span style={{ fontSize: '0.73rem', fontWeight: '700', color: '#1E293B' }}>
                                                                            {summary.dateShort}
                                                                        </span>
                                                                    )}
                                                                    <span style={{ fontFamily: 'monospace', fontSize: '0.72rem', fontWeight: '800', color: isActive ? 'var(--primary)' : '#475569' }}>
                                                                        {summary.orderNumberLabel}
                                                                    </span>
                                                                </div>

                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                                                                    <span style={{ fontSize: '0.69rem', fontWeight: '700', color: '#64748B' }}>
                                                                        {summary.itemCount}{' '}
                                                                        {isEn
                                                                            ? summary.itemCount === 1
                                                                                ? 'item'
                                                                                : 'items'
                                                                            : summary.itemCount === 1
                                                                              ? 'producto'
                                                                              : 'productos'}
                                                                    </span>
                                                                    <span style={{ minWidth: '90px', display: 'inline-flex', justifyContent: 'flex-end' }}>
                                                                        {summary.isZeroTotal ? (
                                                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#92400E', backgroundColor: '#FEF3C7', padding: '1px 6px', borderRadius: '5px', border: '1px solid #FDE68A' }}>
                                                                                $0
                                                                            </span>
                                                                        ) : (
                                                                            <span style={{ fontSize: '0.74rem', fontWeight: '900', color: 'var(--primary)' }}>
                                                                                ${formatB2BPrice(summary.totalCop)}
                                                                            </span>
                                                                        )}
                                                                    </span>
                                                                </div>
                                                            </div>

                                                            {summary.previewNames.length > 0 && (
                                                                <div style={{ fontSize: '0.68rem', color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>
                                                                    {summary.previewNames.join(', ')}
                                                                    {summary.remainingNamesCount > 0 ? ` +${summary.remainingNamesCount} ${isEn ? 'more' : 'más'}` : ''}
                                                                </div>
                                                            )}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {orderItems.length > 1 && (
                                <div style={{ display: 'flex', gap: '3px', flexShrink: 0, alignItems: 'center', marginLeft: orderSummaries.length === 0 ? 'auto' : undefined }}>
                                    <Layers size={12} style={{ color: 'var(--primary)', marginRight: '2px' }} />
                                    {[
                                        { id: 'newest' as const, label: 'Reciente', title: 'Mostrar al inicio los productos recién agregados al pedido', icon: <Zap size={11} strokeWidth={2.2} /> },
                                        { id: 'oldest' as const, label: 'Original', title: 'Mostrar al inicio los primeros productos agregados', icon: <History size={11} strokeWidth={2.2} /> },
                                        { id: 'alpha' as const, label: 'A-Z', title: 'Ordenar alfabéticamente de la A a la Z', icon: <ArrowDownAZ size={11} strokeWidth={2.2} /> },
                                    ].map((opt) => (
                                        <button
                                            key={opt.id}
                                            type="button"
                                            onClick={() => setCartSortOrder(opt.id)}
                                            title={opt.title}
                                            style={{ padding: '0.22rem 0.48rem', borderRadius: '6px', border: cartSortOrder === opt.id ? '1.5px solid var(--primary)' : '1px solid #CBD5E1', backgroundColor: cartSortOrder === opt.id ? 'var(--primary)' : 'white', color: cartSortOrder === opt.id ? 'white' : '#475569', fontSize: '0.67rem', fontWeight: cartSortOrder === opt.id ? '900' : '700', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px', transition: 'all 0.15s ease' }}
                                        >
                                            {opt.icon} {opt.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {orderItems.length > 0 ? (
                    <div className="b2b-cart-items-wrapper" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                            {displayedCartItems.map((item) => {
                                const uPrice = Number(item.unit_price ?? agreementPricesMap[item.product_id] ?? 0);
                                const itemSubtotal = item.quantity * uPrice;
                                const pastPurchases = historicalOrders
                                    .flatMap((o) => o.order_items || o.items || [])
                                    .filter((i: any) => (i.product_id && i.product_id === item.product_id) || (i.product_name && i.product_name === item.product_name));
                                const isNewItem = !isEditingMode && pastPurchases.length === 0;
                                const totalQtyBought = pastPurchases.reduce((acc: number, curr: any) => acc + Number(curr.quantity || 0), 0);
                                const avgQtyBought = pastPurchases.length > 0 ? totalQtyBought / pastPurchases.length : 0;
                                const isUnusualQty = !isEditingMode && pastPurchases.length > 0 && item.quantity > avgQtyBought * 3.0;
                                const origEntry = isEditingMode
                                    ? originalQtyByLineKey.get(buildB2BLineKey(item.product_id, item.variant_label))
                                    : undefined;
                                const isNewInEdit = isEditingMode && !origEntry;
                                const isModifiedInEdit = isEditingMode && origEntry && Math.abs(origEntry.quantity - item.quantity) > 0.0001;

                                return (
                                    <div key={item.id} className="cart-item-row" style={{ display: 'flex', gap: '0.6rem', padding: '0.5rem 1rem', borderBottom: '1px solid #F1F5F9', alignItems: 'center' }}>
                                        <div style={{ width: '38px', height: '38px', backgroundColor: '#F1F5F9', borderRadius: '8px', overflow: 'hidden', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                            {item.product_image ? (
                                                <img src={item.product_image} alt={item.product_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                            ) : (
                                                <Package size={16} color="#94A3B8" />
                                            )}
                                        </div>

                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <h4
                                                title={locale === 'en' ? item.product_name_en || item.product_name : item.product_name}
                                                style={{ fontFamily: 'var(--font-outfit), sans-serif', fontWeight: '800', fontSize: '0.84rem', margin: 0, color: 'var(--text-main)', letterSpacing: '-0.01em', lineHeight: '1.2', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                            >
                                                {locale === 'en' ? item.product_name_en || item.product_name : item.product_name}
                                            </h4>
                                            {item.variant_label && (
                                                <span style={{ display: 'block', fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600', marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {item.variant_label}
                                                </span>
                                            )}
                                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', marginTop: '2px' }}>
                                                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '600', fontVariantNumeric: 'tabular-nums' }}>
                                                    ${formatB2BPrice(uPrice)} / {item.unit}
                                                </span>
                                                {isNewInEdit && (
                                                    <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', padding: '1px 5px', borderRadius: '4px', border: '1px solid #A7F3D0' }}>
                                                        Nuevo en edición
                                                    </span>
                                                )}
                                                {isModifiedInEdit && origEntry && (
                                                    <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#92400E', backgroundColor: '#FEF3C7', padding: '1px 5px', borderRadius: '4px', border: '1px solid #FDE68A' }}>
                                                        Antes: {origEntry.quantity} {origEntry.unit}
                                                    </span>
                                                )}
                                                {isNewItem && (
                                                    <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#6D28D9', backgroundColor: '#F3E8FF', padding: '1px 5px', borderRadius: '4px', border: '1px solid #DDD6FE', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                        <Sparkles size={10} strokeWidth={2} /> Nuevo
                                                    </span>
                                                )}
                                                {isUnusualQty && (
                                                    <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#92400E', backgroundColor: '#FEF3C7', padding: '1px 5px', borderRadius: '4px', border: '1px solid #FDE68A', display: 'inline-flex', alignItems: 'center', gap: '2px' }} title={`Promedio histórico: ~${avgQtyBought.toFixed(1)} ${item.unit}`}>
                                                        <AlertTriangle size={10} strokeWidth={2} /> Inusual (~{Math.round(avgQtyBought)} {item.unit})
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.2rem', backgroundColor: '#F8FAFC', padding: '1px 3px', borderRadius: '7px', border: '1px solid #CBD5E1', flexShrink: 0 }}>
                                                <button
                                                    onClick={() => updateQuantity(item.id, Math.max(0, Math.round((item.quantity - 1) * 10) / 10))}
                                                    style={{ width: '22px', height: '22px', borderRadius: '5px', border: 'none', backgroundColor: 'white', cursor: 'pointer', fontSize: '0.82rem', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s', fontWeight: '900', color: 'var(--text-main)', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}
                                                >
                                                    −
                                                </button>

                                                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', padding: '0 2px' }}>
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        value={itemInputs[item.id] !== undefined ? itemInputs[item.id] : String(item.quantity).replace('.', ',')}
                                                        onChange={(e) => {
                                                            const val = e.target.value.replace(/[^0-9.,]/g, '').replace('.', ',');
                                                            setItemInputs((prev) => ({ ...prev, [item.id]: val }));
                                                            const num = parseFloat(val.replace(',', '.'));
                                                            if (!isNaN(num) && num >= 0) {
                                                                updateQuantity(item.id, num);
                                                            }
                                                        }}
                                                        onBlur={() => {
                                                            const currentStr = itemInputs[item.id] !== undefined ? itemInputs[item.id] : String(item.quantity).replace('.', ',');
                                                            const num = parseFloat(currentStr.replace(',', '.')) || 0;
                                                            updateQuantity(item.id, num);
                                                            setItemInputs((prev) => {
                                                                const copy = { ...prev };
                                                                delete copy[item.id];
                                                                return copy;
                                                            });
                                                        }}
                                                        style={{ width: '38px', border: 'none', textAlign: 'center', fontWeight: '900', fontSize: '0.8rem', color: 'var(--primary)', fontFamily: 'var(--font-outfit), sans-serif', outline: 'none', backgroundColor: 'transparent' }}
                                                    />
                                                    <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', paddingRight: '2px' }}>{item.unit}</span>
                                                </div>

                                                <button
                                                    onClick={() => updateQuantity(item.id, Math.round((item.quantity + 1) * 10) / 10)}
                                                    style={{ width: '22px', height: '22px', borderRadius: '5px', border: 'none', backgroundColor: 'var(--primary)', color: 'white', cursor: 'pointer', fontSize: '0.82rem', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s', boxShadow: '0 1px 2px rgba(0,0,0,0.1)', fontWeight: '900' }}
                                                >
                                                    +
                                                </button>
                                            </div>

                                            <span style={{ minWidth: '68px', textAlign: 'right', fontSize: '0.82rem', fontWeight: '900', color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                                                ${formatB2BPrice(itemSubtotal)}
                                            </span>

                                            <button
                                                type="button"
                                                className="b2b-cart-remove-btn"
                                                onClick={() => removeItem(item.id)}
                                                style={{ border: 'none', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                                                title={t.b2b.dashboard.remove}
                                            >
                                                <Trash2 size={15} strokeWidth={2} />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div style={{ flexShrink: 0, padding: '0.6rem 1rem', borderTop: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.85rem', fontWeight: '800', color: 'var(--text-main)' }}>
                                Total Subtotal{' '}
                                <span style={{ fontSize: '0.74rem', fontWeight: '700', color: '#64748B' }}>
                                    ({activeItemsCount}{' '}
                                    {isEn
                                        ? activeItemsCount === 1
                                            ? 'item'
                                            : 'items'
                                        : activeItemsCount === 1
                                          ? 'producto'
                                          : 'productos'}
                                    )
                                </span>:
                            </span>
                            <span style={{ fontSize: '1.08rem', fontWeight: '900', color: 'var(--primary)', fontVariantNumeric: 'tabular-nums' }}>
                                ${formatB2BPrice(totalSubtotal)}
                            </span>
                        </div>

                        <div style={{ flexShrink: 0, padding: '0 1rem 0.65rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: `0 0 ${THEME.radius.lg} ${THEME.radius.lg}` }}>
                            {activeItemsCount === 0 && (
                                <p style={{ color: '#DC2626', fontSize: '0.8rem', fontWeight: '600', marginBottom: '0.75rem', backgroundColor: '#FEF2F2', padding: '0.5rem', borderRadius: '8px', border: '1px solid #FEE2E2', display: 'inline-block' }}>
                                    {t.b2b.dashboard.minQtyWarning}
                                </p>
                            )}
                            {cartNotice && (
                                <div style={{ padding: '0.6rem 0.8rem', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1.5px solid #FCA5A5', color: '#991B1B', fontSize: '0.82rem', fontWeight: '700', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px', textAlign: 'left' }}>
                                    <AlertTriangle size={16} style={{ flexShrink: 0, color: '#DC2626' }} />
                                    <span>{cartNotice}</span>
                                </div>
                            )}
                            {isEditingMode && storeStatus === 'closed' && (
                                <div style={{ padding: '0.55rem 0.75rem', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', fontSize: '0.78rem', fontWeight: '700', marginBottom: '0.65rem', textAlign: 'left' }}>
                                    La planta está en receso operativo y no permite guardar modificaciones en este momento.
                                </div>
                            )}
                            <button
                                onClick={handleSubmit}
                                disabled={isSubmitDisabled}
                                className="btn-premium"
                                style={{ width: '100%', fontSize: '0.9rem', padding: '0.6rem 1rem', backgroundColor: isSubmitDisabled ? '#cbd5e1' : isEditingMode ? '#D97706' : storeStatus === 'closed' ? (b2bCartSavedNotice ? '#047857' : '#0F172A') : 'var(--primary)', color: 'white', cursor: isSubmitDisabled ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', border: !isEditingMode && storeStatus === 'closed' ? '1px solid #F59E0B' : 'none', borderRadius: '10px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: '900', boxShadow: '0 4px 12px rgba(26, 77, 46, 0.16)' }}
                            >
                                {submitting ? (
                                    t.b2b.dashboard.submitting
                                ) : isEditingMode ? (
                                    <>
                                        <Edit3 size={17} strokeWidth={2.5} />
                                        {hasUnsavedEditChanges
                                            ? `Revisar y guardar cambios (#${editingOrder?.friendlyId})`
                                            : `Sin cambios por guardar (#${editingOrder?.friendlyId})`}
                                    </>
                                ) : storeStatus === 'closed' ? (
                                    b2bCartSavedNotice ? (
                                        <>
                                            <CheckCircle2 size={18} strokeWidth={2.5} color="#34D399" /> Pedido Guardado para la Reapertura
                                        </>
                                    ) : (
                                        <>
                                            <BookmarkCheck size={18} strokeWidth={2.5} color="#FDE68A" /> Guardar mi Pedido para la Reapertura
                                        </>
                                    )
                                ) : (
                                    <>
                                        <ShoppingCart size={18} strokeWidth={2.5} /> {t.b2b.dashboard.finishOrder}
                                    </>
                                )}
                            </button>
                            {isEditingMode && onDiscardEditing && (
                                <button
                                    type="button"
                                    onClick={onDiscardEditing}
                                    style={{ marginTop: '0.45rem', width: '100%', padding: '0.45rem', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#475569', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    Descartar edición y volver a mi borrador
                                </button>
                            )}
                        </div>
                    </div>
                ) : isEditingMode ? (
                    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '1.8rem 1.3rem', textAlign: 'center', borderRadius: `0 0 ${THEME.radius.lg} ${THEME.radius.lg}` }}>
                        <div style={{ backgroundColor: '#FEF3C7', width: '56px', height: '56px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem' }}>
                            <AlertTriangle size={26} color="#D97706" />
                        </div>
                        <h4 style={{ margin: '0 0 0.4rem', fontSize: '0.96rem', fontWeight: 800, color: '#0F172A' }}>
                            Tu pedido #{editingOrder?.friendlyId} quedó sin productos
                        </h4>
                        <p style={{ fontSize: '0.82rem', color: '#475569', margin: '0 0 1.1rem', lineHeight: 1.45 }}>
                            Agrega al menos un producto desde el catálogo, restaura los insumos originales o cancela el pedido por completo.
                        </p>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            {onRestoreOriginalEditingItems && (
                                <button
                                    type="button"
                                    onClick={onRestoreOriginalEditingItems}
                                    style={{ padding: '0.55rem 1rem', borderRadius: '10px', border: '1px solid #0D7A57', backgroundColor: '#ECFDF5', color: '#065F46', fontSize: '0.82rem', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                                >
                                    <RotateCcw size={15} /> Restaurar productos originales
                                </button>
                            )}
                            {onCancelEditingOrder && (
                                <button
                                    type="button"
                                    onClick={onCancelEditingOrder}
                                    style={{ padding: '0.55rem 1rem', borderRadius: '10px', border: '1px solid #FCA5A5', backgroundColor: '#FEF2F2', color: '#991B1B', fontSize: '0.82rem', fontWeight: 800, cursor: 'pointer' }}
                                >
                                    Cancelar pedido completo
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '2.25rem 1.5rem', textAlign: 'center', borderRadius: `0 0 ${THEME.radius.lg} ${THEME.radius.lg}` }}>
                        <div style={{ backgroundColor: '#F3F4F6', width: '64px', height: '64px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem' }}>
                            <Package size={32} color="#94A3B8" />
                        </div>
                        <p style={{ fontSize: '0.95rem', color: 'var(--text-muted)', marginBottom: '1.5rem', fontWeight: '500' }}>
                            {t.b2b.dashboard.emptyOrder}
                        </p>
                        <button onClick={() => setSelectedCategory('FR')} className="btn btn-primary" style={{ padding: '0.6rem 1.5rem', fontSize: '0.85rem' }}>
                            {t.b2b.dashboard.exploreCatalog}
                        </button>
                    </div>
                )}
            </div>

            <div style={{ marginTop: '0.45rem', backgroundColor: 'white', borderRadius: 'var(--radius-lg)', padding: '0.35rem 0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', border: '1px solid var(--border)', boxShadow: 'var(--shadow-sm)', flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                    <Smile size={16} color="var(--primary)" strokeWidth={2.5} style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                        <h3 title={t.b2b.dashboard.specialReqDesc} style={{ fontFamily: 'var(--font-outfit), sans-serif', fontSize: '0.8rem', fontWeight: '800', margin: 0, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {t.b2b.dashboard.specialReqTitle}
                        </h3>
                    </div>
                </div>
                <a
                    href={`https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=${encodeURIComponent(`Hola Servicio al Cliente (Investments Cortés SAS), requiero asistencia comercial para la cuenta ${activeProfile?.company_name || activeProfile?.contact_name || profile?.company_name || 'B2B'} en FruFresco.`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-premium"
                    style={{ backgroundColor: '#075e54', color: 'white', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', fontWeight: '800', textDecoration: 'none', padding: '0.42rem 0.9rem', borderRadius: 'var(--radius-full)', fontSize: '0.74rem', fontFamily: 'var(--font-outfit), sans-serif', boxShadow: '0 2px 6px rgba(7, 94, 84, 0.15)', whiteSpace: 'nowrap', flexShrink: 0 }}
                >
                    {t.b2b.dashboard.whatsappBtn}
                </a>
            </div>
        </div>
    );
}
