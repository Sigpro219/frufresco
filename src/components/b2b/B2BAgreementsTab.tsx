'use client';

import React, { useState, useMemo, useEffect, useRef, useDeferredValue, useCallback } from 'react';
import {
    FileCheck2,
    Search,
    X,
    Eye,
    FileSpreadsheet,
    Calendar,
    Package,
    ShoppingCart,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
    AlertTriangle,
    RotateCw,
    MessageCircle,
    CheckCircle2,
    Clock,
} from 'lucide-react';
import { B2B_SUPPORT_WHATSAPP_E164 } from '@/lib/constants';
import { formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { formatB2BPrice, formatB2BQuantity, type B2BOrderItem } from '@/lib/b2b/b2bDashboardTypes';
import {
    filterAndNormalizeAgreementItems,
    matchesAgreementOmnibox,
    parseAgreementSnapshotName,
    resolveAgreementLifecycle,
    type B2BAgreementItemView,
    type B2BClientBillingMeta,
} from '@/lib/b2b/b2bAgreementUtils';

type SortField = 'accounting_id' | 'name' | 'unit' | 'unit_price';
type SortDir = 'asc' | 'desc' | null;

const PAGE_SIZE = 50;

function isUnitDiscrete(unit: string): boolean {
    const u = String(unit || '').trim().toLowerCase();
    return ['unidad', 'unidades', 'und', 'paquete', 'paquetes', 'atado', 'bandeja', 'canastilla', 'bulto'].some((k) =>
        u.includes(k)
    );
}

interface AgreementItemRowProps {
    item: B2BAgreementItemView;
    allowAddToCart: boolean;
    inCartQty: number;
    scarcityMsg?: string | null;
    onAdd: (item: B2BAgreementItemView, qty: number) => void;
    variant: 'desktop' | 'mobile';
}

const AgreementItemRow = React.memo(function AgreementItemRow({
    item,
    allowAddToCart,
    inCartQty,
    scarcityMsg,
    onAdd,
    variant,
}: AgreementItemRowProps) {
    const [rawQty, setRawQty] = useState<string>('1');
    const discrete = isUnitDiscrete(item.unit);

    const stepDown = () => {
        const num = parseFloat(rawQty.replace(',', '.')) || 1;
        const step = discrete ? 1 : 0.5;
        const min = discrete ? 1 : 0.5;
        const next = Math.max(min, Math.round((num - step) * 10) / 10);
        setRawQty(String(next).replace('.', ','));
    };

    const stepUp = () => {
        const num = parseFloat(rawQty.replace(',', '.')) || 1;
        const next = Math.round((num + 1) * 10) / 10;
        setRawQty(String(next).replace('.', ','));
    };

    const handleBlur = () => {
        const parsed = parseFloat(rawQty.replace(',', '.'));
        const safe = !Number.isFinite(parsed) || parsed <= 0 ? 1 : discrete ? Math.max(1, Math.round(parsed)) : parsed;
        setRawQty(String(safe).replace('.', ','));
    };

    const submitAdd = () => {
        const parsed = parseFloat(rawQty.replace(',', '.'));
        const safe = !Number.isFinite(parsed) || parsed <= 0 ? 1 : discrete ? Math.max(1, Math.round(parsed)) : parsed;
        setRawQty(String(safe).replace('.', ','));
        onAdd(item, safe);
    };

    if (variant === 'mobile') {
        return (
            <div
                style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: '14px',
                    padding: '0.9rem 1rem',
                    backgroundColor: '#FFFFFF',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.65rem',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                        {item.image_url ? (
                            <img
                                src={item.image_url}
                                alt={item.name}
                                width={40}
                                height={40}
                                loading="lazy"
                                style={{ width: '40px', height: '40px', borderRadius: '10px', objectFit: 'cover', flexShrink: 0, border: '1px solid #E2E8F0' }}
                            />
                        ) : (
                            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569', flexShrink: 0 }}>
                                <Package size={18} />
                            </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
                                {item.accounting_id !== null ? `#${item.accounting_id}` : '—'} · {item.categoryLabel}
                            </div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 800, color: '#0F172A' }}>{item.name}</div>
                        </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontSize: '1rem', fontWeight: 900, color: '#047857', fontVariantNumeric: 'tabular-nums' }}>
                            ${formatB2BPrice(item.unit_price)}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: '#475569', fontWeight: 600 }}>/ {item.unit}</div>
                    </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                        {item.iva_rate > 0 && (
                            <span style={{ fontSize: '0.7rem', fontWeight: 800, padding: '2px 7px', borderRadius: '6px', backgroundColor: '#F1F5F9', color: '#334155', border: '1px solid #CBD5E1' }}>
                                IVA {item.iva_rate}%
                            </span>
                        )}
                        {inCartQty > 0 && (
                            <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#DCFCE7', color: '#065F46', border: '1px solid #86EFAC', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <CheckCircle2 size={12} /> En pedido · {formatB2BQuantity(inCartQty)} {item.unit}
                            </span>
                        )}
                    </div>

                    {scarcityMsg ? (
                        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#B45309', backgroundColor: '#FEF3C7', padding: '4px 10px', borderRadius: '8px', border: '1px solid #FDE68A' }}>
                            No disponible
                        </span>
                    ) : allowAddToCart ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #CBD5E1', borderRadius: '8px', backgroundColor: '#FFFFFF' }}>
                                <button type="button" onClick={stepDown} aria-label="Disminuir cantidad" style={{ minWidth: '36px', minHeight: '36px', border: 'none', background: 'none', fontWeight: 900, cursor: 'pointer', color: '#334155' }}>
                                    -
                                </button>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Cantidad ${item.name}`}
                                    value={rawQty}
                                    onChange={(e) => setRawQty(e.target.value.replace(/[^0-9.,]/g, '').replace('.', ','))}
                                    onBlur={handleBlur}
                                    style={{ width: '44px', border: 'none', textAlign: 'center', fontSize: '0.85rem', fontWeight: 800, color: '#0F172A', outline: 'none' }}
                                />
                                <button type="button" onClick={stepUp} aria-label="Aumentar cantidad" style={{ minWidth: '36px', minHeight: '36px', border: 'none', background: 'none', fontWeight: 900, cursor: 'pointer', color: '#334155' }}>
                                    +
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={submitAdd}
                                style={{
                                    minHeight: '36px',
                                    padding: '0 0.85rem',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    fontWeight: 800,
                                    fontSize: '0.8rem',
                                    cursor: 'pointer',
                                }}
                            >
                                {inCartQty > 0 ? '+ Sumar' : '+ Pedir'}
                            </button>
                        </div>
                    ) : null}
                </div>
            </div>
        );
    }

    return (
        <tr style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: '#FFFFFF' }}>
            <td style={{ padding: '0.68rem 0.9rem', color: '#475569', fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {item.accounting_id !== null ? `#${item.accounting_id}` : '—'}
            </td>
            <td style={{ padding: '0.68rem 0.9rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                    {item.image_url ? (
                        <img
                            src={item.image_url}
                            alt={item.name}
                            width={36}
                            height={36}
                            loading="lazy"
                            style={{ width: '36px', height: '36px', borderRadius: '8px', objectFit: 'cover', flexShrink: 0, border: '1px solid #E2E8F0' }}
                        />
                    ) : (
                        <div style={{ width: '36px', height: '36px', borderRadius: '8px', backgroundColor: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569', flexShrink: 0 }}>
                            <Package size={16} />
                        </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <span style={{ color: '#0F172A', fontWeight: 800 }}>{item.name}</span>
                            {item.iva_rate > 0 && (
                                <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '1px 6px', borderRadius: '5px', backgroundColor: '#F1F5F9', color: '#334155', border: '1px solid #CBD5E1' }}>
                                    IVA {item.iva_rate}%
                                </span>
                            )}
                            {inCartQty > 0 && (
                                <span style={{ fontSize: '0.7rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#DCFCE7', color: '#065F46', border: '1px solid #86EFAC', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <CheckCircle2 size={11} /> En pedido · {formatB2BQuantity(inCartQty)} {item.unit}
                                </span>
                            )}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: '#475569', fontWeight: 600, marginTop: '1px' }}>
                            {item.categoryLabel}
                        </div>
                    </div>
                </div>
            </td>
            <td style={{ padding: '0.68rem 0.9rem', textAlign: 'center', color: '#334155', fontWeight: 600, whiteSpace: 'nowrap' }}>
                {item.unit}
            </td>
            <td style={{ padding: '0.68rem 0.9rem', textAlign: 'right', color: '#047857', fontWeight: 900, fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                ${formatB2BPrice(item.unit_price)} <span style={{ fontSize: '0.72rem', color: '#475569', fontWeight: 600 }}>/ {item.unit}</span>
            </td>
            {allowAddToCart && (
                <td style={{ padding: '0.68rem 0.9rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                    {scarcityMsg ? (
                        <span
                            title={scarcityMsg}
                            style={{ fontSize: '0.72rem', fontWeight: 800, color: '#B45309', backgroundColor: '#FEF3C7', padding: '4px 9px', borderRadius: '8px', border: '1px solid #FDE68A' }}
                        >
                            No disponible
                        </span>
                    ) : (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #CBD5E1', borderRadius: '7px', backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
                                <button
                                    type="button"
                                    onClick={stepDown}
                                    aria-label="Disminuir"
                                    style={{ border: 'none', background: 'none', padding: '0.28rem 0.5rem', fontWeight: 900, cursor: 'pointer', color: '#334155', fontSize: '0.82rem' }}
                                >
                                    -
                                </button>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Cantidad ${item.name}`}
                                    value={rawQty}
                                    onChange={(e) => setRawQty(e.target.value.replace(/[^0-9.,]/g, '').replace('.', ','))}
                                    onBlur={handleBlur}
                                    style={{ width: '42px', border: 'none', textAlign: 'center', fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', outline: 'none', backgroundColor: 'transparent' }}
                                />
                                <button
                                    type="button"
                                    onClick={stepUp}
                                    aria-label="Aumentar"
                                    style={{ border: 'none', background: 'none', padding: '0.28rem 0.5rem', fontWeight: 900, cursor: 'pointer', color: '#334155', fontSize: '0.82rem' }}
                                >
                                    +
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={submitAdd}
                                style={{
                                    padding: '0.38rem 0.8rem',
                                    borderRadius: '7px',
                                    border: 'none',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    fontWeight: 800,
                                    fontSize: '0.78rem',
                                    cursor: 'pointer',
                                }}
                            >
                                {inCartQty > 0 ? '+ Sumar' : '+ Pedir'}
                            </button>
                        </div>
                    )}
                </td>
            )}
        </tr>
    );
});

interface B2BAgreementsTabProps {
    t: any;
    agreements: any[];
    isLoadingAgreements: boolean;
    agreementsError?: string | null;
    onRetryAgreements?: () => void;
    todayBogota?: string;
    isMasterAgreement?: boolean;
    clientBillingMeta?: B2BClientBillingMeta | null;
    cartItems?: B2BOrderItem[];
    scarcityLockedMap?: Record<string, { id: string; sku: string; name: string; disabledAt: string; message: string; disabledBy: string }>;
    handleQuickAdd: (product: any, qty: number) => void;
    onOpenAgreementModal?: (agreement: any) => void;
    canOrder?: boolean;
    isUnpricedNoAgreement?: boolean;
}

export default function B2BAgreementsTab({
    t,
    agreements,
    isLoadingAgreements,
    agreementsError = null,
    onRetryAgreements,
    todayBogota,
    isMasterAgreement = false,
    clientBillingMeta = null,
    cartItems = [],
    scarcityLockedMap = {},
    handleQuickAdd,
    onOpenAgreementModal,
    canOrder = true,
    isUnpricedNoAgreement = false,
}: B2BAgreementsTabProps) {
    const [selectedAgreementIndex, setSelectedAgreementIndex] = useState(0);
    const [localSearch, setLocalSearch] = useState('');
    const deferredSearch = useDeferredValue(localSearch);
    const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
    const [sortField, setSortField] = useState<SortField | null>(null);
    const [sortDir, setSortDir] = useState<SortDir>(null);
    const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);
    const [isExporting, setIsExporting] = useState(false);

    const searchInputRef = useRef<HTMLInputElement>(null);
    const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);

    useEffect(() => {
        if (selectedAgreementIndex >= agreements.length && agreements.length > 0) {
            setSelectedAgreementIndex(0);
        }
    }, [agreements.length, selectedAgreementIndex]);

    useEffect(() => {
        setVisibleLimit(PAGE_SIZE);
        setSelectedCategory('ALL');
    }, [selectedAgreementIndex, localSearch]);

    useEffect(() => {
        if (!toolbarEl) {
            document.documentElement.style.removeProperty('--b2b-agreements-toolbar-height');
            return;
        }
        const update = () => {
            document.documentElement.style.setProperty('--b2b-agreements-toolbar-height', `${toolbarEl.offsetHeight}px`);
        };
        update();
        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(update);
            ro.observe(toolbarEl);
        }
        return () => {
            ro?.disconnect();
            document.documentElement.style.removeProperty('--b2b-agreements-toolbar-height');
        };
    }, [toolbarEl]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const activeEl = document.activeElement as HTMLElement | null;
            if (
                e.key === '/' &&
                activeEl?.tagName !== 'INPUT' &&
                activeEl?.tagName !== 'TEXTAREA' &&
                activeEl?.tagName !== 'SELECT' &&
                !activeEl?.isContentEditable
            ) {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const activeAgreement = agreements[selectedAgreementIndex] || agreements[0] || null;
    const effectiveToday = todayBogota || getBogotaDateString();
    const allowAddToCart = canOrder && !isUnpricedNoAgreement;

    const lifecycle = useMemo(
        () => (activeAgreement ? resolveAgreementLifecycle(activeAgreement, effectiveToday) : null),
        [activeAgreement, effectiveToday]
    );

    const parsedTitle = useMemo(
        () =>
            activeAgreement
                ? parseAgreementSnapshotName(
                      activeAgreement.model_snapshot_name || activeAgreement.pricing_models?.name,
                      clientBillingMeta?.agreementDiscountPct ?? null
                  )
                : { cleanName: '', commercialDiscountPct: null },
        [activeAgreement, clientBillingMeta?.agreementDiscountPct]
    );

    const normalizedItems = useMemo(
        () => (activeAgreement ? filterAndNormalizeAgreementItems(activeAgreement.quote_items || []) : []),
        [activeAgreement]
    );

    const categoryFacets = useMemo(() => {
        const counts = new Map<string, number>();
        for (const it of normalizedItems) {
            counts.set(it.categoryLabel, (counts.get(it.categoryLabel) || 0) + 1);
        }
        return Array.from(counts.entries())
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
            .map(([label, total]) => ({ label, total }));
    }, [normalizedItems]);

    const searchMatchedItems = useMemo(() => {
        if (!deferredSearch.trim()) return normalizedItems;
        return normalizedItems.filter((it) => matchesAgreementOmnibox(it, deferredSearch));
    }, [normalizedItems, deferredSearch]);

    const filteredCountByCategory = useMemo(() => {
        const map = new Map<string, number>();
        for (const it of searchMatchedItems) {
            map.set(it.categoryLabel, (map.get(it.categoryLabel) || 0) + 1);
        }
        return map;
    }, [searchMatchedItems]);

    const filteredItems = useMemo(() => {
        const byCat =
            selectedCategory === 'ALL'
                ? searchMatchedItems
                : searchMatchedItems.filter((it) => it.categoryLabel === selectedCategory);

        if (!sortField || !sortDir) return byCat;

        const dir = sortDir === 'asc' ? 1 : -1;
        return [...byCat].sort((a, b) => {
            if (sortField === 'accounting_id') {
                return (Number(a.accounting_id || 0) - Number(b.accounting_id || 0)) * dir;
            }
            if (sortField === 'unit_price') {
                return (a.unit_price - b.unit_price) * dir;
            }
            if (sortField === 'unit') {
                return a.unit.localeCompare(b.unit, 'es', { sensitivity: 'base', numeric: true }) * dir;
            }
            return a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true }) * dir;
        });
    }, [searchMatchedItems, selectedCategory, sortField, sortDir]);

    const visibleItems = useMemo(() => filteredItems.slice(0, visibleLimit), [filteredItems, visibleLimit]);

    const cartQtyByProductId = useMemo(() => {
        const map = new Map<string, { qty: number; subtotal: number }>();
        for (const c of cartItems) {
            const prev = map.get(c.product_id) || { qty: 0, subtotal: 0 };
            map.set(c.product_id, {
                qty: prev.qty + Number(c.quantity || 0),
                subtotal: prev.subtotal + Number(c.quantity || 0) * Number(c.unit_price || 0),
            });
        }
        return map;
    }, [cartItems]);

    const inCartSummary = useMemo(() => {
        let count = 0;
        let subtotal = 0;
        for (const it of normalizedItems) {
            const hit = cartQtyByProductId.get(it.product_id);
            if (hit && hit.qty > 0) {
                count++;
                subtotal += hit.subtotal > 0 ? hit.subtotal : hit.qty * it.unit_price;
            }
        }
        return { count, subtotal };
    }, [normalizedItems, cartQtyByProductId]);

    const toggleSort = (field: SortField) => {
        if (sortField !== field) {
            setSortField(field);
            setSortDir('asc');
        } else if (sortDir === 'asc') {
            setSortDir('desc');
        } else {
            setSortField(null);
            setSortDir(null);
        }
        setVisibleLimit(PAGE_SIZE);
    };

    const renderSortIcon = (field: SortField) => {
        if (sortField !== field || !sortDir) return <ArrowUpDown size={13} style={{ opacity: 0.45 }} />;
        return sortDir === 'asc' ? <ArrowUp size={13} color="#0D7A57" /> : <ArrowDown size={13} color="#0D7A57" />;
    };

    const handleRowAdd = useCallback(
        (item: B2BAgreementItemView, qty: number) => {
            handleQuickAdd(
                {
                    id: item.product_id,
                    name: item.name,
                    name_en: item.name_en,
                    unit_of_measure: item.unit,
                    image_url: item.image_url,
                    agreement_unit_price: item.unit_price,
                    is_active_agreement: Boolean(selectedAgreementIndex === 0 && lifecycle?.isActive),
                },
                qty
            );
        },
        [handleQuickAdd, selectedAgreementIndex, lifecycle?.isActive]
    );

    const handleExportExcel = async () => {
        if (!activeAgreement || filteredItems.length === 0 || isExporting) return;
        setIsExporting(true);
        try {
            const XLSX = await import('xlsx');
            const refCode = activeAgreement.quote_number
                ? `ACU-${activeAgreement.quote_number}`
                : `ACU-${String(activeAgreement.id).substring(0, 8).toUpperCase()}`;
            const validStr = activeAgreement.valid_until
                ? formatBogotaDate(activeAgreement.valid_until, undefined, 'Renovación automática')
                : 'Renovación automática';

            const rows = filteredItems.map((it) => ({
                '#ID': it.accounting_id !== null ? `#${it.accounting_id}` : '',
                Producto: it.name,
                Categoría: it.categoryLabel,
                Unidad: it.unit,
                'IVA (%)': it.iva_rate,
                'Precio Pactado ($ COP)': it.unit_price,
                Vigencia: validStr,
                'Ref Acuerdo': refCode,
            }));

            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Tarifario_Acuerdo');
            XLSX.writeFile(wb, `Acuerdo_${refCode}_${effectiveToday}.xlsx`);
        } catch (err) {
            console.error('Error exportando acuerdo:', err);
            (window as any).showToast?.('No se pudo exportar el tarifario a Excel.', 'error');
        } finally {
            setIsExporting(false);
        }
    };

    const refCode = activeAgreement?.quote_number
        ? `ACU-${activeAgreement.quote_number}`
        : activeAgreement?.id
            ? `ACU-${String(activeAgreement.id).substring(0, 8).toUpperCase()}`
            : '';

    const validDateStr = activeAgreement?.valid_until
        ? formatBogotaDate(activeAgreement.valid_until, undefined, 'Renovación automática')
        : 'Renovación automática';

    const toneBadgeStyle = (tone: 'emerald' | 'amber' | 'red' | 'slate') => {
        if (tone === 'emerald') return { bg: '#DCFCE7', text: '#065F46', border: '#86EFAC' };
        if (tone === 'amber') return { bg: '#FEF3C7', text: '#92400E', border: '#FCD34D' };
        if (tone === 'red') return { bg: '#FEE2E2', text: '#991B1B', border: '#FCA5A5' };
        return { bg: '#F1F5F9', text: '#334155', border: '#CBD5E1' };
    };

    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 'var(--radius-lg)',
                padding: '1.75rem 2rem',
                border: '1px solid #E2E8F0',
                boxShadow: 'var(--shadow-lg)',
                overflow: 'visible',
            }}
        >
            {/* Header 1 fila */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                    <h2
                        style={{
                            margin: 0,
                            fontSize: '1.45rem',
                            fontWeight: 900,
                            fontFamily: 'var(--font-outfit), sans-serif',
                            color: '#0F172A',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                        }}
                    >
                        <FileCheck2 size={24} color="#0D7A57" /> {t.b2b.dashboard.agreementsTitle}
                    </h2>
                    <p style={{ color: '#475569', margin: '0.25rem 0 0', fontSize: '0.88rem', fontWeight: 500 }}>
                        Tarifario institucional pactado y vigente en tu portal B2B.
                    </p>
                </div>

                {activeAgreement && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        {agreements.length > 1 && (
                            <select
                                aria-label="Seleccionar convenio"
                                value={selectedAgreementIndex}
                                onChange={(e) => setSelectedAgreementIndex(Number(e.target.value))}
                                style={{
                                    padding: '0.5rem 0.85rem',
                                    borderRadius: '10px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#F8FAFC',
                                    color: '#0F172A',
                                    fontWeight: 700,
                                    fontSize: '0.82rem',
                                    cursor: 'pointer',
                                }}
                            >
                                {agreements.map((ag, i) => (
                                    <option key={ag.id} value={i}>
                                        #ACU-{ag.quote_number || ag.id.substring(0, 6)}
                                    </option>
                                ))}
                            </select>
                        )}

                        <button
                            type="button"
                            onClick={() => onOpenAgreementModal?.(activeAgreement)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '7px',
                                padding: '0.55rem 1rem',
                                borderRadius: '10px',
                                border: 'none',
                                backgroundColor: '#0D7A57',
                                color: '#FFFFFF',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                            }}
                        >
                            <Eye size={16} /> Ver Documento Formal
                        </button>
                    </div>
                )}
            </div>

            {isLoadingAgreements ? (
                <div style={{ padding: '4rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.25rem' }}></div>
                    <p style={{ color: '#475569', fontWeight: 600 }}>{t.b2b.dashboard.loadingAgreements}</p>
                </div>
            ) : agreementsError ? (
                <div
                    style={{
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        borderRadius: '14px',
                        padding: '1.5rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '1rem',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#991B1B', fontWeight: 700, fontSize: '0.9rem' }}>
                        <AlertTriangle size={20} /> {agreementsError}
                    </div>
                    {onRetryAgreements && (
                        <button
                            type="button"
                            onClick={onRetryAgreements}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '0.5rem 1rem',
                                borderRadius: '8px',
                                border: '1px solid #FCA5A5',
                                backgroundColor: '#FFFFFF',
                                color: '#991B1B',
                                fontWeight: 800,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                            }}
                        >
                            <RotateCw size={14} /> Reintentar
                        </button>
                    )}
                </div>
            ) : activeAgreement && lifecycle ? (
                <>
                    {/* Strip de 4 KPIs ejecutivos */}
                    <div className="b2b-agreements-kpi-grid">
                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Vigencia del Convenio
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Calendar size={16} color="#0D7A57" /> {validDateStr}
                            </div>
                            <div style={{ marginTop: '6px' }}>
                                {(() => {
                                    const st = toneBadgeStyle(lifecycle.tone);
                                    return (
                                        <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: st.bg, color: st.text, border: `1px solid ${st.border}`, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                            <Clock size={11} /> {lifecycle.label}
                                        </span>
                                    );
                                })()}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Referencia & Alcance
                            </div>
                            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                #{refCode}
                            </div>
                            <div style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, marginTop: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={parsedTitle.cleanName}>
                                {isMasterAgreement ? 'Tarifario Matriz' : 'Convenio propio'}
                                {parsedTitle.commercialDiscountPct ? ` · Dto ${parsedTitle.commercialDiscountPct}%` : ''}
                                {clientBillingMeta?.billingWeightUnit === 'lb' ? ' · 1 Kg = 2 Lb' : ''}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                Portafolio Activo
                            </div>
                            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#0F172A', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                {normalizedItems.length} <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#475569' }}>insumos</span>
                            </div>
                            <div style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, marginTop: '4px' }}>
                                En {categoryFacets.length} {categoryFacets.length === 1 ? 'categoría' : 'categorías'}
                            </div>
                        </div>

                        <div style={{ padding: '1rem 1.15rem', borderRadius: '14px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#065F46', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                En Pedido Actual
                            </div>
                            <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#065F46', marginTop: '4px', fontVariantNumeric: 'tabular-nums', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <ShoppingCart size={18} /> {inCartSummary.count} / {normalizedItems.length}
                            </div>
                            <div style={{ fontSize: '0.74rem', color: '#047857', fontWeight: 700, marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
                                {inCartSummary.subtotal > 0 ? `Subtotal: $${formatB2BPrice(inCartSummary.subtotal)}` : 'Sin ítems en canasta'}
                            </div>
                        </div>
                    </div>

                    {/* Toolbar Sticky 1 fila */}
                    <div
                        ref={setToolbarEl}
                        className="b2b-agreements-sticky-toolbar"
                        style={{
                            padding: '0.75rem 0.9rem',
                            border: '1px solid #E2E8F0',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                        }}
                    >
                        <div style={{ position: 'relative', flex: '1 1 260px', minWidth: '220px' }}>
                            <Search size={15} color="#0D7A57" style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder="Buscar por producto o #ID..."
                                value={localSearch}
                                onChange={(e) => setLocalSearch(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.48rem 2.8rem 0.48rem 2.15rem',
                                    borderRadius: '9px',
                                    border: '1px solid #CBD5E1',
                                    fontSize: '0.84rem',
                                    fontWeight: 600,
                                    color: '#0F172A',
                                    backgroundColor: '#F8FAFC',
                                    outline: 'none',
                                    boxSizing: 'border-box',
                                }}
                            />
                            {localSearch ? (
                                <button
                                    type="button"
                                    onClick={() => setLocalSearch('')}
                                    aria-label="Limpiar búsqueda"
                                    style={{
                                        position: 'absolute',
                                        right: '8px',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        border: 'none',
                                        background: '#E2E8F0',
                                        color: '#334155',
                                        borderRadius: '50%',
                                        width: '20px',
                                        height: '20px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <X size={12} />
                                </button>
                            ) : (
                                <kbd
                                    style={{
                                        position: 'absolute',
                                        right: '8px',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        fontSize: '0.7rem',
                                        fontWeight: 800,
                                        color: '#475569',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '5px',
                                        padding: '1px 6px',
                                    }}
                                >
                                    /
                                </kbd>
                            )}
                        </div>

                        {/* Píldoras de categoría con telemetría */}
                        <div className="b2b-sticky-pills-strip" style={{ flex: '1 1 auto' }}>
                            <button
                                type="button"
                                onClick={() => setSelectedCategory('ALL')}
                                style={{
                                    padding: '0.38rem 0.78rem',
                                    borderRadius: '999px',
                                    border: selectedCategory === 'ALL' ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                    backgroundColor: selectedCategory === 'ALL' ? '#0D7A57' : '#FFFFFF',
                                    color: selectedCategory === 'ALL' ? '#FFFFFF' : '#334155',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    flexShrink: 0,
                                }}
                            >
                                Todos ({deferredSearch ? `${searchMatchedItems.length}/${normalizedItems.length}` : normalizedItems.length})
                            </button>
                            {categoryFacets.map((cat) => {
                                const filteredCount = filteredCountByCategory.get(cat.label) || 0;
                                const active = selectedCategory === cat.label;
                                return (
                                    <button
                                        key={cat.label}
                                        type="button"
                                        onClick={() => setSelectedCategory(active ? 'ALL' : cat.label)}
                                        style={{
                                            padding: '0.38rem 0.75rem',
                                            borderRadius: '999px',
                                            border: active ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                            backgroundColor: active ? '#ECFDF5' : '#FFFFFF',
                                            color: active ? '#065F46' : '#334155',
                                            fontWeight: 700,
                                            fontSize: '0.76rem',
                                            cursor: 'pointer',
                                            whiteSpace: 'nowrap',
                                            flexShrink: 0,
                                        }}
                                    >
                                        {cat.label} ({deferredSearch ? `${filteredCount}/${cat.total}` : cat.total})
                                    </button>
                                );
                            })}
                        </div>

                        <button
                            type="button"
                            onClick={handleExportExcel}
                            disabled={isExporting || filteredItems.length === 0}
                            title="Exportar tarifario a Excel (.xlsx)"
                            aria-label="Exportar tarifario a Excel (.xlsx)"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: '0.45rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: filteredItems.length === 0 ? '#94A3B8' : '#0D7A57',
                                cursor: filteredItems.length === 0 ? 'not-allowed' : 'pointer',
                                flexShrink: 0,
                            }}
                        >
                            <FileSpreadsheet size={16} strokeWidth={2.2} />
                        </button>
                    </div>

                    {filteredItems.length === 0 ? (
                        <div style={{ padding: '2.5rem 1.5rem', textAlign: 'center', border: '1px solid #E2E8F0', borderTop: 'none', borderRadius: '0 0 12px 12px' }}>
                            <p style={{ color: '#475569', fontSize: '0.9rem', fontWeight: 600, margin: '0 0 0.75rem' }}>
                                No se encontraron insumos con los filtros actuales.
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    setLocalSearch('');
                                    setSelectedCategory('ALL');
                                }}
                                style={{
                                    padding: '0.45rem 1rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#F8FAFC',
                                    color: '#0F172A',
                                    fontWeight: 700,
                                    fontSize: '0.8rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Limpiar filtros
                            </button>
                        </div>
                    ) : (
                        <>
                            {/* Tabla Desktop Sticky */}
                            <div className="b2b-agreements-desktop-table b2b-agreements-table-wrap" style={{ border: '1px solid #E2E8F0', borderRadius: '0 0 12px 12px' }}>
                                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.85rem' }}>
                                    <thead>
                                        <tr>
                                            <th className="b2b-agreements-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left', width: '90px' }}>
                                                <button type="button" onClick={() => toggleSort('accounting_id')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase' }}>
                                                    #ID {renderSortIcon('accounting_id')}
                                                </button>
                                            </th>
                                            <th className="b2b-agreements-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'left' }}>
                                                <button type="button" onClick={() => toggleSort('name')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase' }}>
                                                    Producto {renderSortIcon('name')}
                                                </button>
                                            </th>
                                            <th className="b2b-agreements-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'center', width: '110px' }}>
                                                <button type="button" onClick={() => toggleSort('unit')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase' }}>
                                                    Unidad {renderSortIcon('unit')}
                                                </button>
                                            </th>
                                            <th className="b2b-agreements-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'right', width: '190px' }}>
                                                <button type="button" onClick={() => toggleSort('unit_price')} style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase', marginLeft: 'auto' }}>
                                                    Precio Pactado {renderSortIcon('unit_price')}
                                                </button>
                                            </th>
                                            {allowAddToCart && (
                                                <th className="b2b-agreements-sticky-th" style={{ padding: '0.72rem 0.9rem', textAlign: 'center', width: '195px', textTransform: 'uppercase' }}>
                                                    Re-pedido
                                                </th>
                                            )}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibleItems.map((item) => (
                                            <AgreementItemRow
                                                key={item.id}
                                                item={item}
                                                allowAddToCart={allowAddToCart}
                                                inCartQty={cartQtyByProductId.get(item.product_id)?.qty || 0}
                                                scarcityMsg={scarcityLockedMap?.[item.product_id]?.message || null}
                                                onAdd={handleRowAdd}
                                                variant="desktop"
                                            />
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Vista Mobile Cards < 768px */}
                            <div className="b2b-agreements-mobile-cards" style={{ marginTop: '0.75rem' }}>
                                {visibleItems.map((item) => (
                                    <AgreementItemRow
                                        key={`m_${item.id}`}
                                        item={item}
                                        allowAddToCart={allowAddToCart}
                                        inCartQty={cartQtyByProductId.get(item.product_id)?.qty || 0}
                                        scarcityMsg={scarcityLockedMap?.[item.product_id]?.message || null}
                                        onAdd={handleRowAdd}
                                        variant="mobile"
                                    />
                                ))}
                            </div>

                            {/* Paginación progresiva */}
                            {filteredItems.length > visibleItems.length && (
                                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', marginTop: '1rem', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>
                                        Mostrando {visibleItems.length} de {filteredItems.length} insumos
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                                        style={{
                                            padding: '0.45rem 0.95rem',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            backgroundColor: '#F8FAFC',
                                            color: '#0F172A',
                                            fontWeight: 800,
                                            fontSize: '0.8rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Mostrar {Math.min(PAGE_SIZE, filteredItems.length - visibleItems.length)} más
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setVisibleLimit(filteredItems.length)}
                                        style={{
                                            padding: '0.45rem 0.95rem',
                                            borderRadius: '8px',
                                            border: '1px solid #0D7A57',
                                            backgroundColor: '#FFFFFF',
                                            color: '#0D7A57',
                                            fontWeight: 800,
                                            fontSize: '0.8rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Ver todos ({filteredItems.length})
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </>
            ) : (
                <div
                    style={{
                        backgroundColor: '#F8FAFC',
                        borderRadius: '16px',
                        padding: '2.5rem 1.75rem',
                        border: '1px solid #E2E8F0',
                        textAlign: 'center',
                        maxWidth: '640px',
                        margin: '1rem auto',
                    }}
                >
                    <div
                        style={{
                            width: '58px',
                            height: '58px',
                            borderRadius: '50%',
                            backgroundColor: '#ECFDF5',
                            color: '#0D7A57',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1rem',
                            border: '1px solid #A7F3D0',
                        }}
                    >
                        <FileCheck2 size={28} />
                    </div>
                    <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 900, color: '#0F172A' }}>
                        Sin acuerdo comercial asignado
                    </h3>
                    <p style={{ color: '#475569', fontSize: '0.88rem', margin: '0.6rem 0 1.4rem', fontWeight: 500, lineHeight: 1.5 }}>
                        La cuenta activa no tiene un convenio tarifario registrado en este momento. Si requieres activar o renovar tu portafolio pactado, contacta a tu asesor comercial.
                    </p>
                    <a
                        href={`https://wa.me/${B2B_SUPPORT_WHATSAPP_E164}?text=Hola,%20quisiera%20consultar%20el%20estado%20de%20nuestro%20Acuerdo%20Comercial%20Institucional%20con%20FruFresco`}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            padding: '0.7rem 1.4rem',
                            borderRadius: '10px',
                            fontWeight: 800,
                            fontSize: '0.88rem',
                            textDecoration: 'none',
                        }}
                    >
                        <MessageCircle size={17} /> Contactar Mesa Comercial
                    </a>
                </div>
            )}
        </div>
    );
}
