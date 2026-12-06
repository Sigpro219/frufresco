'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
    ShoppingBag, Plus, Trash2, CheckCircle2, AlertTriangle, QrCode, Search,
    RefreshCw, PackageCheck, Lock, UserCheck
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import SearchableSelect from '@/components/common/SearchableSelect';

interface CollaboratorOption {
    id: string;
    contact_name: string;
    document_id?: string;
    role: string;
    base_salary?: number;
}

interface InternalCatalogItem {
    productId: string;
    accountingId: number | string;
    name: string;
    unitOfMeasure: string;
    category: string;
    isSegunda: boolean;
    fixedPriceCop: number;
}

interface CartLine {
    productId: string;
    accountingId: number | string;
    name: string;
    unitOfMeasure: string;
    fixedPriceCop: number;
    quantity: number;
}

interface PickupOrder {
    id: string;
    sequence_id: number | null;
    status: string;
    delivery_date: string;
    total: number;
    total_weight_kg: number;
    logistics_data?: any;
    profiles?: { contact_name?: string; company_name?: string; contact_phone?: string } | null;
    order_items?: Array<{ id: string; quantity: number; unit: string; products?: { name?: string } | null }>;
}

interface Props {
    collaborators: CollaboratorOption[];
    smlv: number;
    purchaseCapPct: number;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
    onSaleCompleted?: () => void;
}

export default function HrInternalStoreTab({
    collaborators,
    smlv,
    purchaseCapPct,
    onNotify,
    onSaleCompleted,
}: Props) {
    const [catalog, setCatalog] = useState<InternalCatalogItem[]>([]);
    const [loadingCatalog, setLoadingCatalog] = useState(true);
    const [catalogWarning, setCatalogWarning] = useState<string | null>(null);
    const [selectedCollabId, setSelectedCollabId] = useState('');
    const [saleDate, setSaleDate] = useState(getBogotaDateString());
    const [searchProd, setSearchProd] = useState('');
    const [onlySegundas, setOnlySegundas] = useState(false);
    const [cart, setCart] = useState<CartLine[]>([]);
    const [submittingSale, setSubmittingSale] = useState(false);

    // Pickup QR state
    const [pickupOrders, setPickupOrders] = useState<PickupOrder[]>([]);
    const [loadingPickups, setLoadingPickups] = useState(true);
    const [qrInput, setQrInput] = useState('');
    const [deliveringId, setDeliveringId] = useState<string | null>(null);

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
    }, []);

    const loadCatalog = useCallback(async () => {
        setLoadingCatalog(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/employee-sales', { headers, cache: 'no-store' });
            const json = await res.json();
            if (json.success) {
                setCatalog(json.items || []);
                setCatalogWarning(json.warning || null);
            } else {
                onNotify(json.error || 'Error cargando catálogo interno', 'error');
            }
        } catch (err: any) {
            onNotify(err?.message || 'Error de red cargando catálogo', 'error');
        } finally {
            setLoadingCatalog(false);
        }
    }, [getAuthHeaders, onNotify]);

    const loadPickups = useCallback(async () => {
        setLoadingPickups(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/pickup-deliver', { headers, cache: 'no-store' });
            const json = await res.json();
            if (json.success) {
                setPickupOrders(json.orders || []);
            }
        } catch {
            // Silencioso en caso de migración pendiente
        } finally {
            setLoadingPickups(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        loadCatalog();
        loadPickups();
    }, [loadCatalog, loadPickups]);

    const selectedCollab = useMemo(
        () => collaborators.find((c) => c.id === selectedCollabId) || null,
        [collaborators, selectedCollabId]
    );

    const estimatedMonthlyCap = useMemo(() => {
        if (!selectedCollab) return 0;
        const ref = Number(selectedCollab.base_salary) > 0 ? Number(selectedCollab.base_salary) : smlv;
        return Math.round(ref * (purchaseCapPct / 100));
    }, [selectedCollab, smlv, purchaseCapPct]);

    const filteredCatalog = useMemo(() => {
        const q = searchProd.trim().toLowerCase();
        return catalog.filter((item) => {
            if (onlySegundas && !item.isSegunda) return false;
            if (!q) return true;
            return (
                item.name.toLowerCase().includes(q) ||
                String(item.accountingId || '').includes(q)
            );
        });
    }, [catalog, searchProd, onlySegundas]);

    const addToCart = (item: InternalCatalogItem) => {
        setCart((prev) => {
            const existing = prev.find((l) => l.productId === item.productId);
            if (existing) {
                return prev.map((l) =>
                    l.productId === item.productId ? { ...l, quantity: l.quantity + 1 } : l
                );
            }
            return [
                ...prev,
                {
                    productId: item.productId,
                    accountingId: item.accountingId,
                    name: item.name,
                    unitOfMeasure: item.unitOfMeasure,
                    fixedPriceCop: item.fixedPriceCop,
                    quantity: 1,
                },
            ];
        });
    };

    const updateQty = (productId: string, qty: number) => {
        if (!Number.isFinite(qty) || qty <= 0) {
            setCart((prev) => prev.filter((l) => l.productId !== productId));
            return;
        }
        setCart((prev) =>
            prev.map((l) => (l.productId === productId ? { ...l, quantity: qty } : l))
        );
    };

    const cartTotal = useMemo(
        () => cart.reduce((acc, l) => acc + Math.round(l.quantity * l.fixedPriceCop), 0),
        [cart]
    );

    const handleRegisterSale = async () => {
        if (!selectedCollabId) {
            onNotify('Selecciona un colaborador antes de registrar la venta.', 'warning');
            return;
        }
        if (cart.length === 0) {
            onNotify('Agrega al menos un producto al carrito.', 'warning');
            return;
        }
        setSubmittingSale(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/employee-sales', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    collaboratorId: selectedCollabId,
                    saleDate,
                    items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity })),
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                onNotify(json.error || 'No se pudo registrar la venta.', 'error');
                return;
            }
            onNotify(
                `Venta cargada a nómina por $${Number(json.totalCop).toLocaleString('es-CO')} COP (Columna N). Cupo restante: $${Number(json.newAvailableCop).toLocaleString('es-CO')} COP.`,
                'success'
            );
            setCart([]);
            onSaleCompleted?.();
        } catch (err: any) {
            onNotify(err?.message || 'Error registrando venta interna.', 'error');
        } finally {
            setSubmittingSale(false);
        }
    };

    const handleDeliverPickup = async (codeToDeliver: string) => {
        const clean = codeToDeliver.trim();
        if (!clean) {
            onNotify('Ingresa o escanea el código del comprobante QR.', 'warning');
            return;
        }
        setDeliveringId(clean);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/pickup-deliver', {
                method: 'POST',
                headers,
                body: JSON.stringify({ code: clean }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                onNotify(json.error || 'No se pudo cerrar la entrega.', 'error');
                return;
            }
            onNotify(
                `Pedido #PED-${json.sequenceId || json.orderId.slice(0, 6)} entregado en bodega correctamente.`,
                'success'
            );
            setQrInput('');
            loadPickups();
        } catch (err: any) {
            onNotify(err?.message || 'Error cerrando entrega QR.', 'error');
        } finally {
            setDeliveringId(null);
        }
    };

    const collabOptions = useMemo(
        () =>
            collaborators.map((c) => ({
                value: c.id,
                label: `${c.contact_name} — ${c.document_id ? `CC ${c.document_id}` : c.role}`,
            })),
        [collaborators]
    );

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {/* Banner de Gobernanza Centralizada */}
            <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem',
                backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '0.85rem 1.15rem',
                color: '#065F46', fontSize: '0.82rem'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Lock size={16} />
                    <span>
                        <strong>Precios Gobernados por Comercial:</strong> Esta vista muestra únicamente productos de <em>Lista Colaboradores &amp; Segundas</em> (solo lectura). Todo consumo descarga Columna N del inventario y va directo a nómina.
                    </span>
                </div>
                <button
                    type="button"
                    onClick={loadCatalog}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.4rem 0.75rem',
                        borderRadius: '8px', border: '1px solid #6EE7B7', backgroundColor: '#FFFFFF', color: '#065F46',
                        fontWeight: '700', fontSize: '0.76rem', cursor: 'pointer'
                    }}
                >
                    <RefreshCw size={13} /> Actualizar Lista
                </button>
            </div>

            {catalogWarning && (
                <div style={{
                    display: 'flex', alignItems: 'center', gap: '8px', padding: '0.8rem 1rem',
                    backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', color: '#92400E', fontSize: '0.8rem'
                }}>
                    <AlertTriangle size={16} />
                    <span>{catalogWarning}</span>
                </div>
            )}

            {/* Grid Principal: Catálogo Solo Lectura + Carrito Nómina */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(320px, 1fr)', gap: '1rem', alignItems: 'start' }}>
                {/* Panel Izquierdo: Catálogo */}
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                        <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <ShoppingBag size={17} color="#0D7A57" />
                            <span>Catálogo Interno (Segundas &amp; Alta Rotación)</span>
                        </h3>
                        <button
                            type="button"
                            onClick={() => setOnlySegundas((v) => !v)}
                            style={{
                                padding: '0.35rem 0.75rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer',
                                border: onlySegundas ? '1px solid #D97706' : '1px solid #CBD5E1',
                                backgroundColor: onlySegundas ? '#FEF3C7' : '#F8FAFC',
                                color: onlySegundas ? '#92400E' : '#475569'
                            }}
                        >
                            {onlySegundas ? 'Mostrando solo Segundas' : 'Filtrar solo Segundas'}
                        </button>
                    </div>

                    <div style={{ position: 'relative', marginBottom: '0.85rem' }}>
                        <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                        <input
                            type="text"
                            value={searchProd}
                            onChange={(e) => setSearchProd(e.target.value)}
                            placeholder="Buscar por nombre o #ID contable..."
                            style={{
                                width: '100%', padding: '0.55rem 0.75rem 0.55rem 2rem', borderRadius: '8px',
                                border: '1px solid #CBD5E1', fontSize: '0.82rem', outline: 'none', boxSizing: 'border-box'
                            }}
                        />
                    </div>

                    {loadingCatalog ? (
                        <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.82rem' }}>Cargando lista autorizada...</div>
                    ) : filteredCatalog.length === 0 ? (
                        <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.82rem' }}>
                            No hay productos con precio asignado en <strong>Lista Colaboradores &amp; Segundas</strong>.
                        </div>
                    ) : (
                        <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {filteredCatalog.map((item) => (
                                <div
                                    key={item.productId}
                                    style={{
                                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem',
                                        padding: '0.6rem 0.75rem', borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC'
                                    }}
                                >
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#0D7A57' }}>#{item.accountingId}</span>
                                            <span style={{ fontSize: '0.83rem', fontWeight: '700', color: '#0F172A' }}>{item.name}</span>
                                            {item.isSegunda && (
                                                <span style={{ fontSize: '0.66rem', fontWeight: '800', padding: '1px 6px', borderRadius: '999px', backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' }}>
                                                    SEGUNDA
                                                </span>
                                            )}
                                        </div>
                                        <div style={{ fontSize: '0.75rem', color: '#475569', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Lock size={11} color="#64748B" />
                                            <span><strong>${item.fixedPriceCop.toLocaleString('es-CO')}</strong> / {item.unitOfMeasure} (Precio fijo)</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => addToCart(item)}
                                        style={{
                                            display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0.4rem 0.75rem',
                                            borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF',
                                            fontWeight: '700', fontSize: '0.76rem', cursor: 'pointer', flexShrink: 0
                                        }}
                                    >
                                        <Plus size={14} /> Agregar
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Panel Derecho: Colaborador + Carrito + Confirmación */}
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <UserCheck size={17} color="#0D7A57" />
                        <span>Cargo Directo a Nómina</span>
                    </h3>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>
                            Colaborador Comprador
                        </label>
                        <SearchableSelect
                            options={collabOptions}
                            value={selectedCollabId}
                            onChange={(val) => setSelectedCollabId(val)}
                            placeholder="Buscar colaborador por nombre o cédula..."
                        />
                        {selectedCollab && (
                            <div style={{ marginTop: '6px', fontSize: '0.74rem', color: '#065F46', backgroundColor: '#ECFDF5', padding: '0.45rem 0.65rem', borderRadius: '8px', border: '1px solid #A7F3D0' }}>
                                Tope mensual ({purchaseCapPct}%): <strong>${estimatedMonthlyCap.toLocaleString('es-CO')} COP</strong> (validado en servidor al confirmar)
                            </div>
                        )}
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: '700', color: '#475569', marginBottom: '4px' }}>
                            Fecha Contable (Bogotá)
                        </label>
                        <input
                            type="date"
                            value={saleDate}
                            onChange={(e) => setSaleDate(e.target.value)}
                            style={{ width: '100%', padding: '0.5rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', boxSizing: 'border-box' }}
                        />
                    </div>

                    <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '0.75rem' }}>
                        <div style={{ fontSize: '0.76rem', fontWeight: '800', color: '#334155', marginBottom: '6px' }}>
                            Detalle del Pedido ({cart.length})
                        </div>
                        {cart.length === 0 ? (
                            <div style={{ fontSize: '0.78rem', color: '#94A3B8', padding: '1rem 0', textAlign: 'center' }}>
                                Agrega productos desde el catálogo izquierdo.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
                                {cart.map((line) => (
                                    <div key={line.productId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '0.45rem 0.6rem', backgroundColor: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                                        <div style={{ minWidth: 0, flex: 1 }}>
                                            <div style={{ fontSize: '0.78rem', fontWeight: '700', color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {line.name}
                                            </div>
                                            <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                                ${line.fixedPriceCop.toLocaleString('es-CO')} / {line.unitOfMeasure}
                                            </div>
                                        </div>
                                        <input
                                            type="number"
                                            min="0.1"
                                            step="0.5"
                                            value={line.quantity}
                                            onChange={(e) => updateQty(line.productId, parseFloat(e.target.value))}
                                            style={{ width: '64px', padding: '0.3rem 0.4rem', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right' }}
                                        />
                                        <div style={{ fontSize: '0.78rem', fontWeight: '800', color: '#0F172A', minWidth: '72px', textAlign: 'right' }}>
                                            ${Math.round(line.quantity * line.fixedPriceCop).toLocaleString('es-CO')}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateQty(line.productId, 0)}
                                            style={{ border: 'none', background: 'transparent', color: '#DC2626', cursor: 'pointer', padding: '2px' }}
                                            title="Quitar"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.6rem', borderTop: '2px solid #E2E8F0' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: '800', color: '#334155' }}>TOTAL A NÓMINA</span>
                        <span style={{ fontSize: '1.15rem', fontWeight: '900', color: '#0D7A57' }}>
                            ${cartTotal.toLocaleString('es-CO')} COP
                        </span>
                    </div>

                    <button
                        type="button"
                        disabled={submittingSale || cart.length === 0 || !selectedCollabId}
                        onClick={handleRegisterSale}
                        style={{
                            width: '100%', padding: '0.7rem 1rem', borderRadius: '10px', border: 'none',
                            backgroundColor: (submittingSale || cart.length === 0 || !selectedCollabId) ? '#CBD5E1' : '#0D7A57',
                            color: '#FFFFFF', fontWeight: '800', fontSize: '0.85rem',
                            cursor: (submittingSale || cart.length === 0 || !selectedCollabId) ? 'not-allowed' : 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px'
                        }}
                    >
                        <CheckCircle2 size={16} />
                        <span>{submittingSale ? 'Registrando en Inventario y Nómina...' : 'Cargar Venta a Nómina (Columna N)'}</span>
                    </button>
                </div>
            </div>

            {/* Panel Inferior: Cierre de Entregas en Bodega por QR (Landing warehouse_pickup) */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <QrCode size={17} color="#1D4ED8" />
                        <span>Entrega en Bodega — Comprobantes QR (Landing Empleados)</span>
                    </h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input
                            type="text"
                            value={qrInput}
                            onChange={(e) => setQrInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleDeliverPickup(qrInput);
                            }}
                            placeholder="Escanear QR o digitar #PED-XXXX..."
                            style={{ width: '240px', padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}
                        />
                        <button
                            type="button"
                            disabled={!qrInput.trim() || deliveringId !== null}
                            onClick={() => handleDeliverPickup(qrInput)}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.48rem 0.85rem',
                                borderRadius: '8px', border: 'none', backgroundColor: '#1D4ED8', color: '#FFFFFF',
                                fontWeight: '700', fontSize: '0.78rem', cursor: 'pointer'
                            }}
                        >
                            <PackageCheck size={14} /> Confirmar Entrega
                        </button>
                    </div>
                </div>

                {loadingPickups ? (
                    <div style={{ fontSize: '0.8rem', color: '#64748B', padding: '1rem 0' }}>Consultando pedidos pendientes de recogida en bodega...</div>
                ) : pickupOrders.length === 0 ? (
                    <div style={{ fontSize: '0.8rem', color: '#64748B', padding: '0.75rem 0' }}>No hay pedidos pendientes por recoger en bodega.</div>
                ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.75rem' }}>
                        {pickupOrders.map((po) => {
                            const tag = po.sequence_id ? `#PED-${po.sequence_id}` : `#${po.id.slice(0, 6).toUpperCase()}`;
                            const person = po.logistics_data?.collaborator_name || po.profiles?.contact_name || 'Colaborador';
                            return (
                                <div key={po.id} style={{ border: '1px solid #DBEAFE', backgroundColor: '#EFF6FF', borderRadius: '10px', padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontWeight: '900', color: '#1E3A8A', fontSize: '0.85rem' }}>{tag}</span>
                                        <span style={{ fontSize: '0.7rem', fontWeight: '700', color: '#1D4ED8' }}>{po.delivery_date}</span>
                                    </div>
                                    <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#0F172A' }}>{person}</div>
                                    <div style={{ fontSize: '0.75rem', color: '#475569' }}>
                                        {(po.order_items || []).length} ítems · {Number(po.total_weight_kg || 0).toFixed(1)} kg · <strong>${Number(po.total || 0).toLocaleString('es-CO')}</strong>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={deliveringId === po.id}
                                        onClick={() => handleDeliverPickup(po.id)}
                                        style={{
                                            marginTop: '4px', padding: '0.4rem 0.65rem', borderRadius: '8px', border: 'none',
                                            backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: '700', fontSize: '0.75rem', cursor: 'pointer'
                                        }}
                                    >
                                        {deliveringId === po.id ? 'Entregando...' : 'Marcar Entregado en Bodega'}
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
