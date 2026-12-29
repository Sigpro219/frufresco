'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
    Activity,
    AlertCircle,
    Calendar,
    Layers,
    Package,
    Receipt,
    ShieldCheck,
} from 'lucide-react';
import { formatBogotaDate } from '@/lib/dateUtils';
import {
    formatB2BPrice,
    type B2BConsumptionGranularity,
    type B2BConsumptionHistoryPoint,
    type B2BConsumptionKpis,
} from '@/lib/b2b/b2bDashboardTypes';
import { buildMonotoneCubicSvgPath } from '@/lib/b2b/b2bConsumptionAnalytics';

export interface B2BConsumptionChartProps {
    locale: string;
    consumptionKpis: B2BConsumptionKpis;
    consumptionHistory: B2BConsumptionHistoryPoint[];
    granularity: B2BConsumptionGranularity;
    showOnlyChart?: boolean;
    showOnlyKpis?: boolean;
}

type ChartMetricMode = 'cop' | 'kg' | 'avgPrice';

function formatCompactCOP(val: number): string {
    if (val >= 1_000_000) {
        const mVal = (val / 1_000_000).toFixed(1).replace('.', ',');
        return '$' + (mVal.endsWith(',0') ? mVal.slice(0, -2) : mVal) + 'M';
    }
    if (val >= 1_000) {
        return '$' + Math.round(val / 1_000) + 'k';
    }
    return '$' + Math.round(val);
}

function buildTopRoundedBarPath(x: number, y: number, w: number, h: number, r: number): string {
    const safeH = Math.max(4, h);
    const safeR = Math.min(r, w / 2, safeH / 2);
    const bottom = y + safeH;
    return [
        `M ${x.toFixed(2)} ${bottom.toFixed(2)}`,
        `L ${x.toFixed(2)} ${(y + safeR).toFixed(2)}`,
        `Q ${x.toFixed(2)} ${y.toFixed(2)} ${(x + safeR).toFixed(2)} ${y.toFixed(2)}`,
        `L ${(x + w - safeR).toFixed(2)} ${y.toFixed(2)}`,
        `Q ${(x + w).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + safeR).toFixed(2)}`,
        `L ${(x + w).toFixed(2)} ${bottom.toFixed(2)}`,
        'Z',
    ].join(' ');
}

export function B2BConsumptionKpiStrip({
    locale,
    consumptionKpis,
}: {
    locale: string;
    consumptionKpis: B2BConsumptionKpis;
}) {
    const isEn = locale === 'en';
    const lastOrderLabel = consumptionKpis.lastOrderDate
        ? formatBogotaDate(
              consumptionKpis.lastOrderDate,
              { day: '2-digit', month: 'short' },
              consumptionKpis.lastOrderDate
          )
        : null;

    const kpiCardStyle: React.CSSProperties = {
        backgroundColor: '#F8FAFC',
        border: '1px solid #E2E8F0',
        borderRadius: '14px',
        padding: '1rem 1.15rem',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: '0.35rem',
    };

    const labelStyle: React.CSSProperties = {
        margin: 0,
        fontSize: '0.7rem',
        fontWeight: 800,
        color: '#475569',
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.4rem',
    };

    const valueStyle: React.CSSProperties = {
        margin: 0,
        fontSize: '1.45rem',
        fontWeight: 900,
        color: '#0F172A',
        fontFamily: 'var(--font-outfit), sans-serif',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 1.15,
    };

    return (
        <div className="b2b-consumption-kpi-grid">
            <div style={kpiCardStyle}>
                <p style={labelStyle}>
                    <span>{isEn ? 'Net Spend' : 'Gasto Neto'}</span>
                    <Receipt size={15} color="#0D7A57" />
                </p>
                <h3 style={{ ...valueStyle, color: '#065F46' }}>
                    ${formatB2BPrice(consumptionKpis.totalCop)}
                </h3>
                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {consumptionKpis.totalOrders} {consumptionKpis.totalOrders === 1 ? (isEn ? 'order' : 'despacho') : (isEn ? 'orders' : 'despachos')} · {isEn ? 'Avg' : 'Ticket'} ${formatB2BPrice(consumptionKpis.avgTicket)}
                    {consumptionKpis.creditNotesCop > 0 && (
                        <span style={{ color: '#991B1B', fontWeight: 700 }}>
                            {' '}· -${formatB2BPrice(consumptionKpis.creditNotesCop)} NC
                        </span>
                    )}
                </span>
            </div>

            <div style={kpiCardStyle}>
                <p style={labelStyle}>
                    <span>{isEn ? 'Total Volume' : 'Volumen Total'}</span>
                    <Package size={15} color="#0D7A57" />
                </p>
                <h3 style={valueStyle}>
                    {Math.round(consumptionKpis.totalKg).toLocaleString('es-CO')} Kg
                </h3>
                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {isEn ? 'Weighted avg' : 'Precio prom.'} <strong style={{ color: '#0F172A' }}>${formatB2BPrice(consumptionKpis.avgPrice)} / Kg</strong>
                </span>
            </div>

            <div style={kpiCardStyle}>
                <p style={labelStyle}>
                    <span>{isEn ? 'Order Cadence' : 'Frecuencia Real'}</span>
                    <Calendar size={15} color="#0D7A57" />
                </p>
                <h3 style={valueStyle}>
                    {consumptionKpis.avgDaysBetweenOrders !== null
                        ? `${isEn ? 'Every' : 'Cada'} ${String(consumptionKpis.avgDaysBetweenOrders).replace('.', ',')} ${isEn ? 'd' : 'días'}`
                        : '—'}
                </h3>
                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {lastOrderLabel
                        ? `${isEn ? 'Last dispatch' : 'Último despacho'}: ${lastOrderLabel}`
                        : isEn
                          ? 'Requires 2+ dispatch dates'
                          : 'Requiere 2+ fechas distintas'}
                </span>
            </div>

            <div style={kpiCardStyle}>
                <p style={labelStyle}>
                    <span>{isEn ? 'Coverage & Pareto' : 'Cobertura & Pareto'}</span>
                    <ShieldCheck size={15} color="#0D7A57" />
                </p>
                <h3 style={valueStyle}>
                    {consumptionKpis.classACount} {isEn ? 'items = 80%' : 'prod. = 80%'}
                </h3>
                <span style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    <strong style={{ color: '#065F46' }}>{consumptionKpis.agreementCoveragePct}%</strong> {isEn ? 'in agreement' : 'en convenio'} · {consumptionKpis.totalSkus} {isEn ? 'products' : 'productos'}
                </span>
            </div>
        </div>
    );
}

export default function B2BConsumptionChart({
    locale,
    consumptionKpis,
    consumptionHistory,
    granularity,
    showOnlyChart = false,
    showOnlyKpis = false,
}: B2BConsumptionChartProps) {
    const isEn = locale === 'en';
    const [metricMode, setMetricMode] = useState<ChartMetricMode>('cop');
    const [isolateOutliers, setIsolateOutliers] = useState(false);
    const [activeHoverKey, setActiveHoverKey] = useState<string | null>(null);

    useEffect(() => {
        setActiveHoverKey(null);
    }, [consumptionHistory, metricMode, isolateOutliers]);

    const hasOutlierOrBulk = useMemo(
        () => consumptionHistory.some((pt) => pt.isOutlier || pt.hasBulkImport),
        [consumptionHistory]
    );

    const effectiveHistory = useMemo(() => {
        if (!isolateOutliers || !hasOutlierOrBulk) return consumptionHistory;
        const filtered = consumptionHistory.filter((pt) => !pt.isOutlier && !pt.hasBulkImport);
        return filtered.length > 0 ? filtered : consumptionHistory;
    }, [consumptionHistory, isolateOutliers, hasOutlierOrBulk]);

    const width = 760;
    const height = 250;
    const paddingLeft = 62;
    const paddingRight = 18;
    const paddingTop = 26;
    const paddingBottom = 34;
    const chartWidth = width - paddingLeft - paddingRight;
    const chartHeight = height - paddingTop - paddingBottom;
    const baselineY = paddingTop + chartHeight;

    const chartModel = useMemo(() => {
        if (effectiveHistory.length === 0) {
            return {
                points: [] as Array<B2BConsumptionHistoryPoint & { x: number; y: number; value: number; barPath: string }>,
                maxVal: 1,
                displayMaxVal: 0,
                minVal: 0,
                avgVal: 0,
                avgY: baselineY,
                minY: baselineY,
                maxBandY: paddingTop,
                areaPath: '',
                linePath: '',
                barWidth: 20,
                tickIndices: new Set<number>(),
            };
        }

        const getValue = (pt: B2BConsumptionHistoryPoint) =>
            metricMode === 'cop' ? pt.cop : metricMode === 'kg' ? pt.kg : pt.avgPricePerKg;

        const values = effectiveHistory.map(getValue);
        const rawMax = Math.max(...values, 0);
        const rawMin = Math.min(...values);
        const avgVal = values.reduce((s, v) => s + v, 0) / values.length;
        const maxVal = rawMax > 0 ? rawMax * 1.12 : 1;

        const step = chartWidth / effectiveHistory.length;
        const barWidth = Math.max(8, Math.min(34, step * 0.54));

        const pts = effectiveHistory.map((pt, idx) => {
            const value = getValue(pt);
            const x = paddingLeft + (idx + 0.5) * step;
            const ratio = maxVal > 0 ? value / maxVal : 0;
            const barH = Math.max(4, ratio * chartHeight);
            const y = metricMode === 'cop' ? baselineY - barH : baselineY - ratio * chartHeight;
            const barPath = buildTopRoundedBarPath(x - barWidth / 2, y, barWidth, barH, 6);
            return { ...pt, x, y, value, barPath };
        });

        const linePath = buildMonotoneCubicSvgPath(
            pts.map((p) => ({ x: p.x, y: p.y })),
            baselineY
        );
        const areaPath =
            pts.length > 1
                ? `${linePath} L ${pts[pts.length - 1].x.toFixed(2)} ${baselineY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${baselineY.toFixed(2)} Z`
                : '';

        const avgY = maxVal > 0 ? baselineY - (avgVal / maxVal) * chartHeight : baselineY;
        const minY = maxVal > 0 ? baselineY - (rawMin / maxVal) * chartHeight : baselineY;
        const maxBandY = maxVal > 0 ? baselineY - (rawMax / maxVal) * chartHeight : paddingTop;

        const maxTicks = 8;
        const tickStep = Math.max(1, Math.ceil(pts.length / maxTicks));
        const tickIndices = new Set<number>();
        for (let i = 0; i < pts.length; i += tickStep) {
            tickIndices.add(i);
        }
        tickIndices.add(pts.length - 1);

        return {
            points: pts,
            maxVal,
            displayMaxVal: rawMax,
            minVal: rawMin,
            avgVal,
            avgY,
            minY,
            maxBandY,
            areaPath,
            linePath,
            barWidth,
            tickIndices,
        };
    }, [effectiveHistory, metricMode, chartWidth, chartHeight, baselineY]);

    if (showOnlyKpis) {
        return <B2BConsumptionKpiStrip locale={locale} consumptionKpis={consumptionKpis} />;
    }

    const activePoint = activeHoverKey
        ? chartModel.points.find((p) => p.key === activeHoverKey) || null
        : null;

    const formatMetricValue = (val: number) => {
        if (metricMode === 'cop') return `$${formatB2BPrice(val)}`;
        if (metricMode === 'kg') return `${Math.round(val).toLocaleString('es-CO')} Kg`;
        return `$${formatB2BPrice(val)}/Kg`;
    };

    const formatYAxisTick = (val: number) => {
        if (metricMode === 'cop') return formatCompactCOP(val);
        if (metricMode === 'kg') return `${Math.round(val).toLocaleString('es-CO')} Kg`;
        return formatCompactCOP(val);
    };

    const granularityLabel =
        granularity === 'month'
            ? isEn
                ? 'Monthly view'
                : 'Vista mensual'
            : granularity === 'week'
              ? isEn
                  ? 'Weekly view'
                  : 'Vista semanal'
              : isEn
                ? 'Daily view'
                : 'Vista por día';

    const chartCard = (
        <div
            style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '16px',
                padding: '1.25rem 1.35rem',
                border: '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.9rem',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <h3
                            style={{
                                margin: 0,
                                fontSize: '1rem',
                                fontWeight: 800,
                                color: '#0F172A',
                                fontFamily: 'var(--font-outfit), sans-serif',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.45rem',
                            }}
                        >
                            <Activity size={17} color="#0D7A57" />
                            {isEn ? 'Supply Evolution' : 'Evolución de Abastecimiento'}
                        </h3>
                        <span
                            style={{
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                color: '#475569',
                                backgroundColor: '#F1F5F9',
                                padding: '2px 8px',
                                borderRadius: '999px',
                            }}
                        >
                            {granularityLabel}
                        </span>
                    </div>
                    <div
                        style={{
                            marginTop: '0.3rem',
                            fontSize: '0.74rem',
                            color: '#475569',
                            fontVariantNumeric: 'tabular-nums',
                            display: 'flex',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                        }}
                    >
                        <span>
                            {isEn ? 'Min' : 'Mín'}: <strong style={{ color: '#0F172A' }}>{formatMetricValue(chartModel.minVal)}</strong>
                        </span>
                        <span>·</span>
                        <span>
                            {isEn ? 'Avg' : 'Prom'}: <strong style={{ color: '#065F46' }}>{formatMetricValue(chartModel.avgVal)}</strong>
                        </span>
                        <span>·</span>
                        <span>
                            {isEn ? 'Max' : 'Máx'}: <strong style={{ color: '#0F172A' }}>{formatMetricValue(chartModel.displayMaxVal)}</strong>
                        </span>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {hasOutlierOrBulk && (
                        <button
                            type="button"
                            onClick={() => setIsolateOutliers((v) => !v)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '0.35rem 0.65rem',
                                borderRadius: '8px',
                                border: isolateOutliers ? '1px solid #0D7A57' : '1px solid #FCD34D',
                                backgroundColor: isolateOutliers ? '#ECFDF5' : '#FFFBEB',
                                color: isolateOutliers ? '#065F46' : '#92400E',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            <AlertCircle size={13} />
                            {isolateOutliers
                                ? isEn
                                    ? 'Showing normal periods'
                                    : 'Viendo ritmo normal'
                                : isEn
                                  ? 'Isolate bulk peaks'
                                  : 'Aislar cargas masivas'}
                        </button>
                    )}

                    <div
                        style={{
                            display: 'inline-flex',
                            backgroundColor: '#F1F5F9',
                            padding: '3px',
                            borderRadius: '10px',
                            gap: '2px',
                        }}
                    >
                        {([
                            { id: 'cop', label: isEn ? 'Spend ($)' : 'Gasto ($)' },
                            { id: 'kg', label: isEn ? 'Volume (Kg)' : 'Volumen (Kg)' },
                            { id: 'avgPrice', label: '$/Kg' },
                        ] as const).map((tab) => {
                            const active = metricMode === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setMetricMode(tab.id)}
                                    style={{
                                        padding: '0.32rem 0.65rem',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: active ? '#FFFFFF' : 'transparent',
                                        color: active ? '#065F46' : '#475569',
                                        fontSize: '0.73rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        boxShadow: active ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
                                    }}
                                >
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            {chartModel.points.length > 0 ? (
                <div style={{ width: '100%', overflowX: 'auto', position: 'relative' }}>
                    {activePoint && (
                        <div
                            style={{
                                position: 'absolute',
                                top: '6px',
                                left: `${Math.max(14, Math.min(82, (activePoint.x / width) * 100))}%`,
                                transform:
                                    activePoint.x / width > 0.68
                                        ? 'translateX(-100%)'
                                        : activePoint.x / width < 0.25
                                          ? 'translateX(0%)'
                                          : 'translateX(-50%)',
                                backgroundColor: '#0F172A',
                                color: '#FFFFFF',
                                padding: '0.65rem 0.85rem',
                                borderRadius: '10px',
                                boxShadow: '0 10px 25px rgba(15, 23, 42, 0.22)',
                                zIndex: 30,
                                pointerEvents: 'none',
                                minWidth: '185px',
                                fontSize: '0.76rem',
                                fontVariantNumeric: 'tabular-nums',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.28rem',
                            }}
                        >
                            <div style={{ fontWeight: 800, color: '#6EE7B7', borderBottom: '1px solid rgba(255,255,255,0.12)', paddingBottom: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                <span>{activePoint.date}</span>
                                <span style={{ color: '#CBD5E1', fontWeight: 600, fontSize: '0.68rem' }}>
                                    {activePoint.ordersCount} {activePoint.ordersCount === 1 ? 'ped.' : 'peds.'}
                                </span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                <span style={{ color: '#CBD5E1' }}>{isEn ? 'Net spend' : 'Gasto neto'}:</span>
                                <strong>${formatB2BPrice(activePoint.cop)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                <span style={{ color: '#CBD5E1' }}>{isEn ? 'Volume' : 'Volumen'}:</span>
                                <strong>{Math.round(activePoint.kg).toLocaleString('es-CO')} Kg</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                <span style={{ color: '#CBD5E1' }}>{isEn ? 'Avg' : 'Promedio'}:</span>
                                <strong>${formatB2BPrice(activePoint.avgPricePerKg)} / Kg</strong>
                            </div>
                            {activePoint.hasBulkImport && (
                                <div style={{ marginTop: '2px', fontSize: '0.68rem', color: '#FCD34D', fontWeight: 700 }}>
                                    * {isEn ? 'Includes consolidated import' : 'Incluye carga masiva consolidada'}
                                </div>
                            )}
                        </div>
                    )}

                    <svg
                        viewBox={`0 0 ${width} ${height}`}
                        style={{ width: '100%', height: 'auto', minWidth: '540px', display: 'block' }}
                        onMouseLeave={() => setActiveHoverKey(null)}
                    >
                        <defs>
                            <linearGradient id="b2bBarGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#10B981" />
                                <stop offset="100%" stopColor="#047857" />
                            </linearGradient>
                            <linearGradient id="b2bAreaGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#0D7A57" stopOpacity="0.22" />
                                <stop offset="100%" stopColor="#0D7A57" stopOpacity="0.01" />
                            </linearGradient>
                        </defs>

                        {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
                            const y = paddingTop + chartHeight * ratio;
                            const tickVal = chartModel.maxVal * (1 - ratio);
                            return (
                                <g key={idx}>
                                    <line
                                        x1={paddingLeft}
                                        y1={y}
                                        x2={width - paddingRight}
                                        y2={y}
                                        stroke={ratio === 1 ? '#CBD5E1' : '#F1F5F9'}
                                        strokeWidth={1}
                                        strokeDasharray={ratio === 1 ? 'none' : '4,4'}
                                    />
                                    <text
                                        x={paddingLeft - 8}
                                        y={y + 3.5}
                                        textAnchor="end"
                                        style={{
                                            fontSize: '10.5px',
                                            fill: '#475569',
                                            fontWeight: 700,
                                            fontVariantNumeric: 'tabular-nums',
                                        }}
                                    >
                                        {formatYAxisTick(tickVal)}
                                    </text>
                                </g>
                            );
                        })}

                        {metricMode === 'avgPrice' && chartModel.points.length > 1 && (
                            <rect
                                x={paddingLeft}
                                y={chartModel.maxBandY}
                                width={chartWidth}
                                height={Math.max(2, chartModel.minY - chartModel.maxBandY)}
                                fill="rgba(13, 122, 87, 0.06)"
                                rx={4}
                            />
                        )}

                        <line
                            x1={paddingLeft}
                            y1={chartModel.avgY}
                            x2={width - paddingRight}
                            y2={chartModel.avgY}
                            stroke="#0D7A57"
                            strokeWidth={1.2}
                            strokeDasharray="5,4"
                            opacity={0.65}
                        />
                        <g>
                            <rect
                                x={width - paddingRight - 96}
                                y={Math.max(paddingTop, chartModel.avgY - 10)}
                                width={96}
                                height={18}
                                rx={9}
                                fill="#ECFDF5"
                                stroke="#A7F3D0"
                                strokeWidth={1}
                            />
                            <text
                                x={width - paddingRight - 48}
                                y={Math.max(paddingTop, chartModel.avgY - 10) + 12}
                                textAnchor="middle"
                                style={{
                                    fontSize: '9.5px',
                                    fontWeight: 800,
                                    fill: '#065F46',
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                {isEn ? 'Avg' : 'Prom'}: {formatYAxisTick(chartModel.avgVal)}
                            </text>
                        </g>

                        {activePoint && (
                            <line
                                x1={activePoint.x}
                                y1={paddingTop}
                                x2={activePoint.x}
                                y2={baselineY}
                                stroke="#94A3B8"
                                strokeWidth={1}
                                strokeDasharray="3,3"
                            />
                        )}

                        {metricMode === 'cop' ? (
                            chartModel.points.map((p) => {
                                const isHovered = activeHoverKey === p.key;
                                const dimmed = activeHoverKey !== null && !isHovered;
                                return (
                                    <g key={`bar-${p.key}`}>
                                        <path
                                            d={p.barPath}
                                            fill="url(#b2bBarGrad)"
                                            opacity={dimmed ? 0.42 : 0.96}
                                            stroke={isHovered ? '#065F46' : 'none'}
                                            strokeWidth={isHovered ? 1.5 : 0}
                                            style={{ transition: 'opacity 0.15s ease' }}
                                        />
                                        {p.hasBulkImport && (
                                            <circle cx={p.x} cy={Math.max(paddingTop + 4, p.y - 6)} r={3.2} fill="#D97706" />
                                        )}
                                    </g>
                                );
                            })
                        ) : (
                            <>
                                {metricMode === 'kg' && chartModel.areaPath && (
                                    <path d={chartModel.areaPath} fill="url(#b2bAreaGrad)" />
                                )}
                                {chartModel.points.length > 1 && (
                                    <path
                                        d={chartModel.linePath}
                                        fill="none"
                                        stroke="#0D7A57"
                                        strokeWidth={2.5}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                )}
                                {chartModel.points.map((p) => {
                                    const isHovered = activeHoverKey === p.key;
                                    return (
                                        <g key={`node-${p.key}`}>
                                            {isHovered && (
                                                <circle cx={p.x} cy={p.y} r={9} fill="#0D7A57" opacity={0.18} />
                                            )}
                                            <circle
                                                cx={p.x}
                                                cy={p.y}
                                                r={isHovered ? 5.5 : 4}
                                                fill="#FFFFFF"
                                                stroke={p.hasBulkImport ? '#D97706' : '#0D7A57'}
                                                strokeWidth={2.2}
                                            />
                                        </g>
                                    );
                                })}
                            </>
                        )}

                        {chartModel.points.map((p, idx) => {
                            const isHovered = activeHoverKey === p.key;
                            const showTick = chartModel.tickIndices.has(idx);
                            const sliceW = chartWidth / chartModel.points.length;
                            return (
                                <g
                                    key={`hit-${p.key}`}
                                    style={{ cursor: 'pointer' }}
                                    onMouseEnter={() => setActiveHoverKey(p.key)}
                                >
                                    <rect
                                        x={p.x - sliceW / 2}
                                        y={paddingTop}
                                        width={sliceW}
                                        height={chartHeight + 10}
                                        fill="transparent"
                                    />
                                    {showTick && (
                                        <text
                                            x={p.x}
                                            y={height - 10}
                                            textAnchor="middle"
                                            style={{
                                                fontSize: '10.5px',
                                                fill: isHovered ? '#0F172A' : '#475569',
                                                fontWeight: isHovered ? 800 : 600,
                                                fontVariantNumeric: 'tabular-nums',
                                            }}
                                        >
                                            {p.date}
                                        </text>
                                    )}
                                </g>
                            );
                        })}
                    </svg>
                </div>
            ) : (
                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                    <Layers size={24} color="#94A3B8" style={{ marginBottom: '0.5rem' }} />
                    <div>{isEn ? 'No dispatch series in selected filter.' : 'Sin serie de despachos en el filtro actual.'}</div>
                </div>
            )}
        </div>
    );

    if (showOnlyChart) return chartCard;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <B2BConsumptionKpiStrip locale={locale} consumptionKpis={consumptionKpis} />
            {chartCard}
        </div>
    );
}
