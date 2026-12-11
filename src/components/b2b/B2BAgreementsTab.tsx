'use client';

import React from 'react';
import Link from 'next/link';
import { Rocket, Search, Eye, Tag, Calendar, Package } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import { formatB2BPrice } from '@/lib/b2b/b2bDashboardTypes';

interface B2BAgreementsTabProps {
    t: any;
    agreements: any[];
    isLoadingAgreements: boolean;
    agreementSearchTerm: string;
    setAgreementSearchTerm: (val: string) => void;
    quickAddQuantities: Record<string, any>;
    setQuickAddQuantities: React.Dispatch<React.SetStateAction<Record<string, any>>>;
    handleQuickAdd: (product: any, qty: number) => void;
}

export default function B2BAgreementsTab({
    t,
    agreements,
    isLoadingAgreements,
    agreementSearchTerm,
    setAgreementSearchTerm,
    quickAddQuantities,
    setQuickAddQuantities,
    handleQuickAdd,
}: B2BAgreementsTabProps) {
    return (
        <div
            className="b2b-responsive-card"
            style={{
                backgroundColor: 'white',
                borderRadius: 'var(--radius-lg)',
                padding: '2rem',
                boxShadow: 'var(--shadow-lg)',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '2rem' }}>
                <div>
                    <h2
                        style={{
                            margin: 0,
                            fontSize: '1.5rem',
                            fontWeight: '900',
                            fontFamily: 'var(--font-outfit), sans-serif',
                            color: 'var(--text-main)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                        }}
                    >
                        <Rocket size={26} color="var(--primary)" /> {t.b2b.dashboard.agreementsTitle}
                    </h2>
                    <p style={{ color: 'var(--text-muted)', margin: '0.3rem 0 0', fontSize: '0.9rem', fontWeight: '500' }}>
                        Precios fijos preferenciales negociados bajo convenio institucional para el cliente activo.
                    </p>
                </div>

                {agreements.length > 0 && (
                    <div style={{ position: 'relative', minWidth: '240px' }}>
                        <div style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--primary)', display: 'flex' }}>
                            <Search size={14} strokeWidth={2} />
                        </div>
                        <input
                            type="text"
                            placeholder="Buscar en insumos del convenio..."
                            value={agreementSearchTerm}
                            onChange={(e) => setAgreementSearchTerm(e.target.value)}
                            style={{
                                width: '100%',
                                padding: '0.45rem 1rem 0.45rem 2rem',
                                borderRadius: THEME.radius.md,
                                border: '1px solid #CBD5E1',
                                fontSize: '0.82rem',
                                fontWeight: '600',
                                outline: 'none',
                                backgroundColor: '#F8FAFC',
                            }}
                        />
                    </div>
                )}
            </div>

            {isLoadingAgreements ? (
                <div style={{ padding: '4rem', textAlign: 'center' }}>
                    <div className="spinner" style={{ margin: '0 auto 1.5rem' }}></div>
                    <p style={{ color: 'var(--text-muted)', fontWeight: '600' }}>{t.b2b.dashboard.loadingAgreements}</p>
                </div>
            ) : agreements.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                    {agreements.map((agreement) => {
                        const items: any[] = agreement.quote_items || [];
                        const filteredAgreementItems = items.filter((it) => {
                            const p = Array.isArray(it.products) ? it.products[0] : it.products;
                            if (p && p.is_active === false) return false;
                            if (!agreementSearchTerm) return true;
                            const search = agreementSearchTerm.toLowerCase();
                            const name = (it.product_name || p?.name || '').toLowerCase();
                            const sku = (p?.sku || '').toLowerCase();
                            const accId = String(p?.accounting_id ?? '').toLowerCase();
                            return name.includes(search) || sku.includes(search) || accId.includes(search.replace(/^#/, ''));
                        });

                        const validDateStr = agreement.valid_until
                            ? formatBogotaDate(agreement.valid_until, undefined, 'Renovación Automática')
                            : 'Renovación Automática';

                        return (
                            <div
                                key={agreement.id}
                                style={{
                                    border: '1px solid #E2E8F0',
                                    borderRadius: '20px',
                                    overflow: 'hidden',
                                    backgroundColor: '#FFFFFF',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.03)',
                                }}
                            >
                                <div
                                    style={{
                                        backgroundColor: '#F8FAFC',
                                        padding: '1.5rem',
                                        borderBottom: '1px solid #E2E8F0',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        flexWrap: 'wrap',
                                        gap: '1rem',
                                    }}
                                >
                                    <div style={{ display: 'flex', gap: '1.25rem', alignItems: 'center' }}>
                                        <div
                                            style={{
                                                width: '56px',
                                                height: '56px',
                                                backgroundColor: '#ECFDF5',
                                                borderRadius: '16px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: 'var(--primary)',
                                                border: '1px solid #A7F3D0',
                                            }}
                                        >
                                            <Rocket size={28} />
                                        </div>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                                                <span
                                                    style={{
                                                        padding: '3px 10px',
                                                        borderRadius: '12px',
                                                        backgroundColor: '#D1FAE5',
                                                        color: '#065F46',
                                                        fontSize: '0.72rem',
                                                        fontWeight: '900',
                                                        textTransform: 'uppercase',
                                                        letterSpacing: '0.05em',
                                                    }}
                                                >
                                                    ACUERDO VIGENTE Y ACTIVO
                                                </span>
                                                <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '700', fontFamily: 'monospace' }}>
                                                    Ref: #ACU-{agreement.quote_number || agreement.id.substring(0, 6)}
                                                </span>
                                            </div>
                                            <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '900', color: 'var(--text-main)' }}>
                                                {agreement.model_snapshot_name || agreement.pricing_models?.name || 'Acuerdo Comercial Institucional - FruFresco'}
                                            </h3>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1.25rem', marginTop: '6px', fontSize: '0.82rem', color: '#64748B', fontWeight: '600' }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <Calendar size={13} /> Vigencia: <strong>{validDateStr}</strong>
                                                </span>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <Package size={13} /> Portafolio en convenio: <strong style={{ color: 'var(--primary)' }}>{items.length} Insumos</strong>
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    <div>
                                        <Link href={`/b2b/agreements/${agreement.id}/print`} target="_blank" style={{ textDecoration: 'none' }}>
                                            <button
                                                className="btn-premium"
                                                style={{
                                                    padding: '0.65rem 1.25rem',
                                                    borderRadius: THEME.radius.md,
                                                    backgroundColor: 'var(--primary)',
                                                    color: 'white',
                                                    fontWeight: '800',
                                                    fontSize: '0.85rem',
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '8px',
                                                    border: 'none',
                                                    boxShadow: '0 4px 10px rgba(13, 122, 87, 0.2)',
                                                }}
                                            >
                                                <Eye size={16} /> Ver / Descargar Documento Formal
                                            </button>
                                        </Link>
                                    </div>
                                </div>

                                <div style={{ padding: '1.5rem' }}>
                                    <h4 style={{ margin: '0 0 1rem', fontSize: '0.95rem', fontWeight: '800', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Tag size={16} color="var(--primary)" /> Insumos Incluidos en el Convenio Institucional ({filteredAgreementItems.length})
                                    </h4>

                                    {filteredAgreementItems.length > 0 ? (
                                        <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: '12px', backgroundColor: '#FFFFFF' }}>
                                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                                                <thead>
                                                    <tr style={{ backgroundColor: '#F8FAFC', color: '#475569', textAlign: 'left', fontWeight: '800', textTransform: 'uppercase', fontSize: '0.72rem', letterSpacing: '0.04em', borderBottom: '1px solid #E2E8F0' }}>
                                                        <th style={{ padding: '0.75rem 1rem' }}>#</th>
                                                        <th style={{ padding: '0.75rem 1rem' }}>Insumo / Producto</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Unidad</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Precio Lista Base</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Precio Pactado Convenio</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Descuento / Beneficio</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Acción de Re-Pedido</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {filteredAgreementItems.map((item: any, idx: number) => {
                                                        const p = Array.isArray(item.products) ? item.products[0] : item.products;
                                                        const name = item.product_name || p?.name || 'Producto';
                                                        const unit = p?.unit_of_measure || 'Kg';
                                                        const basePrice = 0;
                                                        const uPrice = Number(item.unit_price || 0);
                                                        const savings = basePrice > uPrice ? basePrice - uPrice : 0;
                                                        const savingsPct = basePrice > 0 && savings > 0 ? ((savings / basePrice) * 100).toFixed(1) : 0;
                                                        const itemKey = `agr_${agreement.id}_${item.id || idx}`;
                                                        const rawQty = quickAddQuantities[itemKey] !== undefined ? String(quickAddQuantities[itemKey]) : '1';

                                                        return (
                                                            <tr key={itemKey} style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC' }}>
                                                                <td style={{ padding: '0.75rem 1rem', color: '#64748B', fontWeight: '700' }}>{idx + 1}</td>
                                                                <td style={{ padding: '0.75rem 1rem', color: '#0F172A', fontWeight: '800' }}>{name}</td>
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'center', color: '#475569', fontWeight: '600' }}>{unit}</td>
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', color: '#94A3B8', textDecoration: basePrice > uPrice ? 'line-through' : 'none', fontWeight: '600' }}>
                                                                    {basePrice > 0 ? `$${formatB2BPrice(basePrice)}` : '-'}
                                                                </td>
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', color: '#047857', fontWeight: '900', fontSize: '0.92rem' }}>
                                                                    ${formatB2BPrice(uPrice)} <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600' }}>/ {unit}</span>
                                                                </td>
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>
                                                                    {savings > 0 ? (
                                                                        <span style={{ backgroundColor: '#D1FAE5', color: '#065F46', fontWeight: '800', fontSize: '0.75rem', padding: '3px 8px', borderRadius: '6px', display: 'inline-block' }}>
                                                                            -${formatB2BPrice(savings)} ({savingsPct}%)
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ color: '#94A3B8', fontSize: '0.75rem' }}>Tarifa Especial</span>
                                                                    )}
                                                                </td>
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>
                                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #CBD5E1', borderRadius: '6px', backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
                                                                            <button
                                                                                onClick={() => {
                                                                                    const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                                    const next = Math.max(0.5, Math.round((num - 1) * 10) / 10);
                                                                                    setQuickAddQuantities((prev) => ({ ...prev, [itemKey]: String(next).replace('.', ',') }));
                                                                                }}
                                                                                style={{ border: 'none', background: 'none', padding: '0.25rem 0.45rem', fontWeight: '900', cursor: 'pointer', color: '#64748B', fontSize: '0.8rem' }}
                                                                            >
                                                                                -
                                                                            </button>
                                                                            <input
                                                                                type="text"
                                                                                inputMode="decimal"
                                                                                value={rawQty}
                                                                                onChange={(e) => {
                                                                                    const val = e.target.value.replace(/[^0-9.,]/g, '').replace('.', ',');
                                                                                    setQuickAddQuantities((prev) => ({ ...prev, [itemKey]: val }));
                                                                                }}
                                                                                onBlur={() => {
                                                                                    const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                                    setQuickAddQuantities((prev) => ({ ...prev, [itemKey]: String(num).replace('.', ',') }));
                                                                                }}
                                                                                style={{ width: '42px', border: 'none', textAlign: 'center', fontSize: '0.8rem', fontWeight: '800', color: '#0F172A', outline: 'none', backgroundColor: 'transparent' }}
                                                                            />
                                                                            <button
                                                                                onClick={() => {
                                                                                    const num = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                                    const next = Math.round((num + 1) * 10) / 10;
                                                                                    setQuickAddQuantities((prev) => ({ ...prev, [itemKey]: String(next).replace('.', ',') }));
                                                                                }}
                                                                                style={{ border: 'none', background: 'none', padding: '0.25rem 0.45rem', fontWeight: '900', cursor: 'pointer', color: '#64748B', fontSize: '0.8rem' }}
                                                                            >
                                                                                +
                                                                            </button>
                                                                        </div>

                                                                        <button
                                                                            onClick={() => {
                                                                                const numericQty = parseFloat(rawQty.replace(',', '.')) || 1;
                                                                                handleQuickAdd(p || { id: item.product_id, name, unit_of_measure: unit }, numericQty);
                                                                            }}
                                                                            style={{
                                                                                padding: '0.35rem 0.75rem',
                                                                                borderRadius: '6px',
                                                                                border: 'none',
                                                                                backgroundColor: '#047857',
                                                                                color: 'white',
                                                                                fontWeight: '800',
                                                                                fontSize: '0.78rem',
                                                                                cursor: 'pointer',
                                                                                boxShadow: '0 2px 4px rgba(4, 120, 87, 0.15)',
                                                                            }}
                                                                        >
                                                                            + Pedir
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    ) : (
                                        <p style={{ color: '#64748B', fontSize: '0.85rem', margin: 0 }}>No se encontraron insumos que coincidan con la búsqueda.</p>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div
                    style={{
                        backgroundColor: '#F8FAFC',
                        borderRadius: '24px',
                        padding: '3rem 2rem',
                        border: '1px solid #E2E8F0',
                        textAlign: 'center',
                        maxWidth: '800px',
                        margin: '0 auto',
                    }}
                >
                    <div
                        style={{
                            width: '72px',
                            height: '72px',
                            borderRadius: '50%',
                            backgroundColor: '#ECFDF5',
                            color: 'var(--primary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1.5rem',
                            border: '1px solid #A7F3D0',
                            boxShadow: '0 8px 16px rgba(13, 122, 87, 0.1)',
                        }}
                    >
                        <Rocket size={36} strokeWidth={2} />
                    </div>

                    <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: '900', color: '#0F172A', fontFamily: 'var(--font-outfit), sans-serif' }}>
                        Potencia el Abastecimiento Institucional de tu Negocio
                    </h3>

                    <p style={{ color: '#64748B', fontSize: '0.95rem', margin: '0.75rem 0 2rem', fontWeight: '500', lineHeight: 1.5 }}>
                        Actualmente el cliente activo no registra un <strong>Acuerdo Comercial Institucional</strong> activo. Solicita tu acuerdo con FruFresco y desbloquea los siguientes beneficios exclusivos:
                    </p>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem', textAlign: 'left', marginBottom: '2.5rem' }}>
                        <div style={{ backgroundColor: 'white', padding: '1rem 1.25rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontWeight: '800', color: 'var(--primary)', fontSize: '0.9rem', marginBottom: '4px' }}>Precios Negociados Fijos</div>
                            <div style={{ fontSize: '0.78rem', color: '#64748B' }}>Garantía de tarifas preferenciales en tus insumos de alto volumen por periodo definido.</div>
                        </div>

                        <div style={{ backgroundColor: 'white', padding: '1rem 1.25rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontWeight: '800', color: '#1D4ED8', fontSize: '0.9rem', marginBottom: '4px' }}>Crédito Institucional</div>
                            <div style={{ fontSize: '0.78rem', color: '#64748B' }}>Cupo asignado con días de plazo adaptados al flujo de caja de tu empresa.</div>
                        </div>

                        <div style={{ backgroundColor: 'white', padding: '1rem 1.25rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
                            <div style={{ fontWeight: '800', color: '#D97706', fontSize: '0.9rem', marginBottom: '4px' }}>Logística Prioritaria</div>
                            <div style={{ fontSize: '0.78rem', color: '#64748B' }}>Prioridad en ventana de entrega y control de calidad digital en bodega.</div>
                        </div>
                    </div>

                    <a
                        href="https://wa.me/573001234567?text=Hola,%20quisiera%20solicitar%20un%20Acuerdo%20Comercial%20Institucional%20con%20FruFresco"
                        target="_blank"
                        rel="noreferrer"
                        className="btn-premium"
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            backgroundColor: 'var(--primary)',
                            color: 'white',
                            padding: '0.85rem 2rem',
                            borderRadius: 'var(--radius-full)',
                            fontWeight: '900',
                            fontSize: '0.95rem',
                            textDecoration: 'none',
                            boxShadow: '0 12px 24px rgba(13, 122, 87, 0.25)',
                        }}
                    >
                        <Rocket size={18} /> Solicitar Acuerdo Comercial Institucional
                    </a>
                </div>
            )}
        </div>
    );
}
