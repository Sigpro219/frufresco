'use client';

import { useRef, useEffect, useState, useMemo } from 'react';
import {
    formatDateToYYYYMMDD,
    getNextValidDeliveryDate,
    isValidDeliveryDate,
    StoreVacationConfig,
} from '@/lib/colombianHolidays';
import { Locale } from '@/lib/translations';
import { B2BOrderItem } from '@/lib/b2b/b2bDashboardTypes';
import { isDiscreteUnitName } from '@/lib/orders/unitConversionEngine';
import {
    buildB2BLineKey,
    computeB2BOrderEditDiff,
    type B2BOrderEditDiffSummary,
} from '@/lib/b2b/b2bSelfServiceEditGuard';
import type { B2BOrderConfirmationData } from '@/components/b2b/B2BOrderConfirmationModal';
import { B2BTab } from './useB2BDashboardData';
import { useB2BCatalogSearch } from './useB2BCatalogSearch';

export interface B2BEditingOrderState {
    id: string;
    friendlyId: string;
    originalDeliveryDate: string;
    originalItems: B2BOrderItem[];
    originalTotal: number;
    deadlineLabel: string | null;
}

export interface B2BEditLockConflict {
    friendlyId: string;
    message: string;
    deliveryDate: string;
}

interface UseB2BCartAndSearchParams {
    locale: Locale;
    t: any;
    userId?: string;
    activeProfile: any;
    selectedBranchId?: string;
    canOrder: boolean;
    isUnpricedNoAgreement: boolean;
    agreementPricesMap: Record<string, number>;
    initialCartSeed: { order: any | null; pricesMap: Record<string, number>; fallbackProducts: any[] } | null;
    deliveryDate: string;
    setDeliveryDate: (val: string) => void;
    minDeliveryDate: string;
    storeStatus: 'open' | 'vacation_preorder' | 'closed';
    vacationConfig: StoreVacationConfig | null;
    allowSundays: boolean;
    allowHolidays: boolean;
    getAuthHeaders: () => Promise<Record<string, string>>;
    setActiveTab: (tab: B2BTab) => void;
    invalidateInvoicesCache?: () => void;
    refreshHistoricalOrders?: () => Promise<void>;
    scarcityLockedMap?: Record<string, { id: string; sku: string; name: string; disabledAt: string; message: string; disabledBy: string }>;
}

export function useB2BCartAndSearch({
    locale,
    t,
    userId,
    activeProfile,
    selectedBranchId,
    canOrder,
    isUnpricedNoAgreement,
    agreementPricesMap,
    initialCartSeed,
    deliveryDate,
    setDeliveryDate,
    minDeliveryDate,
    storeStatus,
    vacationConfig,
    allowSundays,
    allowHolidays,
    getAuthHeaders,
    setActiveTab,
    invalidateInvoicesCache,
    refreshHistoricalOrders,
    scarcityLockedMap = {},
}: UseB2BCartAndSearchParams) {
    const [focusMode, setFocusMode] = useState<'split' | 'catalog' | 'cart'>('split');
    const [agreementFilter, setAgreementFilter] = useState<'agreement' | 'non_agreement' | 'all'>('agreement');
    const [cartSortOrder, setCartSortOrder] = useState<'newest' | 'oldest' | 'alpha'>('newest');
    const [orderItems, setOrderItems] = useState<B2BOrderItem[]>([]);
    const [submitting, setSubmitting] = useState(false);

    const [selectedProductForModal, setSelectedProductForModal] = useState<any | null>(null);
    const [modalQuantity, setModalQuantity] = useState<number | string>(1);
    const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
    const [itemInputs, setItemInputs] = useState<Record<string, string>>({});
    const [quickAddQuantities, setQuickAddQuantities] = useState<Record<string, any>>({});

    const [isSummaryModalOpen, setIsSummaryModalOpen] = useState(false);
    const [orderConfirmationData, setOrderConfirmationData] = useState<B2BOrderConfirmationData | null>(null);
    const [editingOrder, setEditingOrder] = useState<B2BEditingOrderState | null>(null);
    const [stashedDraftCart, setStashedDraftCart] = useState<B2BOrderItem[] | null>(null);
    const [stashedDraftDeliveryDate, setStashedDraftDeliveryDate] = useState<string | null>(null);
    const [editLockConflict, setEditLockConflict] = useState<B2BEditLockConflict | null>(null);
    const [cartNotice, setCartNotice] = useState<string | null>(null);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [confirmClearCart, setConfirmClearCart] = useState<boolean>(false);
    const [b2bCartSavedNotice, setB2bCartSavedNotice] = useState<boolean>(false);

    const firstOptionSelectRef = useRef<HTMLSelectElement | null>(null);
    const modalInputRef = useRef<HTMLInputElement | null>(null);
    const modalConfirmBtnRef = useRef<HTMLButtonElement | null>(null);
    const modalCancelBtnRef = useRef<HTMLButtonElement | null>(null);

    const catalog = useB2BCatalogSearch({
        activeProfile,
        agreementPricesMap,
        agreementFilter,
        onSelectProductForModal: (prod) => {
            setModalQuantity(1);
            setSelectedProductForModal(prod);
        },
    });

    const displayedCartItems = useMemo(() => {
        if (!orderItems || orderItems.length === 0) return [];
        const copy = [...orderItems];

        if (cartSortOrder === 'newest') {
            return copy.sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
        } else if (cartSortOrder === 'oldest') {
            return copy.sort((a, b) => (a.added_at || 0) - (b.added_at || 0));
        } else if (cartSortOrder === 'alpha') {
            return copy.sort((a, b) => {
                const nameA = locale === 'en' ? a.product_name_en || a.product_name : a.product_name;
                const nameB = locale === 'en' ? b.product_name_en || b.product_name : b.product_name;
                return nameA.localeCompare(nameB);
            });
        }
        return copy;
    }, [orderItems, cartSortOrder, locale]);

    useEffect(() => {
        if (selectedProductForModal) {
            const timer = setTimeout(() => {
                const hasOptions =
                    selectedProductForModal.options_config &&
                    Array.isArray(selectedProductForModal.options_config) &&
                    selectedProductForModal.options_config.length > 0;

                if (hasOptions && firstOptionSelectRef.current) {
                    firstOptionSelectRef.current.focus();
                } else if (modalInputRef.current) {
                    modalInputRef.current.focus();
                    modalInputRef.current.select();
                }
            }, 50);
            return () => clearTimeout(timer);
        }
    }, [selectedProductForModal]);

    const applyHistoricalOrderToCart = (ord: any, pricesMap: Record<string, number> = agreementPricesMap) => {
        if (!ord || !ord.order_items) return;
        const now = Date.now();
        const items = ord.order_items.map((item: any, idx: number) => {
            const p = Array.isArray(item.products) ? item.products[0] : item.products;
            const pId = item.product_id || p?.id;
            const priceFromMap = pricesMap && pId ? pricesMap[pId] : undefined;
            const unitPrice = priceFromMap !== undefined ? priceFromMap : 0;

            return {
                id: item.id || Math.random().toString(36).substr(2, 9),
                product_id: pId,
                product_name: p?.name || item.nickname || 'Producto',
                product_name_en: p?.name_en,
                product_image: p?.image_url || '',
                quantity: Number(item.quantity || 0),
                unit_price: Number(unitPrice || 0),
                unit: item.unit || p?.unit_of_measure || 'Kg',
                variant_label: item.variant_label || undefined,
                selected_options:
                    item.selected_options && typeof item.selected_options === 'object'
                        ? item.selected_options
                        : null,
                added_at: now + idx,
            };
        });

        setOrderItems(items);
    };

    const editDiff: B2BOrderEditDiffSummary | null = useMemo(() => {
        if (!editingOrder) return null;
        return computeB2BOrderEditDiff(editingOrder.originalItems, orderItems);
    }, [editingOrder, orderItems]);

    const hasUnsavedEditChanges = useMemo(() => {
        if (!editingOrder) return false;
        const dateChanged = Boolean(deliveryDate && deliveryDate !== editingOrder.originalDeliveryDate);
        return Boolean(editDiff?.hasItemChanges || dateChanged);
    }, [editingOrder, editDiff, deliveryDate]);

    const startEditingOrder = (detail: any) => {
        if (!detail || !detail.id) return;
        const now = Date.now();
        const origItems: B2BOrderItem[] = (detail.order_items || []).map((item: any, idx: number) => {
            const p = Array.isArray(item.products) ? item.products[0] : item.products;
            const pId = item.product_id || p?.id;
            const priceFromMap = agreementPricesMap && pId ? agreementPricesMap[pId] : undefined;
            const unitPrice = priceFromMap !== undefined ? priceFromMap : Number(item.unit_price || 0);
            return {
                id: item.id || Math.random().toString(36).substr(2, 9),
                product_id: pId,
                product_name: p?.name || item.nickname || 'Producto',
                product_name_en: p?.name_en,
                product_image: p?.image_url || '',
                quantity: Number(item.quantity || 0),
                unit_price: Number(unitPrice || 0),
                unit: item.unit || p?.unit_of_measure || 'Kg',
                variant_label: item.variant_label || undefined,
                selected_options:
                    item.selected_options && typeof item.selected_options === 'object'
                        ? item.selected_options
                        : null,
                added_at: now + idx,
            };
        });

        const origDate = String(detail.effective_date || detail.delivery_date || deliveryDate).slice(0, 10);
        const origTotal = origItems.reduce((acc, it) => acc + it.quantity * Number(it.unit_price || 0), 0);

        if (!editingOrder) {
            setStashedDraftCart([...orderItems]);
            setStashedDraftDeliveryDate(deliveryDate);
        }

        setEditingOrder({
            id: detail.id,
            friendlyId: detail.friendly_id || String(detail.id).slice(0, 8),
            originalDeliveryDate: origDate,
            originalItems: origItems.map((i) => ({ ...i })),
            originalTotal: Math.round(origTotal),
            deadlineLabel: detail.self_service_edit?.deadlineLabel || null,
        });
        setOrderItems(origItems);
        if (origDate) setDeliveryDate(origDate);
        setEditLockConflict(null);
        setSubmitError(null);
        setCartNotice(null);
        setIsSummaryModalOpen(false);
        setActiveTab('order');
    };

    const discardEditingOrder = () => {
        if (stashedDraftCart !== null) {
            setOrderItems(stashedDraftCart);
        }
        if (stashedDraftDeliveryDate) {
            setDeliveryDate(stashedDraftDeliveryDate);
        }
        setStashedDraftCart(null);
        setStashedDraftDeliveryDate(null);
        setEditingOrder(null);
        setEditLockConflict(null);
        setSubmitError(null);
        setCartNotice(null);
        setIsSummaryModalOpen(false);
    };

    const restoreOriginalEditingItems = () => {
        if (!editingOrder) return;
        setOrderItems(editingOrder.originalItems.map((i) => ({ ...i })));
        setDeliveryDate(editingOrder.originalDeliveryDate);
        setCartNotice(null);
    };

    useEffect(() => {
        if (!initialCartSeed) return;
        if (initialCartSeed.order) {
            applyHistoricalOrderToCart(initialCartSeed.order, initialCartSeed.pricesMap);
        } else if (initialCartSeed.fallbackProducts && initialCartSeed.fallbackProducts.length > 0) {
            const suggestedItems = initialCartSeed.fallbackProducts.map((p: any) => ({
                id: Math.random().toString(36).substr(2, 9),
                product_id: p.id,
                product_name: p.name,
                product_name_en: p.name_en,
                product_image: p.image_url || '',
                quantity: 0,
                unit_price: initialCartSeed.pricesMap[p.id] ?? 0,
                unit: p.unit_of_measure || 'kg',
            }));
            setOrderItems(suggestedItems);
        }
    }, [initialCartSeed]);

    const updateQuantity = (id: string, newQty: number) => {
        if (newQty < 0) return;
        setOrderItems((prev) => prev.map((item) => (item.id === id ? { ...item, quantity: newQty } : item)));
    };

    const removeItem = (id: string) => {
        setOrderItems((prev) => prev.filter((item) => item.id !== id));
    };

    const confirmModalAdd = () => {
        if (!canOrder || isUnpricedNoAgreement) return;
        if (!selectedProductForModal) return;

        const product = selectedProductForModal;
        const numericModalQty =
            typeof modalQuantity === 'string'
                ? parseFloat(modalQuantity.replace(',', '.')) || 1
                : Number(modalQuantity) || 1;

        let resolvedUnit = product.unit_of_measure || 'Kg';
        Object.entries(selectedOptions).forEach(([k, v]) => {
            if (k.toLowerCase().includes('presentaci') && v) {
                resolvedUnit = String(v).includes('|') ? String(v).split('|')[0] : String(v);
            }
        });
        const isDiscreteUnit = isDiscreteUnitName(resolvedUnit);
        if (isDiscreteUnit && (!Number.isInteger(numericModalQty) || numericModalQty < 1)) {
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('Para esta presentación la cantidad debe ser un número entero (1, 2, 3...)', 'error');
            }
            return;
        }

        const baseName = locale === 'en' ? product.name_en || product.name : product.name;
        let finalName = baseName;
        const sortedOptionKeys = Object.keys(selectedOptions).sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: 'base' })
        );
        const optionValues = sortedOptionKeys
            .filter((k) => selectedOptions[k])
            .map((k) => {
                const v = selectedOptions[k];
                return String(v).includes('|') ? `${String(v).split('|')[0]} (${String(v).split('|')[1]} gr)` : v;
            });
        if (optionValues.length > 0) {
            finalName = `${baseName} (${optionValues.join(', ')})`;
        }

        const variantLabelStr = optionValues.join(', ') || null;
        const targetLineKey = buildB2BLineKey(product.id, variantLabelStr);
        const exists = orderItems.find(
            (item) => buildB2BLineKey(item.product_id, item.variant_label) === targetLineKey
        );

        if (exists) {
            const newTotal = Math.round((exists.quantity + numericModalQty) * 100) / 100;
            updateQuantity(exists.id, newTotal);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(
                    `Se adicionaron ${numericModalQty} ${exists.unit} a ${finalName}. Nuevo total en pedido: ${newTotal} ${exists.unit}`,
                    'info'
                );
            }
        } else {
            const agreementPrice = agreementPricesMap[product.id];
            const resolvedPrice = agreementPrice !== undefined ? Number(agreementPrice) : 0;

            const newItem: B2BOrderItem = {
                id: Math.random().toString(36).substr(2, 9),
                product_id: product.id,
                product_name: product.name,
                product_name_en: product.name_en,
                product_image: product.image_url || '',
                quantity: numericModalQty,
                unit: resolvedUnit || 'kg',
                unit_price: resolvedPrice,
                variant_label: variantLabelStr || undefined,
                selected_options:
                    Object.keys(selectedOptions).length > 0 ? { ...selectedOptions } : null,
                added_at: Date.now(),
            };
            setOrderItems((prev) => [...prev, newItem]);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(
                    `${finalName} (${numericModalQty} ${product.unit_of_measure || 'Kg'}) agregado al pedido`,
                    'success'
                );
            }
        }

        setSelectedProductForModal(null);
        setSelectedOptions({});
        catalog.setSearchTerm('');
        catalog.setIsSearchDropdownOpen(false);
        catalog.setSearchFocusedIndex(-1);

        setTimeout(() => {
            if (catalog.catalogSearchInputRef.current) {
                catalog.catalogSearchInputRef.current.focus();
            }
        }, 50);
    };

    const handleQuickAdd = (product: any, qty: number) => {
        if (!canOrder || isUnpricedNoAgreement || qty <= 0) return;
        const baseName = locale === 'en' ? product.name_en || product.name : product.name;

        const scarcityLock = product?.id ? scarcityLockedMap?.[product.id] : null;
        if (scarcityLock) {
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(
                    `${baseName} no se encuentra disponible temporalmente: ${scarcityLock.message || 'Escasez en mercado'}`,
                    'warning'
                );
            }
            return;
        }

        const unitStr = String(product.unit_of_measure || 'Kg');
        const isDiscrete = isDiscreteUnitName(unitStr);
        const safeQty = isDiscrete ? Math.max(1, Math.round(qty)) : qty;
        if (isDiscrete && safeQty !== qty && typeof window !== 'undefined' && (window as any).showToast) {
            (window as any).showToast(`${baseName} se pide por ${unitStr} entero (${safeQty})`, 'info');
        }

        const quickLineKey = buildB2BLineKey(product.id, null);
        const exists = orderItems.find(
            (item) => buildB2BLineKey(item.product_id, item.variant_label) === quickLineKey
        );

        if (exists) {
            const newTotal = Math.round((exists.quantity + safeQty) * 100) / 100;
            updateQuantity(exists.id, newTotal);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(
                    `Se adicionaron ${safeQty} ${exists.unit} a ${baseName}. Nuevo total en pedido: ${newTotal} ${exists.unit}`,
                    'info'
                );
            }
        } else {
            const agreementPrice = agreementPricesMap[product.id];
            const fallbackPrice =
                product.is_active_agreement === true && Number(product.agreement_unit_price) > 0
                    ? Number(product.agreement_unit_price)
                    : 0;
            const resolvedPrice = agreementPrice !== undefined ? Number(agreementPrice) : fallbackPrice;

            const newItem: B2BOrderItem = {
                id: Math.random().toString(36).substr(2, 9),
                product_id: product.id,
                product_name: product.name,
                product_name_en: product.name_en,
                product_image: product.image_url || '',
                quantity: safeQty,
                unit: unitStr,
                unit_price: resolvedPrice,
                selected_options: null,
                added_at: Date.now(),
            };
            setOrderItems((prev) => [...prev, newItem]);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(
                    `${baseName} (${safeQty} ${unitStr}) agregado al pedido`,
                    'success'
                );
            }
        }
    };

    const handleClearOrder = () => {
        if (confirmClearCart) {
            setOrderItems([]);
            setConfirmClearCart(false);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('Pedido vaciado correctamente', 'info');
            }
        } else {
            setConfirmClearCart(true);
            setTimeout(() => setConfirmClearCart(false), 4000);
        }
    };

    const handleSubmit = () => {
        const itemsToSubmit = orderItems.filter((item) => item.quantity > 0);

        if (itemsToSubmit.length === 0) {
            const msg = 'Debes agregar al menos un producto con cantidad mayor a 0 para confirmar el pedido.';
            setCartNotice(msg);
            setTimeout(() => setCartNotice(null), 6000);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(msg, 'warning');
            }
            return;
        }

        if (storeStatus === 'closed') {
            if (editingOrder) {
                const msg = `La planta está en receso operativo (${vacationConfig?.reasonTitle || 'Modo Vitrina'}) y no permite guardar modificaciones en este momento.`;
                setCartNotice(msg);
                if (typeof window !== 'undefined' && (window as any).showToast) {
                    (window as any).showToast(msg, 'warning');
                }
                return;
            }
            if (typeof window !== 'undefined') {
                localStorage.setItem(
                    'frufresco_b2b_saved_cart_reopen',
                    JSON.stringify({
                        savedAt: new Date().toISOString(),
                        items: itemsToSubmit,
                        targetReturnDate: minDeliveryDate,
                    })
                );
            }
            setB2bCartSavedNotice(true);
            const msg = `Planta en receso operativo (${vacationConfig?.reasonTitle || 'Modo Vitrina'}). Tu pedido institucional ha quedado guardado en este navegador para confirmar en nuestra reapertura (${vacationConfig?.reopenTime || '06:00 AM'}).`;
            setCartNotice(msg);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(msg, 'info');
            }
            return;
        }

        if (!deliveryDate) {
            const msg = 'Por favor selecciona una fecha de entrega.';
            setCartNotice(msg);
            setTimeout(() => setCartNotice(null), 6000);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(msg, 'warning');
            }
            return;
        }

        if (
            deliveryDate < minDeliveryDate ||
            !isValidDeliveryDate(deliveryDate, allowSundays, allowHolidays, vacationConfig).valid
        ) {
            const corrected = formatDateToYYYYMMDD(
                getNextValidDeliveryDate(
                    deliveryDate < minDeliveryDate ? minDeliveryDate : deliveryDate,
                    allowSundays,
                    allowHolidays,
                    vacationConfig
                )
            );
            setDeliveryDate(corrected);
            const msg = `La fecha seleccionada cae en un día sin despacho (domingo, festivo o receso operativo). Se ajustó automáticamente al primer día hábil: ${corrected}.`;
            setCartNotice(msg);
            setTimeout(() => setCartNotice(null), 6000);
            return;
        }

        setSubmitError(null);
        setIsSummaryModalOpen(true);
    };

    const handleFinalSubmit = async () => {
        if (!canOrder) {
            setSubmitError('Modo Solo Lectura: tu rol no tiene permiso para radicar pedidos.');
            return;
        }
        if (isUnpricedNoAgreement) {
            setSubmitError(
                'Tu cuenta no tiene acuerdo comercial vigente para realizar pedidos en línea. Puedes consultar tus históricos, facturación y acuerdos o contactar a tu asesor comercial.'
            );
            return;
        }
        const itemsToSubmit = orderItems.filter((item) => item.quantity > 0);
        if (itemsToSubmit.length === 0 || !deliveryDate) return;
        setSubmitting(true);
        setSubmitError(null);

        try {
            const targetProfileId = activeProfile?.id || userId || '';
            const authHeaders = await getAuthHeaders();
            const payloadItems = itemsToSubmit.map((item) => ({
                product_id: item.product_id,
                quantity: item.quantity,
                unit: item.unit || 'Kg',
                variant_label: item.variant_label || null,
                ...(item.selected_options && Object.keys(item.selected_options).length > 0
                    ? { selected_options: item.selected_options }
                    : {}),
            }));

            if (editingOrder) {
                const res = await fetch(`/api/b2b/orders/${encodeURIComponent(editingOrder.id)}`, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json',
                        ...authHeaders,
                    },
                    body: JSON.stringify({
                        clientId: targetProfileId,
                        ...(selectedBranchId ? { branchId: selectedBranchId } : {}),
                        deliveryDate,
                        items: payloadItems,
                    }),
                });
                const json = await res.json().catch(() => ({}));
                if (res.status === 409 || json.isLocked) {
                    const conflictMsg =
                        json.error ||
                        `El pedido #${editingOrder.friendlyId} ya entró a preparación y no admite cambios en línea.`;
                    setEditLockConflict({
                        friendlyId: json.friendlyId || editingOrder.friendlyId,
                        message: conflictMsg,
                        deliveryDate: json.deliveryDate || deliveryDate,
                    });
                    setSubmitError(conflictMsg);
                    return;
                }
                if (!res.ok) {
                    throw new Error(json.error || 'Error al guardar cambios del pedido');
                }

                if (stashedDraftCart !== null) {
                    setOrderItems(stashedDraftCart);
                } else {
                    setOrderItems([]);
                }
                if (stashedDraftDeliveryDate) {
                    setDeliveryDate(stashedDraftDeliveryDate);
                }
                setStashedDraftCart(null);
                setStashedDraftDeliveryDate(null);
                setEditingOrder(null);
                setEditLockConflict(null);
                setIsSummaryModalOpen(false);
                invalidateInvoicesCache?.();
                void refreshHistoricalOrders?.();

                setOrderConfirmationData({
                    mode: 'updated',
                    orderId: json.orderId,
                    friendlyId: json.friendlyId,
                    status: json.status || 'pending_approval',
                    canEdit: Boolean(json.canEdit ?? true),
                    lockReasonCode: json.lockReasonCode || null,
                    deliveryDate: json.deliveryDate || deliveryDate,
                    branchName: json.branchName || activeProfile?.company_name || 'Cliente B2B',
                    shippingAddress: json.shippingAddress || '',
                    itemsCount: Number(json.itemsCount ?? itemsToSubmit.length),
                    totalWeightKg: Number(json.totalWeightKg ?? 0),
                    total: Number(json.total ?? 0),
                    agreedTotal: Number(json.total ?? 0),
                    previousTotal: json.previousTotal != null ? Number(json.previousTotal) : undefined,
                    editWindowDeadlineLabel: json.editWindowDeadlineLabel ?? null,
                });
                return;
            }

            const res = await fetch('/api/b2b/orders/create', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...authHeaders,
                },
                body: JSON.stringify({
                    clientId: targetProfileId,
                    ...(selectedBranchId ? { branchId: selectedBranchId } : {}),
                    deliveryDate,
                    items: payloadItems,
                }),
            });

            const json = await res.json();
            if (!res.ok) {
                throw new Error(json.error || 'Error al radicar el pedido');
            }

            setOrderItems([]);
            setIsSummaryModalOpen(false);
            invalidateInvoicesCache?.();
            void refreshHistoricalOrders?.();

            setOrderConfirmationData({
                mode: 'created',
                orderId: json.orderId,
                friendlyId: json.friendlyId || (json.sequenceId ? String(json.sequenceId) : String(json.orderId).slice(0, 8)),
                status: json.status || 'pending_approval',
                canEdit: Boolean(json.canEdit),
                lockReasonCode: json.lockReasonCode || null,
                deliveryDate: json.deliveryDate || deliveryDate,
                branchName: json.branchName || activeProfile?.company_name || activeProfile?.contact_name || 'Cliente B2B',
                shippingAddress: json.shippingAddress || '',
                itemsCount: Number(json.itemsCount ?? itemsToSubmit.length),
                totalWeightKg: Number(json.totalWeightKg ?? 0),
                total: Number(json.total ?? 0),
                agreedTotal: Number(json.agreedTotal ?? json.total ?? 0),
                editWindowDeadlineLabel: json.editWindowDeadlineLabel ?? null,
                splitOrderId: json.splitOrderId || null,
                splitFriendlyId: json.splitFriendlyId || null,
                isOffAgreementOnly: Boolean(json.isOffAgreementOnly),
                offAgreementItems: Array.isArray(json.offAgreementItems) ? json.offAgreementItems : [],
            });
        } catch (error: any) {
            console.error('Error submitting B2B order:', error);
            setSubmitError(error.message || 'Error al radicar el pedido');
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('Error: ' + error.message, 'error');
            }
        } finally {
            setSubmitting(false);
        }
    };

    return {
        focusMode,
        setFocusMode,
        agreementFilter,
        setAgreementFilter,
        cartSortOrder,
        setCartSortOrder,
        orderItems,
        setOrderItems,
        displayedCartItems,
        submitting,
        ...catalog,
        selectedProductForModal,
        setSelectedProductForModal,
        modalQuantity,
        setModalQuantity,
        selectedOptions,
        setSelectedOptions,
        itemInputs,
        setItemInputs,
        quickAddQuantities,
        setQuickAddQuantities,
        isSummaryModalOpen,
        setIsSummaryModalOpen,
        orderConfirmationData,
        setOrderConfirmationData,
        editingOrder,
        editDiff,
        hasUnsavedEditChanges,
        editLockConflict,
        setEditLockConflict,
        startEditingOrder,
        discardEditingOrder,
        restoreOriginalEditingItems,
        cartNotice,
        setCartNotice,
        submitError,
        setSubmitError,
        confirmClearCart,
        b2bCartSavedNotice,
        firstOptionSelectRef,
        modalInputRef,
        modalConfirmBtnRef,
        modalCancelBtnRef,
        applyHistoricalOrderToCart,
        updateQuantity,
        removeItem,
        confirmModalAdd,
        handleQuickAdd,
        handleClearOrder,
        handleSubmit,
        handleFinalSubmit,
    };
}
