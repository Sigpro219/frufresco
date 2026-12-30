'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ShoppingBag, Plus, Trash2, CheckCircle2, Search } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import SearchableSelect from '@/components/common/SearchableSelect';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrInternalStoreTab({ hrRole, onNotify }: Props) {
    const canOperate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const isManager = hrRole === 'admin' || hrRole === 'manager';

    const [collaborators, setCollaborators] = useState<any[]>([]);
    const [catalog, setCatalog] = useState<any[]>([]);
    const [salesHistory, setSalesHistory] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedCollabId, setSelectedCollabId] = useState('');
    const [saleDate, setSaleDate] = useState(getBogotaDateString());
    const [searchProd, setSearchProd] = useState('');
    const [onlySegundas, setOnlySegundas] = useState(false);
    const [cart, setCart] = useState<Array<{ productId: string; accountingId: string | number; name: string; unitOfMeasure: string; fixedPriceCop: number; qtyStr: string }>>([]);
    const [submitting, setSubmitting] = useState(false);
    const [voidTarget, setVoidTarget] = useState<{ id: string; source: 'hr_segundas_sales' | 'inventory_movement' } | null>(null);
    const [voidReason, setVoidReason] = useState('');
    const [voiding, setVoiding] = useState(false);

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const headers = await getAuthHeaders();
            const [colRes, storeRes] = await Promise.all([
                fetch('/api/hr/collaborators?includeRetired=false', { headers, cache: 'no-store' }),
                fetch('/api/hr/employee-sales?includeHistory=true', { headers, cache: 'no-store' }),
            ]);
            const colJson = await colRes.json();
            const storeJson = await storeRes.json();
            if (colRes.ok && colJson.success) setCollaborators(colJson.collaborators || []);
            if (storeRes.ok && storeJson.success) {
                setCatalog(storeJson.items || []);
                setSalesHistory(storeJson.sales || []);
            }
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const collabOptions = useMemo(
        () =>
            collaborators.map((c) => ({
                value: c.id,
                label: `${c.contact_name} (${c.document_id || 'S/N'} · ${c.role})`,
            })),
        [collaborators]
    );

    const filteredCatalog = useMemo(() => {
        const q = searchProd.trim().toLowerCase();
        return catalog.filter((item) => {
            if (onlySegundas && !item.isSegunda) return false;
            if (!q) return true;
            return (
                String(item.name || '').toLowerCase().includes(q) ||
                String(item.accountingId || '').includes(q)
            );
        });
    }, [catalog, searchProd, onlySegundas]);

    const addToCart = (item: any) => {
        if (!canOperate) return;
        setCart((prev) => {
            if (prev.some((l) => l.productId === item.productId)) return prev;
            return [...prev, { ...item, qtyStr: '1' }];
        });
    };

    const cartTotal = useMemo(
        () =>
            cart.reduce((sum, l) => {
                const q = parseFloat(l.qtyStr.replace(',', '.')) || 0;
                return sum + Math.round(q * l.fixedPriceCop);
            }, 0),
        [cart]
    );

    const handleSubmitSale = async () => {
        if (!canOperate || !selectedCollabId || cart.length === 0) return;
        const items = cart
            .map((l) => ({ productId: l.productId, quantity: parseFloat(l.qtyStr.replace(',', '.')) || 0 }))
            .filter((i) => i.quantity > 0);
        if (items.length === 0) {
            onNotify('Ingrese cantidades válidas mayores a 0.', 'warning');
            return;
        }
        setSubmitting(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/employee-sales', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ collaboratorId: selectedCollabId, saleDate, items }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error registrando venta');
            const atCostCount = Number(json.atCostLinesCount || 0);
            const fixedCount = Number(json.fixedLinesCount || 0);
            const totalFormatted = Number(json.totalCop).toLocaleString('es-CO');
            const msg = atCostCount > 0 && fixedCount > 0
                ? `Compra registrada ($${totalFormatted} COP): Segundas en nómina + Al costo descargado de inventario.`
                : atCostCount > 0
                    ? `Venta al costo registrada ($${totalFormatted} COP). Inventario descargado automáticamente.`
                    : `Venta de Segundas registrada ($${totalFormatted} COP). Balance de Masas intacto.`;
            onNotify(msg, 'success');
            setCart([]);
            await loadAll();
        } catch (err: any) {
            onNotify(err?.message || 'Error registrando venta', 'error');
        } finally {
            setSubmitting(false);
        }
    };

    const handleVoidSale = async () => {
        if (!isManager || !voidTarget || voiding) return;
        const cleanReason = voidReason.trim();
        if (cleanReason.length < 3) {
            onNotify('Indica un motivo de anulación (mínimo 3 caracteres).', 'warning');
            return;
        }
        setVoiding(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/employee-sales', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ saleId: voidTarget.id, reason: cleanReason, source: voidTarget.source }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error anulando');
            onNotify('Venta anulada correctamente.', 'success');
            setVoidTarget(null);
            setVoidReason('');
            await loadAll();
        } catch (err: any) {
            onNotify(err?.message || 'Error anulando', 'error');
        } finally {
            setVoiding(false);
        }
    };

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: '1rem' }}>
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, color: '#0F172A' }}>
                        <ShoppingBag size={18} color={THEME.colors.primary} />
                        Catálogo Tienda Interna (Segundas + Al Costo)
                    </div>
                    <label style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <input type="checkbox" checked={onlySegundas} onChange={(e) => setOnlySegundas(e.target.checked)} />
                        Solo Segundas
                    </label>
                </div>
                <div style={{ position: 'relative', marginBottom: '0.75rem' }}>
                    <Search size={15} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                        type="text"
                        value={searchProd}
                        onChange={(e) => setSearchProd(e.target.value)}
                        placeholder="Buscar producto o #ID Contable..."
                        style={{ width: '100%', padding: '7px 10px 7px 32px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', boxSizing: 'border-box' }}
                    />
                </div>
                {loading ? (
                    <div style={{ color: '#64748B', fontSize: '0.82rem' }}>Cargando catálogo...</div>
                ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '0.5rem', maxHeight: '420px', overflowY: 'auto' }}>
                        {filteredCatalog.map((item) => (
                            <div key={item.productId} style={{ padding: '0.65rem', borderRadius: '8px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '4px' }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>#{item.accountingId || '-'} · {item.unitOfMeasure}</span>
                                        <span style={{
                                            fontSize: '0.62rem',
                                            fontWeight: 800,
                                            padding: '1px 5px',
                                            borderRadius: '4px',
                                            backgroundColor: item.pricingStrategy === 'at_cost' ? '#EEF2FF' : '#F1F5F9',
                                            color: item.pricingStrategy === 'at_cost' ? '#4338CA' : '#475569'
                                        }}>
                                            {item.pricingStrategy === 'at_cost' ? 'Al costo · Descarga Inv.' : 'Precio fijo · Segundas'}
                                        </span>
                                    </div>
                                    <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0F172A' }}>{item.name}</div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                                    <span style={{ fontWeight: 800, color: '#059669', fontSize: '0.84rem' }}>${item.fixedPriceCop.toLocaleString('es-CO')}</span>
                                    {canOperate && (
                                        <button type="button" onClick={() => addToCart(item)} style={{ padding: '4px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' }}>
                                            <Plus size={12} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#0F172A', marginBottom: '0.65rem' }}>
                        Registrar compra (descuento por nómina)
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                        <SearchableSelect
                            options={collabOptions}
                            value={selectedCollabId}
                            onChange={setSelectedCollabId}
                            placeholder="Seleccionar colaborador de nómina..."
                        />
                        <input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem' }} />
                        {cart.map((line) => (
                            <div key={line.productId} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', borderRadius: '8px', backgroundColor: '#F8FAFC' }}>
                                <div style={{ flex: 1, fontSize: '0.8rem', fontWeight: 700 }}>
                                    #{line.accountingId || '-'} {line.name}
                                </div>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    value={line.qtyStr}
                                    onChange={(e) => {
                                        const v = e.target.value.replace(/[^0-9.,]/g, '');
                                        setCart((prev) => prev.map((x) => (x.productId === line.productId ? { ...x, qtyStr: v } : x)));
                                    }}
                                    style={{ width: '68px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', textAlign: 'right', fontSize: '0.82rem' }}
                                />
                                <button type="button" onClick={() => setCart((prev) => prev.filter((x) => x.productId !== line.productId))} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#DC2626' }}>
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        ))}
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '0.92rem', paddingTop: '6px', borderTop: '1px solid #E2E8F0' }}>
                            <span>Total a descontar en nómina</span>
                            <span>${cartTotal.toLocaleString('es-CO')} COP</span>
                        </div>
                        {canOperate && (
                            <button type="button" disabled={submitting || !selectedCollabId || cart.length === 0} onClick={handleSubmitSale} style={{ display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: '6px', minHeight: '42px', padding: '9px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 800, cursor: submitting || !selectedCollabId || cart.length === 0 ? 'not-allowed' : 'pointer', opacity: submitting || !selectedCollabId || cart.length === 0 ? 0.45 : 1 }}>
                                <CheckCircle2 size={16} /> {submitting ? 'Registrando...' : 'Registrar Compra'}
                            </button>
                        )}
                    </div>
                </div>

                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', maxHeight: '280px', overflowY: 'auto' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A', marginBottom: '0.5rem' }}>
                        Últimas Ventas Tienda Interna
                    </div>
                    {voidTarget && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '8px 10px', marginBottom: '0.6rem' }}>
                            <input
                                type="text"
                                value={voidReason}
                                onChange={(e) => setVoidReason(e.target.value)}
                                placeholder="Motivo de anulación (mín. 3 caracteres)..."
                                style={{ flex: '1 1 180px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #FCA5A5', fontSize: '0.76rem' }}
                            />
                            <button type="button" disabled={voiding || voidReason.trim().length < 3} onClick={() => void handleVoidSale()} style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', backgroundColor: '#DC2626', color: '#FFFFFF', fontSize: '0.74rem', fontWeight: 800, cursor: voiding || voidReason.trim().length < 3 ? 'not-allowed' : 'pointer', opacity: voiding || voidReason.trim().length < 3 ? 0.5 : 1 }}>
                                {voiding ? 'Anulando...' : 'Confirmar Anulación'}
                            </button>
                            <button type="button" onClick={() => { setVoidTarget(null); setVoidReason(''); }} style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' }}>
                                Cancelar
                            </button>
                        </div>
                    )}
                    {salesHistory.length === 0 ? (
                        <div style={{ padding: '1.25rem 0.75rem', textAlign: 'center', color: '#475569', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px dashed #CBD5E1', fontSize: '0.78rem' }}>
                            Aún no hay ventas registradas. Selecciona productos y un colaborador para iniciar.
                        </div>
                    ) : salesHistory.slice(0, 15).map((s) => (
                        <div key={`${s.source || 'seg'}-${s.id}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.77rem', padding: '5px 0', borderBottom: '1px solid #F1F5F9', opacity: s.voided_at ? 0.55 : 1, gap: '6px' }}>
                            <div>
                                <b>{s.sale_date}</b> · {s.collaborators?.contact_name || '-'} · #{s.accounting_id || '-'} {s.product_name} ({s.quantity} {s.unit}){' '}
                                <span style={{
                                    fontSize: '0.64rem',
                                    fontWeight: 700,
                                    padding: '1px 4px',
                                    borderRadius: '4px',
                                    backgroundColor: s.pricingStrategy === 'at_cost' ? '#EEF2FF' : '#F1F5F9',
                                    color: s.pricingStrategy === 'at_cost' ? '#4338CA' : '#475569'
                                }}>
                                    {s.pricingStrategy === 'at_cost' ? 'Al costo' : 'Fijo'}
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                <b>${Number(s.total_cop).toLocaleString('es-CO')}</b>
                                {s.isSettled ? (
                                    <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#059669' }}>Liquidado</span>
                                ) : (
                                    isManager && !s.voided_at && (
                                        <button type="button" onClick={() => { setVoidTarget({ id: s.id, source: s.source || 'hr_segundas_sales' }); setVoidReason(''); }} style={{ border: 'none', background: 'transparent', color: '#DC2626', cursor: 'pointer', fontSize: '0.72rem', fontWeight: 700 }}>Anular</button>
                                    )
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
