'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import {
    X,
    AlertTriangle,
    Camera,
    CheckCircle2,
    Loader2,
    Package,
    FileText,
    UploadCloud,
} from 'lucide-react';
import RoleProcessGuide from '@/components/common/RoleProcessGuide';
import { getFriendlyOrderId } from '@/lib/orderUtils';

interface B2BReportNoveltyModalProps {
    isOpen: boolean;
    onClose: () => void;
    order: any;
    clientProfile: any;
    clientId?: string;
    branchId?: string;
    getAuthHeaders?: () => Promise<Record<string, string>>;
    isLoadingDetail?: boolean;
    onSuccess?: () => void;
}

const DEFAULT_REASON = 'Avería / Producto magullado o golpeado';

const NOVELTY_REASONS = [
    'Avería / Producto magullado o golpeado',
    'Fisiología / Sobremaduro o pasado',
    'Fitopatología / Pudrición o moho',
    'Error en montaje de pedido / Producto no solicitado en orden',
    'Faltante de kilos en pesaje',
    'Calibre o especificación incorrecta',
    'Cadena de frío / Daño térmico o deshidratación',
    'Error en precio o cobro',
    'Otro motivo',
];

export default function B2BReportNoveltyModal({
    isOpen,
    onClose,
    order,
    clientProfile,
    clientId,
    branchId,
    getAuthHeaders,
    isLoadingDetail = false,
    onSuccess,
}: B2BReportNoveltyModalProps) {
    const [orderItems, setOrderItems] = useState<any[]>([]);
    const [loadingItems, setLoadingItems] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [submittedSuccess, setSubmittedSuccess] = useState(false);

    // Form states
    const [reportType, setReportType] = useState<'product' | 'general'>('product');
    const [selectedItemId, setSelectedItemId] = useState('');
    const [category, setCategory] = useState<'producto' | 'entrega' | 'facturacion'>('entrega');
    const [reason, setReason] = useState(DEFAULT_REASON);
    const [affectedQty, setAffectedQty] = useState<number | ''>('');
    const [description, setDescription] = useState('');
    const [photoFile, setPhotoFile] = useState<File | null>(null);
    const [photoPreview, setPhotoPreview] = useState<string | null>(null);
    const [modalError, setModalError] = useState<string | null>(null);

    // Reset limpio al cerrar o cambiar de pedido
    useEffect(() => {
        setSubmittedSuccess(false);
        setReportType('product');
        setSelectedItemId('');
        setCategory('entrega');
        setReason(DEFAULT_REASON);
        setAffectedQty('');
        setDescription('');
        setPhotoFile(null);
        setModalError(null);
        setPhotoPreview((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
        });
    }, [isOpen, order?.id]);

    // Revocar ObjectURL al desmontar o reemplazar
    useEffect(() => {
        return () => {
            if (photoPreview) {
                URL.revokeObjectURL(photoPreview);
            }
        };
    }, [photoPreview]);

    // Cargar ítems desde el detalle recibido o vía endpoint autenticado (jamás browser RLS directo)
    useEffect(() => {
        if (!isOpen || !order?.id) {
            setOrderItems([]);
            return;
        }

        if (Array.isArray(order.order_items) && order.order_items.length > 0) {
            setOrderItems(order.order_items);
            setLoadingItems(false);
            return;
        }

        const controller = new AbortController();
        const fetchDetailItems = async () => {
            setLoadingItems(true);
            try {
                const resolvedClientId = clientId || clientProfile?.id || order.profile_id;
                if (!resolvedClientId) {
                    setOrderItems([]);
                    return;
                }
                let headers: Record<string, string> = {};
                if (getAuthHeaders) {
                    headers = await getAuthHeaders();
                } else {
                    const { data: { session } } = await supabase.auth.getSession();
                    if (session?.access_token) {
                        headers = { Authorization: `Bearer ${session.access_token}` };
                    }
                }
                const branchQuery = branchId ? `&branchId=${encodeURIComponent(branchId)}` : '';
                const res = await fetch(
                    `/api/b2b/invoices/${encodeURIComponent(order.id)}?clientId=${encodeURIComponent(resolvedClientId)}${branchQuery}`,
                    { headers, signal: controller.signal }
                );
                if (!res.ok) {
                    setOrderItems([]);
                    return;
                }
                const json = await res.json();
                if (!controller.signal.aborted) {
                    setOrderItems(Array.isArray(json?.invoice?.order_items) ? json.invoice.order_items : []);
                }
            } catch (err: any) {
                if (err?.name !== 'AbortError') {
                    console.error('Error loading order items for novelty report:', err);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoadingItems(false);
                }
            }
        };

        fetchDetailItems();
        return () => controller.abort();
    }, [isOpen, order?.id, order?.order_items, order?.profile_id, clientId, branchId, clientProfile?.id, getAuthHeaders]);

    const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const nextPreview = URL.createObjectURL(file);
            setPhotoFile(file);
            setPhotoPreview((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return nextPreview;
            });
        }
    };

    const selectedItem = orderItems.find((i) => i.id === selectedItemId);
    const maxDispatchedQty = selectedItem
        ? Number(selectedItem.picked_quantity && Number(selectedItem.picked_quantity) > 0 ? selectedItem.picked_quantity : selectedItem.quantity || 0)
        : 0;

    const notifyToast = (msg: string, variant: 'warning' | 'error' | 'success') => {
        if (typeof window !== 'undefined' && (window as any).showToast) {
            (window as any).showToast(msg, variant);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setModalError(null);

        if (!order?.id || description.trim().length < 5) {
            const msg = 'Por favor ingresa una descripción de al menos 5 caracteres sobre el problema.';
            setModalError(msg);
            notifyToast(msg, 'warning');
            return;
        }

        if (reportType === 'product') {
            if (!selectedItemId) {
                const msg = 'Por favor selecciona el producto afectado.';
                setModalError(msg);
                notifyToast(msg, 'warning');
                return;
            }
            if (!affectedQty || Number(affectedQty) <= 0) {
                const msg = 'Por favor especifica la cantidad afectada.';
                setModalError(msg);
                notifyToast(msg, 'warning');
                return;
            }
            if (selectedItem && Number(affectedQty) > maxDispatchedQty) {
                const unitLabel = selectedItem.unit || selectedItem.products?.unit_of_measure || '';
                const msg = `La cantidad afectada no puede ser mayor a la cantidad despachada (${maxDispatchedQty} ${unitLabel}).`;
                setModalError(msg);
                notifyToast(msg, 'warning');
                return;
            }
        }

        setSubmitting(true);
        try {
            let uploadedPhotoUrl: string | null = null;

            if (photoFile) {
                const fileExt = photoFile.name.split('.').pop() || 'jpg';
                const fileName = `b2b_pqr_${order.id}_${Date.now()}.${fileExt}`;
                const { error: uploadErr } = await supabase.storage
                    .from('delivery-evidence')
                    .upload(fileName, photoFile);

                if (!uploadErr) {
                    const { data: { publicUrl } } = supabase.storage
                        .from('delivery-evidence')
                        .getPublicUrl(fileName);
                    uploadedPhotoUrl = publicUrl;
                } else {
                    const { error: fallbackErr } = await supabase.storage
                        .from('evidence-photos')
                        .upload(fileName, photoFile);
                    if (!fallbackErr) {
                        const { data: { publicUrl } } = supabase.storage
                            .from('evidence-photos')
                            .getPublicUrl(fileName);
                        uploadedPhotoUrl = publicUrl;
                    }
                }
            }

            const resolvedClientId = clientId || clientProfile?.id || order.profile_id;
            let headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (getAuthHeaders) {
                headers = { ...headers, ...(await getAuthHeaders()) };
            } else {
                const { data: { session } } = await supabase.auth.getSession();
                if (session?.access_token) {
                    headers.Authorization = `Bearer ${session.access_token}`;
                }
            }

            const res = await fetch('/api/b2b/novelties', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    clientId: resolvedClientId,
                    branchId: branchId || null,
                    orderId: order.id,
                    reportType,
                    category: reportType === 'product' ? 'producto' : category,
                    orderItemId: reportType === 'product' ? selectedItemId : undefined,
                    affectedQty: reportType === 'product' ? Number(affectedQty) : undefined,
                    reason,
                    description: description.trim(),
                    photoUrl: uploadedPhotoUrl,
                }),
            });

            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(json.error || 'No se pudo registrar la novedad.');
            }

            setSubmittedSuccess(true);
            if (onSuccess) onSuccess();
        } catch (err: any) {
            console.error('Error submitting B2B novelty:', err);
            const msg = err?.message || 'Error al registrar la novedad. Intente nuevamente.';
            setModalError(msg);
            notifyToast(msg, 'error');
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen || !order) return null;

    const friendlyRef = order.friendly_id || getFriendlyOrderId(order);

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.65)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
                padding: '1rem',
            }}
        >
            <div
                style={{
                    backgroundColor: 'white',
                    borderRadius: '16px',
                    width: '100%',
                    maxWidth: '560px',
                    maxHeight: '90vh',
                    overflowY: 'auto',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                    border: '1px solid #E2E8F0',
                    display: 'flex',
                    flexDirection: 'column',
                }}
            >
                {/* Header */}
                <div
                    style={{
                        padding: '1.25rem 1.5rem',
                        borderBottom: '1px solid #F1F5F9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: '#F8FAFC',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div
                            style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: '8px',
                                backgroundColor: '#FEF3C7',
                                color: '#B45309',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            <AlertTriangle size={20} />
                        </div>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: '#0F172A' }}>
                                Reportar Novedad de Entrega
                            </h3>
                            <p style={{ margin: 0, fontSize: '0.75rem', color: '#475569', fontWeight: '600' }}>
                                {order.invoice_number ? `${order.invoice_number} · ` : ''}Pedido {friendlyRef} •{' '}
                                {order.branch_name || clientProfile?.company_name || clientProfile?.contact_name}
                            </p>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <RoleProcessGuide role="b2b_client" compact sectionTitle="Guía de Radicación" />
                        <button
                            onClick={onClose}
                            style={{
                                background: 'none',
                                border: 'none',
                                cursor: 'pointer',
                                color: '#475569',
                                padding: '4px',
                                borderRadius: '6px',
                            }}
                            title="Cerrar"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {submittedSuccess ? (
                    <div style={{ padding: '2.5rem 1.5rem', textAlign: 'center' }}>
                        <div
                            style={{
                                width: '56px',
                                height: '56px',
                                borderRadius: '50%',
                                backgroundColor: '#DCFCE7',
                                color: '#166534',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                margin: '0 auto 1rem',
                            }}
                        >
                            <CheckCircle2 size={32} />
                        </div>
                        <h4 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '900', color: '#166534' }}>
                            Novedad Registrada con Éxito
                        </h4>
                        <p style={{ color: '#475569', fontSize: '0.85rem', margin: '0.5rem 0 1.5rem', lineHeight: '1.5' }}>
                            Tu reporte ha sido asignado al equipo de <strong>Servicio al Cliente y Calidad FruFresco</strong>. Se evaluará el ajuste contable o reposición correspondiente para tu cuenta.
                        </p>
                        <button
                            onClick={onClose}
                            style={{
                                backgroundColor: '#0D7A57',
                                color: 'white',
                                border: 'none',
                                padding: '0.65rem 1.5rem',
                                borderRadius: '8px',
                                fontWeight: '800',
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                            }}
                        >
                            Entendido y Volver
                        </button>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} style={{ padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        {/* Scope selector */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                            <button
                                type="button"
                                onClick={() => setReportType('product')}
                                style={{
                                    padding: '8px',
                                    borderRadius: '8px',
                                    border: `1.5px solid ${reportType === 'product' ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: reportType === 'product' ? '#ECFDF5' : 'white',
                                    color: reportType === 'product' ? '#065F46' : '#334155',
                                    fontWeight: '800',
                                    fontSize: '0.8rem',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                }}
                            >
                                <Package size={16} /> Producto Específico
                            </button>
                            <button
                                type="button"
                                onClick={() => setReportType('general')}
                                style={{
                                    padding: '8px',
                                    borderRadius: '8px',
                                    border: `1.5px solid ${reportType === 'general' ? '#0D7A57' : '#CBD5E1'}`,
                                    backgroundColor: reportType === 'general' ? '#ECFDF5' : 'white',
                                    color: reportType === 'general' ? '#065F46' : '#334155',
                                    fontWeight: '800',
                                    fontSize: '0.8rem',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                }}
                            >
                                <FileText size={16} /> Reclamo General
                            </button>
                        </div>

                        {/* Category selector when general */}
                        {reportType === 'general' && (
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                    Categoría del reclamo *
                                </label>
                                <select
                                    value={category}
                                    onChange={(e) => setCategory(e.target.value as 'producto' | 'entrega' | 'facturacion')}
                                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', backgroundColor: 'white', color: '#0F172A', outline: 'none' }}
                                >
                                    <option value="entrega">Entrega / Logística y Horario</option>
                                    <option value="facturacion">Facturación / Precios o Documentos</option>
                                    <option value="producto">Calidad General de Productos</option>
                                </select>
                            </div>
                        )}

                        {/* Product selection if product scope */}
                        {reportType === 'product' && (
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                    Selecciona el producto afectado *
                                </label>
                                {loadingItems || (isLoadingDetail && orderItems.length === 0) ? (
                                    <div style={{ padding: '8px', textAlign: 'center', color: '#475569', fontSize: '0.8rem' }}>
                                        <Loader2 className="animate-spin" size={16} style={{ display: 'inline', marginRight: '6px' }} />
                                        Cargando productos del pedido...
                                    </div>
                                ) : (
                                    <select
                                        value={selectedItemId}
                                        onChange={(e) => {
                                            setSelectedItemId(e.target.value);
                                            const it = orderItems.find((i) => i.id === e.target.value);
                                            if (it) {
                                                const picked = Number(it.picked_quantity || 0);
                                                setAffectedQty(picked > 0 ? picked : Number(it.quantity || 0));
                                            }
                                        }}
                                        required
                                        style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', backgroundColor: 'white', color: '#0F172A', outline: 'none' }}
                                    >
                                        <option value="">Selecciona un producto...</option>
                                        {orderItems.map((item) => {
                                            const dispQty = Number(
                                                item.picked_quantity && Number(item.picked_quantity) > 0
                                                    ? item.picked_quantity
                                                    : item.quantity || 0
                                            );
                                            const unitLabel = item.unit || item.products?.unit_of_measure || '';
                                            return (
                                                <option key={item.id} value={item.id}>
                                                    {item.products?.name || item.nickname || 'Producto'} — {dispQty} {unitLabel} despachados
                                                </option>
                                            );
                                        })}
                                    </select>
                                )}
                            </div>
                        )}

                        {/* Quantity and Reason */}
                        <div style={{ display: 'grid', gridTemplateColumns: reportType === 'product' ? '1fr 1.5fr' : '1fr', gap: '10px' }}>
                            {reportType === 'product' && (
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                        Cantidad afectada *
                                    </label>
                                    <input
                                        type="number"
                                        step="0.1"
                                        min="0.1"
                                        value={affectedQty}
                                        onChange={(e) => setAffectedQty(e.target.value === '' ? '' : Number(e.target.value))}
                                        placeholder="Ej: 5"
                                        required
                                        style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', boxSizing: 'border-box', color: '#0F172A' }}
                                    />
                                    {selectedItem && (
                                        <span style={{ fontSize: '0.72rem', color: '#475569', marginTop: '2px', display: 'block' }}>
                                            Despachado: {maxDispatchedQty} {selectedItem.unit || selectedItem.products?.unit_of_measure || ''}
                                        </span>
                                    )}
                                </div>
                            )}

                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                    Motivo del reporte *
                                </label>
                                <select
                                    value={reason}
                                    onChange={(e) => setReason(e.target.value)}
                                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', backgroundColor: 'white', color: '#0F172A', outline: 'none' }}
                                >
                                    {NOVELTY_REASONS.map((r) => (
                                        <option key={r} value={r}>
                                            {r}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* Description */}
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                Detalle de lo ocurrido *
                            </label>
                            <textarea
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Indica con precisión lo que ocurrió (ej. 3 aguacates sobremadurados, caja húmeda, calibre inferior al acordado)..."
                                rows={3}
                                required
                                style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit', color: '#0F172A' }}
                            />
                        </div>

                        {/* Photo upload */}
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#334155', marginBottom: '4px', textTransform: 'uppercase' }}>
                                Foto de evidencia (Recomendado)
                            </label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <label
                                    style={{
                                        flex: 1,
                                        padding: '10px 14px',
                                        border: '1.5px dashed #CBD5E1',
                                        borderRadius: '8px',
                                        backgroundColor: '#F8FAFC',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px',
                                        color: '#334155',
                                        fontSize: '0.8rem',
                                        fontWeight: '700',
                                    }}
                                >
                                    <Camera size={16} />
                                    <span>{photoFile ? photoFile.name : 'Subir o tomar foto de evidencia'}</span>
                                    <input
                                        type="file"
                                        accept="image/*"
                                        onChange={handlePhotoSelect}
                                        style={{ display: 'none' }}
                                    />
                                </label>
                                {photoPreview && (
                                    <div style={{ width: '48px', height: '48px', borderRadius: '6px', overflow: 'hidden', border: '1px solid #CBD5E1', flexShrink: 0 }}>
                                        <img src={photoPreview} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    </div>
                                )}
                            </div>
                        </div>

                        {modalError && (
                            <div
                                style={{
                                    padding: '0.65rem 0.85rem',
                                    borderRadius: '8px',
                                    backgroundColor: '#FEF2F2',
                                    border: '1.5px solid #FCA5A5',
                                    color: '#991B1B',
                                    fontSize: '0.82rem',
                                    fontWeight: '700',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    marginTop: '0.5rem',
                                }}
                            >
                                <AlertTriangle size={16} style={{ flexShrink: 0, color: '#DC2626' }} />
                                <span>{modalError}</span>
                            </div>
                        )}

                        {/* Submit Button */}
                        <div style={{ display: 'flex', gap: '10px', marginTop: '0.5rem', paddingTop: '1rem', borderTop: '1px solid #F1F5F9' }}>
                            <button
                                type="button"
                                onClick={onClose}
                                style={{
                                    flex: 1,
                                    padding: '10px',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#F8FAFC',
                                    color: '#334155',
                                    fontWeight: '800',
                                    fontSize: '0.85rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="submit"
                                disabled={submitting}
                                style={{
                                    flex: 2,
                                    padding: '10px',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: '#0D7A57',
                                    color: 'white',
                                    fontWeight: '800',
                                    fontSize: '0.85rem',
                                    cursor: submitting ? 'not-allowed' : 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '8px',
                                    boxShadow: '0 4px 12px rgba(13, 122, 87, 0.2)',
                                }}
                            >
                                {submitting ? (
                                    <>
                                        <Loader2 className="animate-spin" size={16} /> Enviando reporte...
                                    </>
                                ) : (
                                    <>
                                        <UploadCloud size={16} /> Enviar Novedad a Calidad
                                    </>
                                )}
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
}
