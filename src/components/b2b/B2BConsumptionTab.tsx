'use client';

import React from 'react';
import { BarChart3, Smile } from 'lucide-react';
import { B2BConsumptionKpis } from '@/lib/b2b/b2bDashboardTypes';
import { B2BTab } from '@/hooks/useB2BDashboardData';
import B2BConsumptionChart from './B2BConsumptionChart';

interface B2BConsumptionTabProps {
    t: any;
    locale: string;
    consumptionTimeRange: '30days' | '3months' | 'all';
    setConsumptionTimeRange: (val: '30days' | '3months' | 'all') => void;
    isLoadingConsumption: boolean;
    consumptionData: any[];
    consumptionHistory: any[];
    consumptionKpis: B2BConsumptionKpis;
    activeHoverPoint: any | null;
    setActiveHoverPoint: (pt: any | null) => void;
    historicalOrders: any[];
    quickAddQuantities: Record<string, any>;
    setQuickAddQuantities: React.Dispatch<React.SetStateAction<Record<string, any>>>;
    handleQuickAdd: (product: any, qty: number) => void;
    setActiveTab: (tab: B2BTab) => void;
}

export default function B2BConsumptionTab({
    t,
    locale,
    consumptionTimeRange,
    setConsumptionTimeRange,
    isLoadingConsumption,
    consumptionData,
    consumptionHistory,
    consumptionKpis,
    activeHoverPoint,
    setActiveHoverPoint,
    historicalOrders,
    quickAddQuantities,
    setQuickAddQuantities,
    handleQuickAdd,
    setActiveTab,
}: B2BConsumptionTabProps) {
    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '2.5rem',
                boxShadow: 'var(--shadow-lg)',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '2.5rem' }}>
                <div>
                    <h2
                        style={{
                            fontFamily: 'var(--font-outfit), sans-serif',
                            fontWeight: 900,
                            fontSize: '1.5rem',
                            margin: 0,
                            color: 'var(--text-main)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                        }}
                    >
                        <BarChart3 size={28} color="var(--primary)" strokeWidth={2.5} /> {t.b2b.dashboard.consumptionTitle}
                    </h2>
                    <p style={{ color: 'var(--text-muted)', margin: '0.4rem 0 0', fontSize: '0.95rem', fontWeight: '500' }}>
                        {t.b2b.dashboard.consumptionDesc}
                    </p>
                </div>

                <div style={{ display: 'flex', backgroundColor: '#F1F5F9', padding: '4px', borderRadius: 'var(--radius-md)', gap: '2px' }}>
                    {([
                        { id: '30days', labelEn: 'Last 30 Days', labelEs: 'Últimos 30 días' },
                        { id: '3months', labelEn: 'Last 3 Months', labelEs: 'Últimos 3 meses' },
                        { id: 'all', labelEn: 'All Time History', labelEs: 'Histórico Completo' },
                    ] as const).map((range) => (
                        <button
                            key={range.id}
                            onClick={() => setConsumptionTimeRange(range.id)}
                            style={{
                                padding: '0.5rem 0.85rem',
                                borderRadius: 'var(--radius-sm)',
                                fontSize: '0.78rem',
                                fontWeight: '800',
                                border: 'none',
                                backgroundColor: consumptionTimeRange === range.id ? 'white' : 'transparent',
                                color: consumptionTimeRange === range.id ? 'var(--primary)' : 'var(--text-muted)',
                                cursor: 'pointer',
                                fontFamily: 'var(--font-outfit), sans-serif',
                                boxShadow: consumptionTimeRange === range.id ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                transition: 'all 0.2s',
                            }}
                        >
                            {locale === 'en' ? range.labelEn : range.labelEs}
                        </button>
                    ))}
                </div>
            </div>

            {isLoadingConsumption ? (
                <div style={{ padding: '4rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.5rem' }}></div>
                    <p style={{ color: 'var(--text-muted)', fontWeight: '600' }}>{t.b2b.dashboard.calculating}</p>
                </div>
            ) : consumptionData.length > 0 || consumptionKpis.totalCop > 0 ? (
                <>
                    <B2BConsumptionChart
                        locale={locale}
                        consumptionKpis={consumptionKpis}
                        consumptionHistory={consumptionHistory}
                        activeHoverPoint={activeHoverPoint}
                        setActiveHoverPoint={setActiveHoverPoint}
                    />

                    <div style={{ marginTop: '2.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
                            <div>
                                <h3
                                    style={{
                                        margin: 0,
                                        fontSize: '1.05rem',
                                        fontWeight: '800',
                                        color: 'var(--text-main)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        fontFamily: 'var(--font-outfit), sans-serif',
                                    }}
                                >
                                    <Smile size={20} color="var(--primary)" strokeWidth={2.5} />{' '}
                                    {locale === 'en' ? 'Frequently Consumed Products' : 'Productos Más Consumidos'}
                                </h3>
                                <p style={{ margin: '0.2rem 0 0', fontSize: '0.78rem', color: '#64748B' }}>
                                    Ranking de insumos recurrentes con opción de re-pedido en 1 clic hacia tu carrito.
                                </p>
                            </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                            {consumptionData.map((item, index) => {
                                const rawQty = quickAddQuantities[item.id] !== undefined ? String(quickAddQuantities[item.id]) : '1';
                                return (
                                    <div
                                        key={item.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            backgroundColor: '#FFFFFF',
                                            borderRadius: '12px',
                                            padding: '0.85rem 1.25rem',
                                            border: '1px solid #E2E8F0',
                                            boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
                                            flexWrap: 'wrap',
                                            gap: '1rem',
                                            transition: 'all 0.15s ease-in-out',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flex: 1.2, minWidth: '240px' }}>
                                            <div
                                                style={{
                                                    width: '26px',
                                                    height: '26px',
                                                    borderRadius: '50%',
                                                    backgroundColor: index === 0 ? '#FEF3C7' : index === 1 ? '#F1F5F9' : index === 2 ? '#E0F2FE' : '#F8FAFC',
                                                    color: index === 0 ? '#B45309' : index === 1 ? '#475569' : index === 2 ? '#0369A1' : '#64748B',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    fontSize: '0.8rem',
                                                    fontWeight: '900',
                                                    border: '1px solid rgba(0,0,0,0.06)',
                                                }}
                                            >
                                                {index + 1}
                                            </div>
                                            <div style={{ width: '42px', height: '42px', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', flexShrink: 0 }}>
                                                {item.image && <img src={item.image} alt={item.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                                            </div>
                                            <div>
                                                <h4 style={{ margin: 0, fontSize: '0.88rem', fontWeight: '800', color: '#0F172A', letterSpacing: '-0.01em' }}>{item.name}</h4>
                                                <div style={{ fontSize: '0.75rem', color: '#64748B', marginTop: '0.15rem' }}>
                                                    Acumulado: <strong style={{ color: '#047857', fontWeight: '800' }}>{Math.round(item.totalQuantity).toLocaleString('es-CO')} {item.unit}</strong>
                                                </div>
                                            </div>
                                        </div>

                                        <div style={{ flex: 1, minWidth: '160px', padding: '0 0.5rem' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.3rem', fontSize: '0.72rem', color: '#64748B', fontWeight: '600' }}>
                                                <span>{t.b2b.dashboard.frequency}</span>
                                                <strong style={{ color: '#0F172A' }}>{item.ordersCount} {t.b2b.dashboard.ordersLabel}</strong>
                                            </div>
                                            <div style={{ height: '5px', backgroundColor: '#F1F5F9', borderRadius: '3px', overflow: 'hidden' }}>
                                                <div
                                                    style={{
                                                        width: `${Math.min(100, (item.ordersCount / (historicalOrders.length || 1)) * 100)}%`,
                                                        height: '100%',
                                                        backgroundColor: '#10B981',
                                                    }}
                                                ></div>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #E2E8F0', borderRadius: '8px', backgroundColor: '#F8FAFC', overflow: 'hidden' }}>
                                                <button
                                                    onClick={() => {
                                                        const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                        const next = Math.max(0.5, Math.round((num - 1) * 10) / 10);
                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: String(next).replace('.', ',') }));
                                                    }}
                                                    style={{ border: 'none', background: 'none', padding: '0.3rem 0.55rem', fontWeight: '900', cursor: 'pointer', color: '#64748B', fontSize: '0.85rem' }}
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
                                                    onBlur={() => {
                                                        const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: String(num).replace('.', ',') }));
                                                    }}
                                                    style={{ width: '48px', border: 'none', textAlign: 'center', fontSize: '0.82rem', fontWeight: '800', color: '#0F172A', outline: 'none', backgroundColor: 'transparent' }}
                                                />
                                                <button
                                                    onClick={() => {
                                                        const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                        const next = Math.round((num + 1) * 10) / 10;
                                                        setQuickAddQuantities((prev) => ({ ...prev, [item.id]: String(next).replace('.', ',') }));
                                                    }}
                                                    style={{ border: 'none', background: 'none', padding: '0.3rem 0.55rem', fontWeight: '900', cursor: 'pointer', color: '#64748B', fontSize: '0.85rem' }}
                                                >
                                                    +
                                                </button>
                                            </div>

                                            <button
                                                onClick={() => {
                                                    const numericQty = parseFloat(rawQty.replace(',', '.')) || 1;
                                                    handleQuickAdd(item.product, numericQty);
                                                }}
                                                style={{
                                                    padding: '0.45rem 0.9rem',
                                                    backgroundColor: '#047857',
                                                    color: 'white',
                                                    borderRadius: '8px',
                                                    border: 'none',
                                                    fontSize: '0.78rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    boxShadow: '0 2px 4px rgba(4, 120, 87, 0.15)',
                                                    transition: 'background-color 0.15s',
                                                }}
                                            >
                                                {locale === 'en' ? '+ Add to order' : '+ Agregar al pedido'}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </>
            ) : (
                <div style={{ padding: '4rem 2rem', textAlign: 'center', backgroundColor: '#F9FAFB', borderRadius: 'var(--radius-lg)' }}>
                    <div style={{ backgroundColor: '#F1F5F9', width: '64px', height: '64px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem' }}>
                        <BarChart3 size={32} color="#94A3B8" />
                    </div>
                    <h3 style={{ margin: 0, color: 'var(--text-main)', fontSize: '1.1rem', fontWeight: '800' }}>{t.b2b.dashboard.noConsumption}</h3>
                    <p style={{ color: 'var(--text-muted)', margin: '0.5rem 0 1.5rem', fontWeight: '500' }}>{t.b2b.dashboard.noConsumptionDesc}</p>
                    <button onClick={() => setActiveTab('order')} className="btn btn-primary">
                        {t.b2b.dashboard.makeOrder}
                    </button>
                </div>
            )}
        </div>
    );
}
