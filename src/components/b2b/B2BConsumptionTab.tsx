'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    ArrowDown,
    ArrowRight,
    ArrowUp,
    ArrowUpDown,
    BarChart3,
    Building2,
    ChevronLeft,
    ChevronRight,
    FileSpreadsheet,
    Loader2,
    Package,
    PieChart,
    Search,
    X,
} from 'lucide-react';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    formatB2BPrice,
    type B2BConsumptionBranchSummary,
    type B2BConsumptionCategorySummary,
    type B2BConsumptionDocScope,
    type B2BConsumptionGranularity,
    type B2BConsumptionHistoryPoint,
    type B2BConsumptionKpis,
    type B2BConsumptionParetoItem,
    type B2BConsumptionTimeRange,
    type B2BOrderItem,
} from '@/lib/b2b/b2bDashboardTypes';
import type { B2BTab } from '@/hooks/useB2BDashboardData';
import B2BConsumptionChart, { B2BConsumptionKpiStrip } from './B2BConsumptionChart';

export interface B2BConsumptionTabProps {
    t: any;
    locale: string;
    canOrder: boolean;
    isUnpricedNoAgreement: boolean;
    cartItems: B2BOrderItem[];
    consumptionTimeRange: B2BConsumptionTimeRange;
    setConsumptionTimeRange: (val: B2BConsumptionTimeRange) => void;
    consumptionDocScope: B2BConsumptionDocScope;
    setConsumptionDocScope: (val: B2BConsumptionDocScope) => void;
    isLoadingConsumption: boolean;
    consumptionError: string | null;
    consumptionData: B2BConsumptionParetoItem[];
    consumptionHistory: B2BConsumptionHistoryPoint[];
    consumptionGranularity: B2BConsumptionGranularity;
    consumptionDateRange: { from: string | null; to: string | null };
    consumptionByCategory: B2BConsumptionCategorySummary[];
    consumptionByBranch: B2BConsumptionBranchSummary[];
    consumptionIsMultiBranchScope: boolean;
    consumptionKpis: B2BConsumptionKpis;
    quickAddQuantities: Record<string, any>;
    setQuickAddQuantities: React.Dispatch<React.SetStateAction<Record<string, any>>>;
    handleQuickAdd: (product: any, qty: number) => void;
    onSelectBranch?: (branchId: string) => void;
    onOpenInvoices?: (from?: string | null, to?: string | null, docType?: 'all' | 'invoice') => void;
    setActiveTab: (tab: B2BTab) => void;
}

const DONUT_PALETTE = ['#0D7A57', '#10B981', '#0284C7', '#D97706', '#6366F1', '#64748B'];
const PAGE_SIZE = 20;

type ConsumptionSortKey = 'name' | 'revenue' | 'kg' | 'avgPrice' | 'frequency';
type ConsumptionSortDir = 'asc' | 'desc';

export default function B2BConsumptionTab({
    t,
    locale,
    canOrder,
    isUnpricedNoAgreement,
    cartItems,
    consumptionTimeRange,
    setConsumptionTimeRange,
    consumptionDocScope,
    setConsumptionDocScope,
    isLoadingConsumption,
    consumptionError,
    consumptionData,
    consumptionHistory,
    consumptionGranularity,
    consumptionDateRange,
    consumptionByCategory,
    consumptionByBranch,
    consumptionIsMultiBranchScope,
    consumptionKpis,
    quickAddQuantities,
    setQuickAddQuantities,
    handleQuickAdd,
    onSelectBranch,
    onOpenInvoices,
    setActiveTab,
}: B2BConsumptionTabProps) {
    const isEn = locale === 'en';
    const [searchQuery, setSearchQuery] = useState('');
    const [paretoFilter, setParetoFilter] = useState<'ALL' | 'A' | 'B' | 'C'>('ALL');
    const [selectedCategory, setSelectedCategory] = useState<string>('');
    const [sortConfig, setSortConfig] = useState<{ key: ConsumptionSortKey; dir: ConsumptionSortDir } | null>(null);
    const [page, setPage] = useState(1);

    const handleToggleSort = (key: ConsumptionSortKey) => {
        setSortConfig((prev) => {
            if (!prev || prev.key !== key) {
                return { key, dir: key === 'name' ? 'asc' : 'desc' };
            }
            if (key === 'name') {
                return prev.dir === 'asc' ? { key, dir: 'desc' } : null;
            }
            return prev.dir === 'desc' ? { key, dir: 'asc' } : null;
        });
        setPage(1);
    };
    const [showAllRows, setShowAllRows] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const [tableCardEl, setTableCardEl] = useState<HTMLDivElement | null>(null);
    const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!tableCardEl || !toolbarEl) return;
        const updateHeight = () => {
            const h = toolbarEl.getBoundingClientRect().height;
            tableCardEl.style.setProperty('--b2b-consumption-toolbar-height', `${h}px`);
        };
        updateHeight();
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(updateHeight);
            observer.observe(toolbarEl);
        }
        return () => {
            observer?.disconnect();
            tableCardEl.style.removeProperty('--b2b-consumption-toolbar-height');
        };
    }, [tableCardEl, toolbarEl]);

    useEffect(() => {
        setPage(1);
    }, [consumptionTimeRange, consumptionDocScope, consumptionData]);

    const allowAddToCart = canOrder && !isUnpricedNoAgreement;

    const cartQtyByProduct = useMemo(() => {
        const map = new Map<string, { qty: number; unit: string }>();
        for (const it of cartItems || []) {
            if (!it.product_id || it.quantity <= 0) continue;
            const prev = map.get(it.product_id);
            map.set(it.product_id, {
                qty: (prev?.qty || 0) + Number(it.quantity),
                unit: prev?.unit || it.unit || 'Kg',
            });
        }
        return map;
    }, [cartItems]);

    const filteredProducts = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const rows = consumptionData.filter((item) => {
            if (paretoFilter !== 'ALL' && item.paretoClass !== paretoFilter) return false;
            if (selectedCategory && item.category !== selectedCategory) return false;
            if (q) {
                const nameMatch = (item.name || '').toLowerCase().includes(q);
                const idMatch = item.accounting_id !== null && String(item.accounting_id).toLowerCase().includes(q.replace(/^#/, ''));
                if (!nameMatch && !idMatch) return false;
            }
            return true;
        });

        return [...rows].sort((a, b) => {
            if (!sortConfig) {
                return b.totalRevenue - a.totalRevenue || b.totalKg - a.totalKg;
            }
            const mult = sortConfig.dir === 'asc' ? 1 : -1;
            switch (sortConfig.key) {
                case 'name':
                    return (
                        (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base', numeric: true }) * mult ||
                        b.totalRevenue - a.totalRevenue
                    );
                case 'kg':
                    return (a.totalKg - b.totalKg) * mult || b.totalRevenue - a.totalRevenue;
                case 'avgPrice':
                    return (a.avgUnitPrice - b.avgUnitPrice) * mult || b.totalRevenue - a.totalRevenue;
                case 'frequency':
                    return (a.ordersCount - b.ordersCount) * mult || b.totalRevenue - a.totalRevenue;
                case 'revenue':
                default:
                    return (a.totalRevenue - b.totalRevenue) * mult || b.totalKg - a.totalKg;
            }
        });
    }, [consumptionData, paretoFilter, selectedCategory, searchQuery, sortConfig]);

    const visibleProducts = useMemo(() => {
        if (showAllRows) return filteredProducts;
        const start = (page - 1) * PAGE_SIZE;
        return filteredProducts.slice(start, start + PAGE_SIZE);
    }, [filteredProducts, page, showAllRows]);

    const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));

    const donutSegments = useMemo(() => {
        const top = consumptionByCategory.slice(0, 5);
        const rest = consumptionByCategory.slice(5);
        const list =
            rest.length > 0
                ? [
                      ...top,
                      {
                          categoryCode: 'OTHER',
                          category: isEn ? 'Other categories' : 'Otras categorías',
                          totalCop: rest.reduce((s, r) => s + r.totalCop, 0),
                          totalKg: rest.reduce((s, r) => s + r.totalKg, 0),
                          sharePct: rest.reduce((s, r) => s + r.sharePct, 0),
                          productsCount: rest.reduce((s, r) => s + r.productsCount, 0),
                      },
                  ]
                : top;

        const r = 42;
        const circumference = 2 * Math.PI * r;
        let offset = 0;

        return list.map((cat, idx) => {
            const pct = Math.max(0, Math.min(100, cat.sharePct));
            const dash = (pct / 100) * circumference;
            const seg = {
                ...cat,
                color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
                dashArray: `${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}`,
                dashOffset: -offset,
            };
            offset += dash;
            return seg;
        });
    }, [consumptionByCategory, isEn]);

    const handleExportExcel = async () => {
        if (isExporting || consumptionData.length === 0) return;
        setIsExporting(true);
        try {
            const XLSX = await import('xlsx');
            const wb = XLSX.utils.book_new();

            const summaryRows = [
                { Métrica: 'Alcance', Valor: consumptionDocScope === 'invoiced' ? 'Facturado (FV)' : 'Remisionado' },
                { Métrica: 'Gasto Neto ($ COP)', Valor: consumptionKpis.totalCop },
                { Métrica: 'Gasto Bruto ($ COP)', Valor: consumptionKpis.grossCop },
                { Métrica: 'Notas Crédito / Devoluciones ($ COP)', Valor: consumptionKpis.creditNotesCop },
                { Métrica: 'Cargas Masivas Excluidas', Valor: consumptionKpis.excludedBulkCount },
                { Métrica: 'Monto Cargas Masivas Excluidas ($ COP)', Valor: consumptionKpis.excludedBulkCop },
                { Métrica: 'Volumen Total (Kg)', Valor: consumptionKpis.totalKg },
                { Métrica: 'Despachos Activos', Valor: consumptionKpis.totalOrders },
                { Métrica: 'Ticket Promedio ($ COP)', Valor: consumptionKpis.avgTicket },
                { Métrica: 'Precio Promedio Ponderado ($/Kg)', Valor: consumptionKpis.avgPrice },
                { Métrica: 'Frecuencia Promedio (Días)', Valor: consumptionKpis.avgDaysBetweenOrders ?? 'N/A' },
                { Métrica: 'Cobertura en Convenio (%)', Valor: `${consumptionKpis.agreementCoveragePct}%` },
                { Métrica: 'Productos Totales', Valor: consumptionKpis.totalSkus },
                { Métrica: 'Productos Clase A (80%)', Valor: consumptionKpis.classACount },
                { Métrica: 'Productos Clase B (15%)', Valor: consumptionKpis.classBCount },
                { Métrica: 'Productos Clase C (5%)', Valor: consumptionKpis.classCCount },
            ];
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumen_Ejecutivo');

            const paretoRows = consumptionData.map((p, idx) => ({
                Ranking: idx + 1,
                'ID Contable': p.accounting_id !== null ? `#${p.accounting_id}` : '---',
                Producto: p.name,
                Categoría: p.category,
                'Clase Pareto': p.paretoClass,
                Unidad: p.unit,
                Cantidad: p.totalQuantity,
                'Volumen (Kg)': p.totalKg,
                'Gasto ($ COP)': p.totalRevenue,
                'Precio Promedio ($ COP)': p.avgUnitPrice,
                '% Gasto': Number(p.shareRevenuePct.toFixed(2)),
                '% Acumulado Gasto': Number(p.cumulativeRevenuePct.toFixed(2)),
                '% Volumen Kg': Number(p.shareKgPct.toFixed(2)),
                'N° Pedidos': p.ordersCount,
            }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paretoRows), 'Pareto_Productos');

            const evoRows = consumptionHistory.map((h) => ({
                Periodo: h.date,
                'Fecha ISO': h.rawDate,
                Despachos: h.ordersCount,
                'Gasto ($ COP)': h.cop,
                'Volumen (Kg)': h.kg,
                'Precio Promedio ($/Kg)': h.avgPricePerKg,
                'Marca Carga Masiva': h.hasBulkImport ? 'Sí' : 'No',
            }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(evoRows), 'Evolucion_Periodo');

            const catRows = consumptionByCategory.map((c) => ({
                Categoría: c.category,
                Productos: c.productsCount,
                'Volumen (Kg)': c.totalKg,
                'Gasto ($ COP)': c.totalCop,
                '% Participación': Number(c.sharePct.toFixed(2)),
            }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), 'Por_Categoria');

            if (consumptionIsMultiBranchScope && consumptionByBranch.length > 0) {
                const branchRows = consumptionByBranch.map((b) => ({
                    Sede: b.branchName,
                    Despachos: b.ordersCount,
                    'Volumen (Kg)': b.totalKg,
                    'Gasto ($ COP)': b.totalCop,
                    'Precio Promedio ($/Kg)': b.avgPricePerKg,
                    '% Participación': Number(b.sharePct.toFixed(2)),
                }));
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(branchRows), 'Por_Sede');
            }

            XLSX.writeFile(wb, `Consumo_B2B_${consumptionTimeRange}_${getBogotaDateString()}.xlsx`);
        } finally {
            setIsExporting(false);
        }
    };

    const paretoPctA = consumptionKpis.totalSkus > 0 ? (consumptionKpis.classACount / consumptionKpis.totalSkus) * 100 : 0;
    const paretoPctB = consumptionKpis.totalSkus > 0 ? (consumptionKpis.classBCount / consumptionKpis.totalSkus) * 100 : 0;
    const paretoPctC = Math.max(0, 100 - paretoPctA - paretoPctB);

    const thBaseStyle: React.CSSProperties = {
        padding: '0.7rem 0.85rem',
        backgroundColor: '#F1F5F9',
        color: '#0F172A',
        borderBottom: '2px solid #CBD5E1',
        fontSize: '0.7rem',
        fontWeight: 800,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        whiteSpace: 'nowrap',
    };

    const renderSortableTh = (key: ConsumptionSortKey, label: string, align: 'left' | 'right' = 'left') => {
        const isActive = sortConfig?.key === key;
        const ariaSort: 'none' | 'ascending' | 'descending' = isActive
            ? sortConfig.dir === 'asc'
                ? 'ascending'
                : 'descending'
            : 'none';
        return (
            <th className="b2b-consumption-sticky-th" aria-sort={ariaSort} style={{ ...thBaseStyle, textAlign: align }}>
                <button
                    type="button"
                    onClick={() => handleToggleSort(key)}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
                        gap: '4px',
                        border: 'none',
                        background: 'none',
                        padding: 0,
                        margin: 0,
                        width: '100%',
                        cursor: 'pointer',
                        color: isActive ? '#065F46' : '#0F172A',
                        fontSize: 'inherit',
                        fontWeight: 'inherit',
                        textTransform: 'inherit',
                        letterSpacing: 'inherit',
                    }}
                >
                    <span>{label}</span>
                    {isActive ? (
                        sortConfig.dir === 'asc' ? (
                            <ArrowUp size={13} strokeWidth={2.5} color="#065F46" />
                        ) : (
                            <ArrowDown size={13} strokeWidth={2.5} color="#065F46" />
                        )
                    ) : (
                        <ArrowUpDown size={13} strokeWidth={2} color="#64748B" />
                    )}
                </button>
            </th>
        );
    };

    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '1.5rem 1.75rem',
                boxShadow: 'var(--shadow-lg)',
                display: 'flex',
                flexDirection: 'column',
                gap: '1.35rem',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                <div>
                    <h2
                        style={{
                            fontFamily: 'var(--font-outfit), sans-serif',
                            fontWeight: 900,
                            fontSize: '1.4rem',
                            margin: 0,
                            color: '#0F172A',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                        }}
                    >
                        <BarChart3 size={24} color="#0D7A57" strokeWidth={2.5} />
                        {t.b2b.dashboard.consumptionTitle}
                    </h2>
                    <p style={{ color: '#475569', margin: '0.25rem 0 0', fontSize: '0.88rem', fontWeight: 500 }}>
                        {isEn
                            ? 'Supply analytics, 80/20 Pareto spend concentration, and fast re-ordering.'
                            : 'Analítica de abastecimiento, concentración Pareto 80/20 y re-pedido inteligente.'}
                    </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '10px', gap: '2px' }}>
                        {([
                            { id: 'remissioned', label: isEn ? 'Remissioned' : 'Remisionado' },
                            { id: 'invoiced', label: isEn ? 'Invoiced (FV)' : 'Facturado (FV)' },
                        ] as const).map((sc) => {
                            const active = consumptionDocScope === sc.id;
                            return (
                                <button
                                    key={sc.id}
                                    type="button"
                                    onClick={() => setConsumptionDocScope(sc.id)}
                                    style={{
                                        padding: '0.38rem 0.7rem',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: active ? '#FFFFFF' : 'transparent',
                                        color: active ? '#065F46' : '#475569',
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        boxShadow: active ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
                                    }}
                                >
                                    {sc.label}
                                </button>
                            );
                        })}
                    </div>

                    <div style={{ display: 'inline-flex', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '10px', gap: '2px' }}>
                        {([
                            { id: '30days', labelEn: '30 days', labelEs: '30 días' },
                            { id: '3months', labelEn: '3 months', labelEs: '3 meses' },
                            { id: '1year', labelEn: '1 year', labelEs: '1 año' },
                            { id: 'all', labelEn: 'All history', labelEs: 'Histórico' },
                        ] as const).map((range) => {
                            const active = consumptionTimeRange === range.id;
                            return (
                                <button
                                    key={range.id}
                                    type="button"
                                    onClick={() => setConsumptionTimeRange(range.id)}
                                    style={{
                                        padding: '0.38rem 0.7rem',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: active ? '#FFFFFF' : 'transparent',
                                        color: active ? '#065F46' : '#475569',
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        boxShadow: active ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
                                    }}
                                >
                                    {isEn ? range.labelEn : range.labelEs}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        type="button"
                        onClick={handleExportExcel}
                        disabled={isExporting || consumptionData.length === 0}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '0.45rem 0.85rem',
                            borderRadius: '10px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            fontSize: '0.76rem',
                            fontWeight: 800,
                            cursor: isExporting || consumptionData.length === 0 ? 'not-allowed' : 'pointer',
                            opacity: consumptionData.length === 0 ? 0.5 : 1,
                        }}
                    >
                        {isExporting ? <Loader2 size={15} className="animate-spin" /> : <FileSpreadsheet size={15} color="#0D7A57" />}
                        {isEn ? 'Export Excel' : 'Exportar Excel'}
                    </button>
                </div>
            </div>

            {consumptionError ? (
                <div style={{ padding: '2rem', borderRadius: '12px', border: '1px solid #FCA5A5', backgroundColor: '#FEF2F2', color: '#991B1B', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <AlertTriangle size={20} />
                    <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>{consumptionError}</span>
                </div>
            ) : isLoadingConsumption ? (
                <div style={{ padding: '3.5rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.25rem' }}></div>
                    <p style={{ color: '#475569', fontWeight: 600 }}>{t.b2b.dashboard.calculating}</p>
                </div>
            ) : consumptionData.length > 0 || consumptionKpis.totalCop > 0 ? (
                <>
                    <B2BConsumptionKpiStrip locale={locale} consumptionKpis={consumptionKpis} />

                    {consumptionDocScope === 'remissioned' && consumptionKpis.excludedBulkCount > 0 && (
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '0.5rem',
                                padding: '0.55rem 0.9rem',
                                borderRadius: '10px',
                                backgroundColor: '#F8FAFC',
                                border: '1px solid #E2E8F0',
                                fontSize: '0.77rem',
                                color: '#475569',
                            }}
                        >
                            <span>
                                {isEn
                                    ? `${consumptionKpis.excludedBulkCount} consolidated bulk billing upload(s) ($${formatB2BPrice(consumptionKpis.excludedBulkCop)}) are excluded to preserve the real operational trend.`
                                    : `Se excluyen ${consumptionKpis.excludedBulkCount} carga(s) masiva(s) de facturación ($${formatB2BPrice(consumptionKpis.excludedBulkCop)}) para preservar la tendencia operativa real.`}
                            </span>
                            <button
                                type="button"
                                onClick={() => setConsumptionDocScope('invoiced')}
                                style={{
                                    border: 'none',
                                    background: 'none',
                                    padding: 0,
                                    color: '#065F46',
                                    fontWeight: 800,
                                    fontSize: '0.77rem',
                                    cursor: 'pointer',
                                    textDecoration: 'underline',
                                }}
                            >
                                {isEn ? 'View in Invoiced (FV)' : 'Ver en Facturado (FV)'}
                            </button>
                        </div>
                    )}

                    <div className="b2b-consumption-split">
                        <B2BConsumptionChart
                            locale={locale}
                            consumptionKpis={consumptionKpis}
                            consumptionHistory={consumptionHistory}
                            granularity={consumptionGranularity}
                            showOnlyChart
                        />

                        <div
                            style={{
                                backgroundColor: '#FFFFFF',
                                borderRadius: '16px',
                                padding: '1.25rem 1.35rem',
                                border: '1px solid #E2E8F0',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'space-between',
                                gap: '1rem',
                            }}
                        >
                            <div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                                    <h3
                                        style={{
                                            margin: 0,
                                            fontSize: '0.98rem',
                                            fontWeight: 800,
                                            color: '#0F172A',
                                            fontFamily: 'var(--font-outfit), sans-serif',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.45rem',
                                        }}
                                    >
                                        <PieChart size={16} color="#0D7A57" />
                                        {isEn ? 'Category Mix' : 'Mix por Categoría'}
                                    </h3>
                                    {selectedCategory && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedCategory('');
                                                setPage(1);
                                            }}
                                            style={{
                                                border: 'none',
                                                background: '#ECFDF5',
                                                color: '#065F46',
                                                fontSize: '0.7rem',
                                                fontWeight: 800,
                                                padding: '2px 8px',
                                                borderRadius: '999px',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            {isEn ? 'Clear filter' : 'Quitar filtro'}
                                        </button>
                                    )}
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                                    <svg width="104" height="104" viewBox="0 0 104 104" style={{ flexShrink: 0 }}>
                                        <circle cx="52" cy="52" r="42" fill="none" stroke="#F1F5F9" strokeWidth="14" />
                                        {donutSegments.map((seg, i) => (
                                            <circle
                                                key={seg.category + i}
                                                cx="52"
                                                cy="52"
                                                r="42"
                                                fill="none"
                                                stroke={seg.color}
                                                strokeWidth="14"
                                                strokeDasharray={seg.dashArray}
                                                strokeDashoffset={seg.dashOffset}
                                                transform="rotate(-90 52 52)"
                                            />
                                        ))}
                                        <text
                                            x="52"
                                            y="50"
                                            textAnchor="middle"
                                            style={{ fontSize: '14px', fontWeight: 900, fill: '#0F172A', fontVariantNumeric: 'tabular-nums' }}
                                        >
                                            {consumptionByCategory.length}
                                        </text>
                                        <text x="52" y="63" textAnchor="middle" style={{ fontSize: '9px', fontWeight: 700, fill: '#64748B' }}>
                                            CATEG.
                                        </text>
                                    </svg>

                                    <div style={{ flex: 1, minWidth: '170px', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                        {donutSegments.map((seg, idx) => {
                                            const isClickable = seg.categoryCode !== 'OTHER';
                                            const isActive = selectedCategory === seg.category;
                                            return (
                                                <button
                                                    key={seg.category + idx}
                                                    type="button"
                                                    disabled={!isClickable}
                                                    onClick={() => {
                                                        if (!isClickable) return;
                                                        setSelectedCategory((prev) => (prev === seg.category ? '' : seg.category));
                                                        setPage(1);
                                                    }}
                                                    style={{
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: '0.2rem',
                                                        padding: '0.3rem 0.45rem',
                                                        borderRadius: '8px',
                                                        border: isActive ? '1px solid #0D7A57' : '1px solid transparent',
                                                        backgroundColor: isActive ? '#ECFDF5' : 'transparent',
                                                        cursor: isClickable ? 'pointer' : 'default',
                                                        textAlign: 'left',
                                                        width: '100%',
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', width: '100%' }}>
                                                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                                                            <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: seg.color, flexShrink: 0 }} />
                                                            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {seg.category}
                                                            </span>
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#334155', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                                            {seg.sharePct.toFixed(1)}%
                                                        </span>
                                                    </div>
                                                    <div style={{ width: '100%', height: '4px', backgroundColor: '#F1F5F9', borderRadius: '999px', overflow: 'hidden' }}>
                                                        <div style={{ width: `${Math.min(100, Math.max(0, seg.sharePct))}%`, height: '100%', backgroundColor: seg.color }} />
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '0.85rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', fontWeight: 800, color: '#334155', marginBottom: '0.4rem' }}>
                                    <span>{isEn ? 'Pareto 80/20 Structure' : 'Distribución Pareto 80/20'}</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums', color: '#065F46' }}>
                                        A:{consumptionKpis.classACount} · B:{consumptionKpis.classBCount} · C:{consumptionKpis.classCCount}
                                    </span>
                                </div>
                                <div style={{ display: 'flex', height: '8px', borderRadius: '999px', overflow: 'hidden', backgroundColor: '#F1F5F9' }}>
                                    <div style={{ width: `${paretoPctA}%`, backgroundColor: '#0D7A57' }} title={`Clase A: ${consumptionKpis.classACount}`} />
                                    <div style={{ width: `${paretoPctB}%`, backgroundColor: '#D97706' }} title={`Clase B: ${consumptionKpis.classBCount}`} />
                                    <div style={{ width: `${paretoPctC}%`, backgroundColor: '#94A3B8' }} title={`Clase C: ${consumptionKpis.classCCount}`} />
                                </div>
                                <div style={{ marginTop: '0.35rem', fontSize: '0.72rem', color: '#475569' }}>
                                    <strong style={{ color: '#065F46' }}>{consumptionKpis.classACount}</strong> {isEn ? 'core products drive 80% of spend' : 'productos Clase A explican el 80% de tu gasto'}.
                                </div>
                            </div>
                        </div>
                    </div>

                    {consumptionIsMultiBranchScope && consumptionByBranch.length > 1 && (
                        <div style={{ backgroundColor: '#F8FAFC', borderRadius: '14px', border: '1px solid #E2E8F0', padding: '1rem 1.25rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                                <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <Building2 size={16} color="#0D7A57" />
                                    {isEn ? 'Consumption by Branch (Click to filter)' : 'Consumo por Sede (Clic para filtrar)'}
                                </h3>
                                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600 }}>
                                    {consumptionByBranch.length} {isEn ? 'active branches' : 'sedes con consumo'}
                                </span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem' }}>
                                {consumptionByBranch.map((br) => (
                                    <button
                                        key={br.profileId}
                                        type="button"
                                        onClick={() => onSelectBranch?.(br.profileId)}
                                        style={{
                                            textAlign: 'left',
                                            backgroundColor: '#FFFFFF',
                                            border: '1px solid #E2E8F0',
                                            borderRadius: '10px',
                                            padding: '0.75rem 0.9rem',
                                            cursor: onSelectBranch ? 'pointer' : 'default',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '0.25rem',
                                            fontVariantNumeric: 'tabular-nums',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {br.branchName}
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 800, color: '#065F46' }}>
                                            <span>${formatB2BPrice(br.totalCop)}</span>
                                            <span style={{ color: '#475569' }}>{br.sharePct.toFixed(1)}%</span>
                                        </div>
                                        <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                            {Math.round(br.totalKg).toLocaleString('es-CO')} Kg · {br.ordersCount} ped. · ${formatB2BPrice(br.avgPricePerKg)}/Kg
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div ref={setTableCardEl} className="b2b-consumption-table-card" style={{ border: '1px solid #E2E8F0', borderRadius: '16px', overflow: 'visible', backgroundColor: '#FFFFFF' }}>
                        <div ref={setToolbarEl} className="b2b-consumption-sticky-toolbar" style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', flex: '1 1 320px' }}>
                                <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '300px' }}>
                                    <Search size={15} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => {
                                            setSearchQuery(e.target.value);
                                            setPage(1);
                                        }}
                                        placeholder={isEn ? 'Search product or #ID...' : 'Buscar producto o #ID...'}
                                        style={{
                                            width: '100%',
                                            padding: '0.45rem 0.75rem 0.45rem 2rem',
                                            borderRadius: '9px',
                                            border: '1px solid #CBD5E1',
                                            fontSize: '0.8rem',
                                            fontWeight: 600,
                                            color: '#0F172A',
                                            backgroundColor: '#FFFFFF',
                                            outline: 'none',
                                        }}
                                    />
                                </div>

                                <div style={{ display: 'inline-flex', backgroundColor: '#E2E8F0', padding: '2px', borderRadius: '9px', gap: '2px' }}>
                                    {([
                                        { id: 'ALL', label: isEn ? `All (${consumptionKpis.totalSkus})` : `Todos (${consumptionKpis.totalSkus})` },
                                        { id: 'A', label: `A · 80% (${consumptionKpis.classACount})` },
                                        { id: 'B', label: `B · 15% (${consumptionKpis.classBCount})` },
                                        { id: 'C', label: `C · 5% (${consumptionKpis.classCCount})` },
                                    ] as const).map((pill) => {
                                        const active = paretoFilter === pill.id;
                                        return (
                                            <button
                                                key={pill.id}
                                                type="button"
                                                onClick={() => {
                                                    setParetoFilter(pill.id);
                                                    setPage(1);
                                                }}
                                                style={{
                                                    padding: '0.32rem 0.6rem',
                                                    borderRadius: '7px',
                                                    border: 'none',
                                                    backgroundColor: active ? '#FFFFFF' : 'transparent',
                                                    color: active ? '#065F46' : '#334155',
                                                    fontSize: '0.72rem',
                                                    fontWeight: 800,
                                                    cursor: 'pointer',
                                                    whiteSpace: 'nowrap',
                                                }}
                                            >
                                                {pill.label}
                                            </button>
                                        );
                                    })}
                                </div>

                                {selectedCategory && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedCategory('');
                                            setPage(1);
                                        }}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '0.3rem 0.6rem',
                                            borderRadius: '999px',
                                            border: '1px solid #0D7A57',
                                            backgroundColor: '#ECFDF5',
                                            color: '#065F46',
                                            fontSize: '0.72rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {selectedCategory} <X size={12} />
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="b2b-consumption-table-desktop">
                            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums' }}>
                                <thead>
                                    <tr>
                                        <th className="b2b-consumption-sticky-th" style={{ ...thBaseStyle, textAlign: 'left', width: '44px' }}>#</th>
                                        {renderSortableTh('name', isEn ? 'Product' : 'Producto', 'left')}
                                        <th className="b2b-consumption-sticky-th" style={{ ...thBaseStyle, padding: '0.7rem 0.65rem', textAlign: 'center' }}>ABC</th>
                                        {renderSortableTh('revenue', isEn ? 'Spend ($)' : 'Gasto ($)', 'right')}
                                        {renderSortableTh('kg', isEn ? 'Volume' : 'Volumen', 'right')}
                                        {renderSortableTh('avgPrice', isEn ? 'Avg Price' : 'Precio Prom.', 'right')}
                                        {renderSortableTh('frequency', isEn ? 'Frequency' : 'Frecuencia', 'left')}
                                        {allowAddToCart && <th className="b2b-consumption-sticky-th" style={{ ...thBaseStyle, textAlign: 'right' }}>{isEn ? 'Re-order' : 'Re-pedido'}</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {visibleProducts.map((item, idx) => {
                                        const rank = showAllRows ? idx + 1 : (page - 1) * PAGE_SIZE + idx + 1;
                                        const inCart = cartQtyByProduct.get(item.id);
                                        const rawQty = quickAddQuantities[item.id] !== undefined ? String(quickAddQuantities[item.id]) : '1';
                                        const freqDenominator = Math.max(1, consumptionKpis.totalOrders || 1);
                                        const freqPct = Math.min(100, Math.round((item.ordersCount / freqDenominator) * 100));
                                        const unitNorm = (item.unit || '').trim().toLowerCase();
                                        const showAltUnit = unitNorm !== 'kg' || Math.round(item.totalQuantity) !== Math.round(item.totalKg);
                                        const tdBorder: React.CSSProperties = { borderBottom: '1px solid #E2E8F0' };

                                        const badgeStyle =
                                            item.paretoClass === 'A'
                                                ? { bg: '#DCFCE7', color: '#166534', border: '#86EFAC' }
                                                : item.paretoClass === 'B'
                                                  ? { bg: '#FEF3C7', color: '#92400E', border: '#FCD34D' }
                                                  : { bg: '#F1F5F9', color: '#475569', border: '#CBD5E1' };

                                        return (
                                            <tr key={item.id}>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', color: '#475569', fontWeight: 800 }}>{rank}</td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                                        <div style={{ width: '36px', height: '36px', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                            {item.image ? (
                                                                <img src={item.image} alt={item.name} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                            ) : (
                                                                <Package size={16} color="#94A3B8" />
                                                            )}
                                                        </div>
                                                        <div style={{ minWidth: 0 }}>
                                                            <div style={{ fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                <span>{item.name}</span>
                                                                {inCart && (
                                                                    <span style={{ fontSize: '0.66rem', fontWeight: 800, backgroundColor: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', padding: '1px 6px', borderRadius: '999px' }}>
                                                                        {isEn ? 'In order' : 'En pedido'} · {inCart.qty} {inCart.unit}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600 }}>
                                                                {item.accounting_id !== null ? `#${item.accounting_id} · ` : ''}{item.category}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.65rem', textAlign: 'center' }}>
                                                    <span
                                                        style={{
                                                            display: 'inline-block',
                                                            padding: '2px 8px',
                                                            borderRadius: '999px',
                                                            fontSize: '0.7rem',
                                                            fontWeight: 900,
                                                            backgroundColor: badgeStyle.bg,
                                                            color: badgeStyle.color,
                                                            border: `1px solid ${badgeStyle.border}`,
                                                        }}
                                                    >
                                                        {item.paretoClass}
                                                    </span>
                                                </td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', textAlign: 'right' }}>
                                                    <div style={{ fontWeight: 800, color: '#0F172A' }}>${formatB2BPrice(item.totalRevenue)}</div>
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '5px', marginTop: '2px' }}>
                                                        <div style={{ width: '44px', height: '4px', backgroundColor: '#F1F5F9', borderRadius: '2px', overflow: 'hidden' }}>
                                                            <div style={{ width: `${Math.min(100, item.shareRevenuePct)}%`, height: '100%', backgroundColor: '#0D7A57' }} />
                                                        </div>
                                                        <span style={{ fontSize: '0.68rem', color: '#475569', fontWeight: 700 }}>{item.shareRevenuePct.toFixed(1)}%</span>
                                                    </div>
                                                </td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', textAlign: 'right', color: '#0F172A', fontWeight: 700 }}>
                                                    {Math.round(item.totalKg).toLocaleString('es-CO')} Kg
                                                    {showAltUnit && (
                                                        <div style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: 600 }}>
                                                            {Math.round(item.totalQuantity).toLocaleString('es-CO')} {item.unit}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', textAlign: 'right', color: '#334155', fontWeight: 700 }}>
                                                    ${formatB2BPrice(item.avgUnitPrice)}
                                                    <div style={{ fontSize: '0.68rem', color: '#64748B' }}>/ {item.unit}</div>
                                                </td>
                                                <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', minWidth: '130px' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: '#334155', fontWeight: 700, marginBottom: '3px' }}>
                                                        <span>{item.ordersCount}/{freqDenominator}</span>
                                                        <span>{freqPct}%</span>
                                                    </div>
                                                    <div style={{ height: '5px', backgroundColor: '#F1F5F9', borderRadius: '3px', overflow: 'hidden' }}>
                                                        <div style={{ width: `${freqPct}%`, height: '100%', backgroundColor: '#0D7A57' }} />
                                                    </div>
                                                </td>
                                                {allowAddToCart && (
                                                    <td style={{ ...tdBorder, padding: '0.65rem 0.85rem', textAlign: 'right' }}>
                                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #CBD5E1', borderRadius: '7px', backgroundColor: '#F8FAFC', overflow: 'hidden' }}>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                        const next = Math.max(0.5, Math.round((num - 1) * 10) / 10);
                                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: String(next).replace('.', ',') }));
                                                                    }}
                                                                    style={{ border: 'none', background: 'none', padding: '0.25rem 0.45rem', fontWeight: 900, cursor: 'pointer', color: '#475569' }}
                                                                >
                                                                    -
                                                                </button>
                                                                <input
                                                                    type="text"
                                                                    inputMode="decimal"
                                                                    value={rawQty}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value.replace(/[^0-9.,]/g, '').replace('.', ',');
                                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: val }));
                                                                    }}
                                                                    style={{ width: '40px', border: 'none', textAlign: 'center', fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', outline: 'none', backgroundColor: 'transparent' }}
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                        const next = Math.round((num + 1) * 10) / 10;
                                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: String(next).replace('.', ',') }));
                                                                    }}
                                                                    style={{ border: 'none', background: 'none', padding: '0.25rem 0.45rem', fontWeight: 900, cursor: 'pointer', color: '#475569' }}
                                                                >
                                                                    +
                                                                </button>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleQuickAdd(item.product, parseFloat(rawQty.replace(',', '.')) || 1)}
                                                                style={{
                                                                    padding: '0.38rem 0.7rem',
                                                                    backgroundColor: '#047857',
                                                                    color: '#FFFFFF',
                                                                    borderRadius: '7px',
                                                                    border: 'none',
                                                                    fontSize: '0.74rem',
                                                                    fontWeight: 800,
                                                                    cursor: 'pointer',
                                                                    whiteSpace: 'nowrap',
                                                                }}
                                                            >
                                                                {isEn ? '+ Add' : '+ Agregar'}
                                                            </button>
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        <div className="b2b-consumption-mobile-cards" style={{ padding: '0.75rem' }}>
                            {visibleProducts.map((item, idx) => {
                                const rank = showAllRows ? idx + 1 : (page - 1) * PAGE_SIZE + idx + 1;
                                const freqDenominator = Math.max(1, consumptionKpis.totalOrders || 1);
                                const rawQty = quickAddQuantities[item.id] !== undefined ? String(quickAddQuantities[item.id]) : '1';
                                return (
                                    <div key={`m-${item.id}`} style={{ border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontVariantNumeric: 'tabular-nums' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                                            <div style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.86rem' }}>
                                                {rank}. {item.name}
                                            </div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: 900, padding: '2px 7px', borderRadius: '999px', backgroundColor: '#ECFDF5', color: '#065F46' }}>
                                                {item.paretoClass}
                                            </span>
                                        </div>
                                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                            {item.accounting_id !== null ? `#${item.accounting_id} · ` : ''}{item.category}
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', fontWeight: 800 }}>
                                            <span style={{ color: '#065F46' }}>${formatB2BPrice(item.totalRevenue)} ({item.shareRevenuePct.toFixed(1)}%)</span>
                                            <span style={{ color: '#334155' }}>{Math.round(item.totalKg)} Kg · {item.ordersCount}/{freqDenominator}</span>
                                        </div>
                                        {allowAddToCart && (
                                            <button
                                                type="button"
                                                onClick={() => handleQuickAdd(item.product, parseFloat(rawQty.replace(',', '.')) || 1)}
                                                style={{
                                                    minHeight: '44px',
                                                    width: '100%',
                                                    backgroundColor: '#047857',
                                                    color: '#FFFFFF',
                                                    border: 'none',
                                                    borderRadius: '8px',
                                                    fontWeight: 800,
                                                    fontSize: '0.82rem',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {isEn ? '+ Add to order' : '+ Agregar al pedido'}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {filteredProducts.length > PAGE_SIZE && (
                            <div style={{ padding: '0.75rem 1.25rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', backgroundColor: '#F8FAFC', borderBottomLeftRadius: '15px', borderBottomRightRadius: '15px' }}>
                                <span style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 600 }}>
                                    {showAllRows
                                        ? `${filteredProducts.length} ${isEn ? 'products' : 'productos'}`
                                        : `${isEn ? 'Page' : 'Página'} ${page} / ${totalPages} (${filteredProducts.length} ${isEn ? 'products' : 'productos'})`}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                                    {!showAllRows && (
                                        <>
                                            <button
                                                type="button"
                                                disabled={page <= 1}
                                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                                style={{ padding: '0.3rem 0.55rem', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: page <= 1 ? 'not-allowed' : 'pointer', opacity: page <= 1 ? 0.5 : 1 }}
                                            >
                                                <ChevronLeft size={15} />
                                            </button>
                                            <button
                                                type="button"
                                                disabled={page >= totalPages}
                                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                                style={{ padding: '0.3rem 0.55rem', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: page >= totalPages ? 'not-allowed' : 'pointer', opacity: page >= totalPages ? 0.5 : 1 }}
                                            >
                                                <ChevronRight size={15} />
                                            </button>
                                        </>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowAllRows((v) => !v);
                                            setPage(1);
                                        }}
                                        style={{ padding: '0.32rem 0.65rem', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontSize: '0.73rem', fontWeight: 700, cursor: 'pointer' }}
                                    >
                                        {showAllRows ? (isEn ? 'Paginate (20)' : 'Paginar (20)') : isEn ? 'View all' : 'Ver todos'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', paddingTop: '0.25rem', fontSize: '0.76rem', color: '#64748B' }}>
                        <span>
                            {consumptionDocScope === 'invoiced'
                                ? isEn
                                    ? 'Calculated in America/Bogota over invoiced documents (FV), excluding cancelled, future, gift, and replacement orders, net of credit notes.'
                                    : 'Cifras facturadas (FV) en hora America/Bogota netas de Notas Crédito, excluyendo pedidos cancelados, futuros, obsequios y reposiciones.'
                                : isEn
                                  ? 'Remissioned operational consumption in America/Bogota excluding consolidated bulk billing uploads, cancelled, future, gift, and replacement orders, net of credit notes.'
                                  : 'Cifras remisionadas en hora America/Bogota netas de Notas Crédito, excluyendo cargas masivas de facturación, pedidos cancelados, futuros, obsequios y reposiciones.'}
                        </span>
                        {onOpenInvoices && (
                            <button
                                type="button"
                                onClick={() => {
                                    const targetDocType = consumptionDocScope === 'invoiced' ? 'invoice' : 'all';
                                    if (consumptionTimeRange === 'all') {
                                        onOpenInvoices('', '', targetDocType);
                                    } else {
                                        onOpenInvoices(consumptionDateRange.from, consumptionDateRange.to, targetDocType);
                                    }
                                }}
                                style={{
                                    border: 'none',
                                    background: 'none',
                                    color: '#065F46',
                                    fontWeight: 800,
                                    fontSize: '0.76rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                }}
                            >
                                {isEn ? 'Verify invoices & credit notes in My Invoices' : 'Ver conciliación documental en Mis Facturas'}
                                <ArrowRight size={13} />
                            </button>
                        )}
                    </div>
                </>
            ) : (
                <div style={{ padding: '3.5rem 2rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                    <div style={{ backgroundColor: '#E2E8F0', width: '56px', height: '56px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem' }}>
                        <BarChart3 size={28} color="#475569" />
                    </div>
                    <h3 style={{ margin: 0, color: '#0F172A', fontSize: '1.05rem', fontWeight: 800 }}>{t.b2b.dashboard.noConsumption}</h3>
                    <p style={{ color: '#475569', margin: '0.45rem 0 1.25rem', fontWeight: 500, fontSize: '0.88rem' }}>{t.b2b.dashboard.noConsumptionDesc}</p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        {consumptionDocScope === 'remissioned' && consumptionKpis.excludedBulkCount > 0 && (
                            <button
                                type="button"
                                onClick={() => setConsumptionDocScope('invoiced')}
                                className="btn btn-secondary"
                            >
                                {isEn ? 'View Invoiced (FV)' : 'Ver Facturado (FV)'}
                            </button>
                        )}
                        <button type="button" onClick={() => setActiveTab('order')} className="btn btn-primary">
                            {t.b2b.dashboard.makeOrder}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
