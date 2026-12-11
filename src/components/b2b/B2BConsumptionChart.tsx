'use client';

import React from 'react';
import { ShoppingCart, Package, Tag, BarChart3, Award, Calendar, Clock } from 'lucide-react';
import { B2BConsumptionKpis } from '@/lib/b2b/b2bDashboardTypes';

interface B2BConsumptionChartProps {
    locale: string;
    consumptionKpis: B2BConsumptionKpis;
    consumptionHistory: any[];
    activeHoverPoint: any | null;
    setActiveHoverPoint: (pt: any | null) => void;
}

export default function B2BConsumptionChart({
    locale,
    consumptionKpis,
    consumptionHistory,
    activeHoverPoint,
    setActiveHoverPoint,
}: B2BConsumptionChartProps) {
    const width = 850;
    const height = 230;
    const paddingLeft = 70;
    const paddingRight = 75;
    const paddingTop = 28;
    const paddingBottom = 38;

    const chartWidth = width - paddingLeft - paddingRight;
    const chartHeight = height - paddingTop - paddingBottom;

    const maxKg = Math.max(...consumptionHistory.map((d) => d.kg), 10);
    const maxCop = Math.max(...consumptionHistory.map((d) => d.cop), 10000);
    const barWidth = Math.min(34, (chartWidth / (consumptionHistory.length || 1)) * 0.4);

    const points = consumptionHistory.map((d, index) => {
        const step = chartWidth / (consumptionHistory.length || 1);
        const x = paddingLeft + (index + 0.5) * step;
        const barHeight = (d.cop / maxCop) * chartHeight;
        const yBar = paddingTop + chartHeight - barHeight;
        const yKg = paddingTop + chartHeight - (d.kg / maxKg) * chartHeight;
        const pricePerKg = d.kg > 0 ? d.cop / d.kg : 0;
        return { x, yBar, barHeight, yKg, kg: d.kg, cop: d.cop, date: d.date, pricePerKg };
    });

    const pointsKgStr = points.map((p) => `${p.x},${p.yKg}`).join(' ');

    const formatCompactCOP = (val: number) => {
        if (val >= 1000000) {
            const mVal = (val / 1000000).toFixed(1).replace('.', ',');
            return '$' + (mVal.endsWith(',0') ? mVal.slice(0, -2) : mVal) + 'M';
        } else if (val >= 1000) {
            return '$' + Math.round(val / 1000) + ' mil';
        }
        return '$' + Math.round(val);
    };

    return (
        <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem', marginBottom: '2.5rem' }}>
                <div style={{ backgroundColor: '#F8FAFC', padding: '1.25rem 1.5rem', borderRadius: '16px', border: '1px solid #E2E8F0', position: 'relative', overflow: 'hidden' }}>
                    <div style={{ position: 'absolute', right: '-10px', top: '-10px', opacity: 0.08, color: 'var(--primary)' }}>
                        <ShoppingCart size={90} />
                    </div>
                    <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {locale === 'en' ? 'Total Spent' : 'Total Gasto (COP)'}
                    </p>
                    <h3 style={{ margin: '0.4rem 0 0', fontSize: '1.6rem', fontWeight: '900', color: 'var(--primary)', fontFamily: 'var(--font-outfit), sans-serif' }}>
                        ${Math.round(consumptionKpis.totalCop).toLocaleString(locale === 'en' ? 'en-US' : 'es-CO')}
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600', marginTop: '4px', display: 'block' }}>
                        Pedidos del cliente activo
                    </span>
                </div>

                <div style={{ backgroundColor: '#EFF6FF', padding: '1.25rem 1.5rem', borderRadius: '16px', border: '1px solid #BFDBFE', position: 'relative', overflow: 'hidden' }}>
                    <div style={{ position: 'absolute', right: '-10px', top: '-10px', opacity: 0.1, color: '#1E40AF' }}>
                        <Package size={90} />
                    </div>
                    <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: '800', color: '#1E40AF', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {locale === 'en' ? 'Total Volume' : 'Volumen Total'}
                    </p>
                    <h3 style={{ margin: '0.4rem 0 0', fontSize: '1.6rem', fontWeight: '900', color: '#1D4ED8', fontFamily: 'var(--font-outfit), sans-serif' }}>
                        {Math.round(consumptionKpis.totalKg).toLocaleString(locale === 'en' ? 'en-US' : 'es-CO')} Kg
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#3B82F6', fontWeight: '700', marginTop: '4px', display: 'block' }}>
                        Peso total abastecido
                    </span>
                </div>

                <div style={{ backgroundColor: '#ECFDF5', padding: '1.25rem 1.5rem', borderRadius: '16px', border: '1.5px solid #6EE7B7', position: 'relative', overflow: 'hidden' }}>
                    <div style={{ position: 'absolute', right: '-10px', top: '-10px', opacity: 0.12, color: '#047857' }}>
                        <Tag size={90} />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: '800', color: '#047857', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            {locale === 'en' ? 'Agreement Savings' : 'Ahorro por Convenio'}
                        </p>
                        <span style={{ backgroundColor: '#10B981', color: 'white', fontSize: '0.62rem', fontWeight: '900', padding: '1px 6px', borderRadius: '8px' }}>
                            GARANTIZADO
                        </span>
                    </div>
                    <h3 style={{ margin: '0.4rem 0 0', fontSize: '1.6rem', fontWeight: '900', color: '#047857', fontFamily: 'var(--font-outfit), sans-serif' }}>
                        ${Math.round(consumptionKpis.totalSavingsCop).toLocaleString(locale === 'en' ? 'en-US' : 'es-CO')}
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#065F46', fontWeight: '700', marginTop: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Award size={12} /> Descuento vs precio base general
                    </span>
                </div>

                <div style={{ backgroundColor: '#FFFBEB', padding: '1.25rem 1.5rem', borderRadius: '16px', border: '1px solid #FDE68A', position: 'relative', overflow: 'hidden' }}>
                    <div style={{ position: 'absolute', right: '-10px', top: '-10px', opacity: 0.1, color: '#B45309' }}>
                        <BarChart3 size={90} />
                    </div>
                    <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: '800', color: '#B45309', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {locale === 'en' ? 'Avg. Price / Kg' : 'Precio Promedio / Kg'}
                    </p>
                    <h3 style={{ margin: '0.4rem 0 0', fontSize: '1.6rem', fontWeight: '900', color: '#D97706', fontFamily: 'var(--font-outfit), sans-serif' }}>
                        ${Math.round(consumptionKpis.avgPrice).toLocaleString(locale === 'en' ? 'en-US' : 'es-CO')}
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#92400E', fontWeight: '600', marginTop: '4px', display: 'block' }}>
                        Eficiencia de compra promedio
                    </span>
                </div>
            </div>

            {consumptionHistory.length > 0 && (
                <div
                    style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: 'var(--radius-lg)',
                        padding: '1.75rem',
                        border: '1px solid var(--border)',
                        boxShadow: '0 4px 20px -5px rgba(0,0,0,0.04)',
                        marginBottom: '2.5rem',
                    }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-main)', fontFamily: 'var(--font-outfit), sans-serif' }}>
                                {locale === 'en' ? 'Invoicing ($ COP) & Volume (Kg) Efficiency' : 'Inversión por Despacho ($ COP) vs Volumen Suministrado (Kg)'}
                            </h3>
                            <p style={{ margin: '2px 0 0', fontSize: '0.78rem', color: '#64748B', fontWeight: '500' }}>
                                Analiza la relación entre el presupuesto ejecutado (Barras) y la masa de alimento abastecida (Línea de tendencia).
                            </p>
                        </div>
                        <div style={{ display: 'flex', gap: '1.25rem', fontSize: '0.75rem', fontWeight: '800', backgroundColor: '#F8FAFC', padding: '6px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <div style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'linear-gradient(180deg, #10B981 0%, #047857 100%)' }}></div>
                                <span style={{ color: '#047857' }}>{locale === 'en' ? 'Spent ($ COP)' : 'Gasto por Pedido ($ COP)'}</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <div style={{ width: '12px', height: '3px', backgroundColor: '#2563EB', borderRadius: '2px' }}></div>
                                <span style={{ color: '#2563EB' }}>{locale === 'en' ? 'Volume (Kg)' : 'Tendencia Volumen (Kg)'}</span>
                            </div>
                        </div>
                    </div>

                    <div style={{ width: '100%', overflowX: 'auto', position: 'relative' }}>
                        {activeHoverPoint && (
                            <div
                                style={{
                                    position: 'absolute',
                                    top: '12px',
                                    left: `${Math.max(18, Math.min(82, (activeHoverPoint.x / width) * 100))}%`,
                                    transform: 'translateX(-50%)',
                                    backgroundColor: 'rgba(255, 255, 255, 0.45)',
                                    backdropFilter: 'blur(20px)',
                                    WebkitBackdropFilter: 'blur(20px)',
                                    color: '#0F172A',
                                    padding: '0.75rem 1rem',
                                    borderRadius: '14px',
                                    boxShadow: '0 10px 30px 0 rgba(31, 38, 135, 0.12)',
                                    zIndex: 40,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.4rem',
                                    fontSize: '0.8rem',
                                    pointerEvents: 'none',
                                    border: '1px solid rgba(255, 255, 255, 0.85)',
                                    transition: 'left 0.18s ease-out',
                                    minWidth: '195px',
                                }}
                            >
                                <div style={{ fontWeight: '800', color: '#047857', borderBottom: '1px solid rgba(0,0,0,0.06)', paddingBottom: '0.3rem', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <Calendar size={13} /> Despacho: {activeHoverPoint.date}
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                    <span style={{ color: '#64748B' }}>Inversión:</span>
                                    <strong style={{ color: '#047857' }}>${Math.round(activeHoverPoint.cop).toLocaleString('es-CO')}</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                    <span style={{ color: '#64748B' }}>Masa:</span>
                                    <strong style={{ color: '#2563EB' }}>{Math.round(activeHoverPoint.kg).toLocaleString('es-CO')} Kg</strong>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                                    <span style={{ color: '#64748B' }}>Promedio:</span>
                                    <strong style={{ color: '#0F172A' }}>${Math.round(activeHoverPoint.pricePerKg).toLocaleString('es-CO')} / Kg</strong>
                                </div>
                            </div>
                        )}

                        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', minWidth: '650px', display: 'block' }}>
                            <defs>
                                <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#10B981" stopOpacity="0.9" />
                                    <stop offset="100%" stopColor="#047857" stopOpacity="0.95" />
                                </linearGradient>
                            </defs>

                            {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
                                const y = paddingTop + chartHeight * ratio;
                                return (
                                    <g key={i}>
                                        <line
                                            x1={paddingLeft}
                                            y1={y}
                                            x2={width - paddingRight}
                                            y2={y}
                                            stroke="#F1F5F9"
                                            strokeWidth={1}
                                            strokeDasharray={i === 4 ? 'none' : '4,4'}
                                        />
                                        <text x={paddingLeft - 10} y={y + 3.5} textAnchor="end" style={{ fontSize: '9px', fill: '#047857', fontWeight: '700', fontFamily: 'Inter, sans-serif' }}>
                                            {formatCompactCOP(maxCop - maxCop * ratio)}
                                        </text>
                                        <text x={width - paddingRight + 10} y={y + 3.5} textAnchor="start" style={{ fontSize: '9px', fill: '#2563EB', fontWeight: '700', fontFamily: 'Inter, sans-serif' }}>
                                            {Math.round(maxKg - maxKg * ratio).toLocaleString('es-CO')} Kg
                                        </text>
                                    </g>
                                );
                            })}

                            {points.map((p, index) => {
                                const isHovered = activeHoverPoint?.date === p.date;
                                return (
                                    <g key={`bar-${index}`}>
                                        <rect
                                            x={p.x - barWidth / 2}
                                            y={p.yBar}
                                            width={barWidth}
                                            height={Math.max(4, p.barHeight)}
                                            rx={4}
                                            fill="url(#barGradient)"
                                            opacity={isHovered ? 1 : 0.88}
                                            stroke={isHovered ? '#047857' : 'none'}
                                            strokeWidth={isHovered ? 2 : 0}
                                            style={{ transition: 'all 0.2s', cursor: 'pointer' }}
                                            onMouseEnter={() => setActiveHoverPoint(p)}
                                            onMouseLeave={() => setActiveHoverPoint(null)}
                                        />
                                    </g>
                                );
                            })}

                            {points.length > 1 && (
                                <polyline fill="none" stroke="#2563EB" strokeWidth={2.5} points={pointsKgStr} strokeLinecap="round" strokeLinejoin="round" />
                            )}

                            {points.map((p, index) => {
                                const isHovered = activeHoverPoint?.date === p.date;
                                return (
                                    <g key={`point-${index}`} style={{ cursor: 'pointer' }} onMouseEnter={() => setActiveHoverPoint(p)} onMouseLeave={() => setActiveHoverPoint(null)}>
                                        {isHovered && <circle cx={p.x} cy={p.yKg} r={9} fill="#3B82F6" opacity={0.25} />}
                                        <circle cx={p.x} cy={p.yKg} r={isHovered ? 6 : 4.5} fill="#2563EB" stroke="white" strokeWidth={2} />
                                        <rect x={p.x - chartWidth / points.length / 2} y={paddingTop} width={chartWidth / points.length} height={chartHeight} fill="transparent" style={{ cursor: 'pointer' }} />
                                        <text x={p.x} y={height - 8} textAnchor="middle" style={{ fontSize: '9.5px', fill: isHovered ? '#0F172A' : '#475569', fontWeight: isHovered ? '800' : '600', fontFamily: 'Inter, sans-serif' }}>
                                            {p.date}
                                        </text>
                                    </g>
                                );
                            })}
                        </svg>
                    </div>

                    <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid #F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#ECFDF5', color: '#047857', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold' }}>
                                <BarChart3 size={16} />
                            </div>
                            <div>
                                <div style={{ fontSize: '0.8rem', fontWeight: '800', color: '#0F172A' }}>Análisis de Eficiencia de Compra</div>
                                <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                                    El costo promedio general ponderado es de <strong style={{ color: '#047857' }}>${Math.round(consumptionKpis.avgPrice).toLocaleString('es-CO')} / Kg</strong> en los últimos despachos.
                                </div>
                            </div>
                        </div>

                        <div style={{ fontSize: '0.75rem', backgroundColor: '#F8FAFC', padding: '6px 12px', borderRadius: '6px', border: '1px solid #E2E8F0', color: '#475569', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <Clock size={13} color="#2563EB" /> Ritmo de Compra: <span style={{ color: '#2563EB' }}>Cada 6.2 días</span>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
