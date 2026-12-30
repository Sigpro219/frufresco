'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { QrCode, Search, PackageCheck, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatPaymentMethodLabel, formatPaymentStatusLabel } from '@/lib/hr/hrUiLabels';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrPickupQrSubtab({ hrRole, onNotify }: Props) {
    const canOperate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [qrInput, setQrInput] = useState('');
    const [inspecting, setInspecting] = useState(false);
    const [inspection, setInspection] = useState<any>(null);
    const [delivering, setDelivering] = useState(false);

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    const loadPending = useCallback(async () => {
        setLoading(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/pickup-deliver', { headers, cache: 'no-store' });
            const json = await res.json();
            if (res.ok && json.success) {
                setOrders(json.orders || []);
            }
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        loadPending();
    }, [loadPending]);

    const handleInspect = async (codeOverride?: string) => {
        const code = (codeOverride ?? qrInput).trim();
        if (!code) return;
        setInspecting(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/pickup-deliver?code=${encodeURIComponent(code)}`, { headers, cache: 'no-store' });
            const json = await res.json();
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'No se pudo inspeccionar el comprobante');
            }
            setInspection(json.inspection);
        } catch (err: any) {
            setInspection(null);
            onNotify(err?.message || 'Error leyendo QR', 'error');
        } finally {
            setInspecting(false);
        }
    };

    const handleConfirmDeliver = async () => {
        if (!canOperate || !inspection?.orderId) return;
        setDelivering(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/pickup-deliver', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({ orderId: inspection.orderId }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Error confirmando entrega');
            }
            onNotify(`Pedido #PED-${json.sequenceId || json.orderId.slice(0, 6)} entregado en bodega.`, 'success');
            setInspection(null);
            setQrInput('');
            await loadPending();
        } catch (err: any) {
            onNotify(err?.message || 'Error en entrega', 'error');
        } finally {
            setDelivering(false);
        }
    };

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Paso 1: Lector / Buscador QR */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.65rem' }}>
                    <QrCode size={18} color={THEME.colors.primary} />
                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: '#0F172A' }}>
                        Entregas QR Bodega (Flujo 2 Pasos)
                    </h3>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                        type="text"
                        value={qrInput}
                        onChange={(e) => setQrInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleInspect(); }}
                        placeholder="Escanear código QR o escribir #PED-XXXX..."
                        style={{ flex: '1 1 280px', minHeight: '40px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem' }}
                    />
                    <button
                        type="button"
                        disabled={inspecting || !qrInput.trim()}
                        onClick={() => handleInspect()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '40px', padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.82rem', cursor: inspecting || !qrInput.trim() ? 'not-allowed' : 'pointer', opacity: inspecting || !qrInput.trim() ? 0.45 : 1 }}
                    >
                        <Search size={15} /> {inspecting ? 'Validando...' : 'Paso 1: Inspeccionar'}
                    </button>
                    <button type="button" onClick={loadPending} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                        <RefreshCw size={14} /> Actualizar
                    </button>
                </div>

                {inspection && (
                    <div style={{ marginTop: '1rem', padding: '1rem', borderRadius: '10px', border: '1.5px solid #10B981', backgroundColor: '#F0FDF4' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '0.75rem' }}>
                            <div>
                                <div style={{ fontSize: '1rem', fontWeight: 800, color: '#064E3B' }}>
                                    {inspection.sequenceId ? `#PED-${inspection.sequenceId}` : inspection.orderId} · {inspection.collaboratorName}
                                </div>
                                <div style={{ fontSize: '0.78rem', color: '#047857' }}>
                                    Entrega: {inspection.deliveryDate} · Pago: {formatPaymentMethodLabel(inspection.paymentMethod)} ({formatPaymentStatusLabel(inspection.paymentStatus)}) · Total: ${Number(inspection.total).toLocaleString('es-CO')} COP
                                </div>
                            </div>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 800, backgroundColor: inspection.columnNVerification?.synced ? '#DCFCE7' : '#FEE2E2', color: inspection.columnNVerification?.synced ? '#166534' : '#991B1B' }}>
                                {inspection.columnNVerification?.synced ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                                {inspection.columnNVerification?.synced
                                    ? `Pedido verificado en bodega (${inspection.columnNVerification.movementsCount} movs)`
                                    : 'Pendiente de validación en bodega'}
                            </span>
                        </div>
                        <div style={{ backgroundColor: '#FFFFFF', borderRadius: '8px', border: '1px solid #BBF7D0', padding: '0.65rem', marginBottom: '0.75rem' }}>
                            {(inspection.items || []).map((it: any) => (
                                <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', padding: '4px 0', borderBottom: '1px solid #F1F5F9' }}>
                                    <span><b>#{it.accountingId || '-'}</b> {it.name} {it.variantLabel ? `(${it.variantLabel})` : ''}</span>
                                    <span><b>{it.quantity} {it.unit}</b> · ${(it.unitPrice * it.quantity).toLocaleString('es-CO')}</span>
                                </div>
                            ))}
                        </div>
                        {canOperate && inspection.status !== 'delivered' && (
                            <button
                                type="button"
                                disabled={delivering || !inspection.columnNVerification?.synced}
                                onClick={handleConfirmDeliver}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '42px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#047857', color: '#FFFFFF', fontWeight: 800, fontSize: '0.84rem', cursor: delivering || !inspection.columnNVerification?.synced ? 'not-allowed' : 'pointer', opacity: delivering || !inspection.columnNVerification?.synced ? 0.45 : 1 }}
                            >
                                <PackageCheck size={16} /> {delivering ? 'Confirmando...' : 'Paso 2: Confirmar Entrega Física'}
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Pendientes de recogida */}
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem' }}>
                <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0F172A', marginBottom: '0.6rem' }}>
                    Pedidos Pendientes de Recogida en Bodega ({orders.length})
                </div>
                {loading ? (
                    <div style={{ color: '#64748B', fontSize: '0.82rem' }}>Cargando pendientes...</div>
                ) : orders.length === 0 ? (
                    <div style={{ padding: '2rem 1rem', textAlign: 'center', color: '#475569', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                        <PackageCheck size={24} color="#64748B" />
                        <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0F172A' }}>Sin pedidos pendientes por entregar</div>
                        <div style={{ fontSize: '0.76rem', color: '#475569' }}>Cuando un colaborador realice un pedido para recoger en bodega aparecerá aquí.</div>
                    </div>
                ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.65rem' }}>
                        {orders.map((o) => (
                            <div key={o.id} style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div>
                                    <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0F172A' }}>
                                        {o.sequence_id ? `#PED-${o.sequence_id}` : o.id.slice(0, 8)} · {o.logistics_data?.collaborator_name || o.profiles?.contact_name || 'Colaborador'}
                                    </div>
                                    <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                        {o.delivery_date} · ${Number(o.total || 0).toLocaleString('es-CO')} COP
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const c = o.sequence_id ? `#PED-${o.sequence_id}` : o.id;
                                        setQrInput(c);
                                        handleInspect(c);
                                    }}
                                    style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                                >
                                    Inspeccionar
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
