'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
    ShieldCheck, AlertTriangle, Camera, CheckCircle2, Loader2,
    Package, ArrowLeft, Send, MessageCircle, FileText,
    Clock, Truck, Phone, User, Calendar,
    Sparkles, RefreshCw, Scale, Info, X
} from 'lucide-react';
import Link from 'next/link';
import { formatBogotaDate } from '@/lib/dateUtils';
import type { OrderWarrantyEvaluation } from '@/lib/pqrs/warrantyWindow';

interface OrderItemDto {
    id: string;
    product_id: string;
    name: string;
    accounting_id: number | null;
    quantity: number;
    unit: string;
    category?: string | null;
}

interface OrderDto {
    id: string;
    sequence_id: number | null;
    delivery_date: string | null;
    status: string;
    client_name: string;
    shipping_address?: string | null;
}

const NOVELTY_TYPES = [
    { id: 'averia', label: 'Avería / Producto magullado o golpeado', short: 'Golpeado / Magullado', icon: AlertTriangle, color: '#DC2626' },
    { id: 'fisiologia', label: 'Fisiología / Sobremaduro o pasado', short: 'Sobremaduro', icon: Sparkles, color: '#D97706' },
    { id: 'fitopatologia', label: 'Fitopatología / Pudrición o moho', short: 'Pudrición / Moho', icon: AlertTriangle, color: '#B91C1C' },
    { id: 'faltante', label: 'Faltante de kilos en pesaje / báscula', short: 'Faltante de peso', icon: Scale, color: '#0284C7' },
    { id: 'calibre', label: 'Calibre o especificación no conforme', short: 'Calibre incorrecto', icon: Package, color: '#7C3AED' },
    { id: 'cadena_frio', label: 'Cadena de frío / Daño térmico o deshidratación', short: 'Daño térmico', icon: Info, color: '#0891B2' },
    { id: 'otro', label: 'Otro motivo no especificado', short: 'Otro motivo', icon: FileText, color: '#64748B' }
];

const CARD_SHELL_STYLE: React.CSSProperties = {
    width: '100%',
    maxWidth: '560px',
    backgroundColor: '#FFFFFF',
    borderRadius: '24px',
    border: '1px solid #E5EBE6',
    boxShadow: '0 18px 40px -16px rgba(11, 79, 58, 0.12)',
    overflow: 'hidden',
    boxSizing: 'border-box',
};

const CLOSE_BTN_STYLE: React.CSSProperties = {
    width: '36px',
    height: '36px',
    borderRadius: '9999px',
    backgroundColor: '#F3F6F4',
    border: '1px solid #E2E8E4',
    color: '#334155',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
    transition: 'background-color 0.15s ease, color 0.15s ease',
};

const SECTION_LABEL_STYLE: React.CSSProperties = {
    display: 'block',
    fontSize: '0.72rem',
    fontWeight: 700,
    color: '#334155',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
};

function PqrsContent() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const orderIdParam = searchParams.get('id') || searchParams.get('order_id');

    const [order, setOrder] = useState<OrderDto | null>(null);
    const [orderItems, setOrderItems] = useState<OrderItemDto[]>([]);
    const [warranty, setWarranty] = useState<OrderWarrantyEvaluation | null>(null);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const [reportType, setReportType] = useState<'product' | 'general'>('product');
    const [selectedItemId, setSelectedItemId] = useState<string>('');
    const [reasonId, setReasonId] = useState<string>(NOVELTY_TYPES[0].id);
    const [affectedQtyStr, setAffectedQtyStr] = useState<string>('1');
    const [description, setDescription] = useState<string>('');
    const [contactName, setContactName] = useState<string>('');
    const [contactPhone, setContactPhone] = useState<string>('');
    const [resolutionPref, setResolutionPref] = useState<'reposicion' | 'nota_credito'>('reposicion');

    const [photoBase64, setPhotoBase64] = useState<string | null>(null);
    const [photoPreview, setPhotoPreview] = useState<string | null>(null);

    const [lookupQuery, setLookupQuery] = useState('');
    const [isSearching, setIsSearching] = useState(false);

    const [submitting, setSubmitting] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [ticketResult, setTicketResult] = useState<{
        ticketCode: string;
        productName?: string;
        affectedQty?: number;
        unit?: string;
        resolutionPref: string;
        reason: string;
    } | null>(null);

    const handleClose = () => {
        router.push('/');
    };

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const savedName = localStorage.getItem('checkout_name') || '';
        const savedPhone = localStorage.getItem('checkout_phone') || '';
        if (savedName) setContactName((prev) => prev || savedName);
        if (savedPhone) setContactPhone((prev) => prev || savedPhone);
    }, []);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const activeTag = document.activeElement?.tagName;
            if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
            router.push('/');
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [router]);

    useEffect(() => {
        const fetchOrderData = async (targetId: string) => {
            setLoading(true);
            setErrorMsg(null);
            try {
                const res = await fetch(`/api/pqrs/order?id=${encodeURIComponent(targetId)}`);
                const json = await res.json();

                if (!res.ok || json.error) {
                    setErrorMsg(json.error || 'No se encontró el pedido especificado.');
                    setOrder(null);
                    setOrderItems([]);
                    setWarranty(null);
                    return;
                }

                setOrder(json.order);
                setOrderItems(json.items || []);
                setWarranty(json.warranty || null);
                if (json.items && json.items.length > 0) {
                    setSelectedItemId(json.items[0].id);
                }
            } catch (err) {
                console.error('Error fetching order for PQRS:', err);
                setErrorMsg('Error de conexión al cargar el pedido. Intente de nuevo.');
            } finally {
                setLoading(false);
            }
        };

        if (orderIdParam) {
            fetchOrderData(orderIdParam);
        } else {
            setLoading(false);
        }
    }, [orderIdParam]);

    const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.onload = (event) => {
                const b64 = event.target?.result as string;
                setPhotoBase64(b64);
                setPhotoPreview(b64);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleClearPhoto = () => {
        setPhotoBase64(null);
        setPhotoPreview(null);
    };

    const selectedProduct = orderItems.find((i) => i.id === selectedItemId);
    const selectedReasonObj = NOVELTY_TYPES.find((r) => r.id === reasonId) || NOVELTY_TYPES[0];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!order?.id) return;
        setFormError(null);

        if (reportType === 'product') {
            if (!selectedProduct) {
                setFormError('Por favor selecciona el producto afectado.');
                return;
            }
            const numQty = parseFloat(affectedQtyStr.replace(',', '.'));
            if (isNaN(numQty) || numQty <= 0) {
                setFormError('Ingresa una cantidad válida mayor a cero.');
                return;
            }
            if (numQty > Number(selectedProduct.quantity)) {
                setFormError(`La cantidad afectada no puede superar lo despachado (${selectedProduct.quantity} ${selectedProduct.unit}).`);
                return;
            }
            if (!photoBase64) {
                setFormError('Por favor adjunta una fotografía clara de la novedad para tramitar tu garantía.');
                return;
            }
        }

        if (!description.trim()) {
            setFormError('Por favor ingresa una breve descripción de lo ocurrido.');
            return;
        }

        setSubmitting(true);
        try {
            const numQty = parseFloat(affectedQtyStr.replace(',', '.')) || 0;
            const res = await fetch('/api/pqrs/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    order_id: order.id,
                    report_type: reportType,
                    item_id: selectedProduct?.id,
                    product_id: selectedProduct?.product_id,
                    product_name: selectedProduct?.name,
                    reason: selectedReasonObj.label,
                    affected_qty: numQty,
                    unit: selectedProduct?.unit,
                    description: description.trim(),
                    contact_name: contactName.trim(),
                    contact_phone: contactPhone.trim(),
                    resolution_preference: resolutionPref,
                    photo_base64: photoBase64
                })
            });

            const result = await res.json();
            if (!res.ok || result.error) {
                throw new Error(result.error || 'Error al radicar la novedad.');
            }

            setTicketResult({
                ticketCode: result.ticket_code,
                productName: selectedProduct?.name,
                affectedQty: numQty,
                unit: selectedProduct?.unit,
                resolutionPref: result.resolution_preference,
                reason: selectedReasonObj.short
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error al enviar el reporte. Verifica tu conexión.';
            console.error('Error submitting PQRS:', err);
            setFormError(msg);
        } finally {
            setSubmitting(false);
        }
    };

    const handleSearchOrder = async (e: React.FormEvent) => {
        e.preventDefault();
        const clean = lookupQuery.trim();
        if (!clean) return;

        setIsSearching(true);
        setErrorMsg(null);
        try {
            const res = await fetch(`/api/pqrs/order?id=${encodeURIComponent(clean)}`);
            const json = await res.json();
            if (res.ok && json.order) {
                setOrder(json.order);
                setOrderItems(json.items || []);
                setWarranty(json.warranty || null);
                if (json.items?.length > 0) setSelectedItemId(json.items[0].id);
            } else {
                setWarranty(null);
                setErrorMsg(json.error || 'No se encontró ningún pedido con ese código.');
            }
        } catch {
            setErrorMsg('Error al buscar el pedido.');
        } finally {
            setIsSearching(false);
        }
    };

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', textAlign: 'center' }}>
                <div style={{ width: '56px', height: '56px', borderRadius: '16px', backgroundColor: '#FFFFFF', border: '1px solid #E5EBE6', boxShadow: '0 8px 20px rgba(11, 79, 58, 0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1rem' }}>
                    <Loader2 size={28} color="#0B4F3A" className="pqrs-spin" />
                </div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0F172A', margin: 0, fontFamily: 'var(--font-outfit), sans-serif' }}>
                    Cargando tu pedido
                </h3>
                <p style={{ fontSize: '0.82rem', color: '#64748B', marginTop: '0.35rem', maxWidth: '280px', lineHeight: 1.45 }}>
                    Consultando los productos de tu entrega para tu garantía de frescura...
                </p>
                <style jsx global>{`
                    .pqrs-spin { animation: pqrsSpin 1s linear infinite; }
                    @keyframes pqrsSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                `}</style>
            </div>
        );
    }

    if (ticketResult) {
        const friendlyNum = order?.sequence_id ? `#PED-${order.sequence_id}` : `#${order?.id?.slice(0, 8)}`;
        const waMessage = encodeURIComponent(
            `Hola FruFresco, acabo de reportar la garantía *${ticketResult.ticketCode}* sobre mi pedido *${friendlyNum}*.\n` +
            `• Producto: ${ticketResult.productName || 'Novedad de entrega'}\n` +
            `• Cantidad: ${ticketResult.affectedQty || ''} ${ticketResult.unit || ''}\n` +
            `• Motivo: ${ticketResult.reason}\n` +
            `• Preferencia: ${ticketResult.resolutionPref}\n` +
            `¿Me confirman la recepción?`
        );

        return (
            <main style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', padding: 'clamp(1rem, 4vw, 2.25rem) 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflowX: 'hidden', boxSizing: 'border-box' }}>
                <div style={{ ...CARD_SHELL_STYLE, maxWidth: '460px', animation: 'pqrsFadeIn 0.25s ease-out' }}>
                    <div style={{ background: 'linear-gradient(135deg, #0B4F3A 0%, #0D7A57 100%)', color: '#FFFFFF', padding: '1.5rem 1.5rem 1.35rem', textAlign: 'center', position: 'relative' }}>
                        <button
                            type="button"
                            onClick={handleClose}
                            aria-label="Cerrar y volver a la tienda"
                            style={{
                                position: 'absolute',
                                top: '14px',
                                right: '14px',
                                width: '34px',
                                height: '34px',
                                borderRadius: '9999px',
                                backgroundColor: 'rgba(255,255,255,0.16)',
                                border: '1px solid rgba(255,255,255,0.28)',
                                color: '#FFFFFF',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                            }}
                        >
                            <X size={18} />
                        </button>

                        <div style={{ width: '52px', height: '52px', margin: '0 auto 0.7rem', backgroundColor: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.24)', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <CheckCircle2 size={28} color="#A7F3D0" strokeWidth={2.3} />
                        </div>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: 700, fontFamily: 'var(--font-outfit), sans-serif', margin: 0, color: '#FFFFFF' }}>
                            Garantía Recibida
                        </h2>
                        <p style={{ fontSize: '0.8rem', color: 'rgba(220, 252, 231, 0.92)', margin: '0.3rem 0 0' }}>
                            Nuestro equipo de calidad ya está revisando tu caso
                        </p>
                    </div>

                    <div style={{ padding: '1.35rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        <div style={{ backgroundColor: '#F6F8F5', border: '1px solid #E5EBE6', borderRadius: '16px', padding: '0.95rem', textAlign: 'center' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block' }}>
                                Código de seguimiento
                            </span>
                            <div style={{ fontSize: '1.45rem', fontWeight: 900, fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', letterSpacing: '0.05em', color: '#0B4F3A', marginTop: '4px', userSelect: 'all' }}>
                                {ticketResult.ticketCode}
                            </div>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px', marginTop: '8px', backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '9999px', fontSize: '11px', fontWeight: 600, color: '#92400E' }}>
                                <Clock size={12} color="#D97706" />
                                En revisión prioritaria
                            </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.82rem', color: '#475569', borderTop: '1px solid #EEF2EF', borderBottom: '1px solid #EEF2EF', padding: '0.85rem 0' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                <span style={{ color: '#64748B' }}>Pedido:</span>
                                <span style={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0F172A' }}>{friendlyNum}</span>
                            </div>
                            {ticketResult.productName && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ color: '#64748B' }}>Producto:</span>
                                    <span style={{ fontWeight: 700, color: '#0F172A', textAlign: 'right' }}>{ticketResult.productName}</span>
                                </div>
                            )}
                            {Boolean(ticketResult.affectedQty) && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ color: '#64748B' }}>Cantidad:</span>
                                    <span style={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0F172A' }}>{ticketResult.affectedQty} {ticketResult.unit}</span>
                                </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                <span style={{ color: '#64748B' }}>Solución elegida:</span>
                                <span style={{ fontWeight: 700, color: '#0B4F3A', backgroundColor: '#ECFDF5', padding: '2px 8px', borderRadius: '6px', border: '1px solid #D1FAE5' }}>
                                    {ticketResult.resolutionPref}
                                </span>
                            </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                            <a
                                href={`https://wa.me/573167022898?text=${waMessage}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ width: '100%', minHeight: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '0.75rem 1rem', backgroundColor: '#25D366', color: '#FFFFFF', borderRadius: '12px', fontWeight: 700, fontSize: '0.9rem', textDecoration: 'none', boxSizing: 'border-box', boxShadow: '0 4px 12px rgba(37, 211, 102, 0.22)' }}
                            >
                                <MessageCircle size={18} />
                                Confirmar por WhatsApp
                            </a>

                            <Link
                                href="/"
                                style={{ width: '100%', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '0.65rem 1rem', backgroundColor: '#F3F6F4', color: '#334155', borderRadius: '12px', fontWeight: 600, fontSize: '0.84rem', textDecoration: 'none', boxSizing: 'border-box' }}
                            >
                                <ArrowLeft size={15} />
                                Volver a la tienda
                            </Link>
                        </div>
                    </div>
                </div>
                <style jsx global>{`
                    @keyframes pqrsFadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }
                `}</style>
            </main>
        );
    }

    if (!order) {
        return (
            <main style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', padding: 'clamp(1rem, 4vw, 2.25rem) 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflowX: 'hidden', boxSizing: 'border-box' }}>
                <div style={{ ...CARD_SHELL_STYLE, maxWidth: '460px', padding: 'clamp(1.25rem, 4vw, 1.65rem)', display: 'flex', flexDirection: 'column', gap: '1.25rem', position: 'relative' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{ width: '44px', height: '44px', borderRadius: '14px', backgroundColor: '#ECFDF5', border: '1px solid #D1FAE5', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0B4F3A', flexShrink: 0 }}>
                                <ShieldCheck size={22} />
                            </div>
                            <div>
                                <h1 style={{ fontSize: '1.2rem', fontWeight: 800, fontFamily: 'var(--font-outfit), sans-serif', color: '#0F172A', margin: 0, lineHeight: 1.2 }}>
                                    Garantía de Frescura
                                </h1>
                                <p style={{ fontSize: '0.8rem', color: '#64748B', margin: '3px 0 0', lineHeight: 1.4 }}>
                                    Ingresa el número de tu pedido para reportar una novedad.
                                </p>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={handleClose}
                            aria-label="Cerrar y volver a la tienda"
                            style={CLOSE_BTN_STYLE}
                        >
                            <X size={18} />
                        </button>
                    </div>

                    <form onSubmit={handleSearchOrder} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ position: 'relative' }}>
                            <input
                                type="text"
                                placeholder="Ej: 2595 o código de pedido"
                                value={lookupQuery}
                                onChange={(e) => setLookupQuery(e.target.value)}
                                className="pqrs-input"
                                style={{ width: '100%', padding: '0.8rem 2.6rem 0.8rem 1rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', fontWeight: 600, color: '#0F172A', outline: 'none', fontFamily: 'monospace', boxSizing: 'border-box' }}
                            />
                            {lookupQuery && (
                                <button
                                    type="button"
                                    onClick={() => setLookupQuery('')}
                                    aria-label="Limpiar búsqueda"
                                    style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', minWidth: '36px', minHeight: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                >
                                    <X size={16} />
                                </button>
                            )}
                        </div>

                        <button
                            type="submit"
                            disabled={isSearching || !lookupQuery.trim()}
                            style={{ width: '100%', minHeight: '46px', padding: '0.75rem 1rem', backgroundColor: '#0B4F3A', color: '#FFFFFF', border: 'none', borderRadius: '12px', fontWeight: 700, fontSize: '0.92rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: (isSearching || !lookupQuery.trim()) ? 'not-allowed' : 'pointer', opacity: (isSearching || !lookupQuery.trim()) ? 0.55 : 1, boxSizing: 'border-box' }}
                        >
                            {isSearching ? <Loader2 size={16} className="pqrs-spin" /> : <ShieldCheck size={16} />}
                            Buscar pedido
                        </button>
                    </form>

                    {errorMsg && (
                        <div style={{ padding: '0.75rem', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', fontSize: '0.8rem', color: '#B91C1C', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <AlertTriangle size={16} color="#EF4444" style={{ flexShrink: 0 }} />
                            <span>{errorMsg}</span>
                        </div>
                    )}

                    <div style={{ borderTop: '1px solid #EEF2EF', paddingTop: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.76rem', color: '#64748B' }}>
                            ¿Prefieres volver al mercado?
                        </span>
                        <button
                            type="button"
                            onClick={handleClose}
                            style={{ background: 'none', border: 'none', color: '#0B4F3A', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                        >
                            <ArrowLeft size={14} /> Volver a la tienda
                        </button>
                    </div>
                </div>
                <style jsx global>{`
                    .pqrs-input:focus { border-color: #0B4F3A !important; background-color: #FFFFFF !important; box-shadow: 0 0 0 3px rgba(11, 79, 58, 0.12); }
                    .pqrs-spin { animation: pqrsSpin 1s linear infinite; }
                    @keyframes pqrsSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                `}</style>
            </main>
        );
    }

    const friendlyNum = order.sequence_id ? `#PED-${order.sequence_id}` : `#${order.id.slice(0, 8)}`;

    if (warranty && !warranty.eligible) {
        const waHelpMessage = encodeURIComponent(
            `Hola FruFresco, necesito ayuda con la garantía de mi pedido *${friendlyNum}* (${order.client_name}).`
        );
        const formattedDelivery = formatBogotaDate(order.delivery_date, { dateStyle: 'medium' }, 'Sin fecha');
        const badgeLabel =
            warranty.status === 'not_delivered_yet'
                ? 'Pedido aún no entregado'
                : warranty.status === 'expired'
                    ? 'Ventana de 24h finalizada'
                    : 'Pedido no elegible';

        return (
            <main style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', padding: 'clamp(1rem, 4vw, 2.25rem) 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflowX: 'hidden', boxSizing: 'border-box' }}>
                <div style={{ ...CARD_SHELL_STYLE, maxWidth: '480px', padding: 'clamp(1.25rem, 4vw, 1.65rem)', display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{ width: '44px', height: '44px', borderRadius: '14px', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#B45309', flexShrink: 0 }}>
                                <Clock size={22} />
                            </div>
                            <div>
                                <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#B45309', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block' }}>
                                    {badgeLabel}
                                </span>
                                <h1 style={{ fontSize: '1.15rem', fontWeight: 800, fontFamily: 'var(--font-outfit), sans-serif', color: '#0F172A', margin: '2px 0 0', lineHeight: 1.2 }}>
                                    Garantía de Frescura (24h)
                                </h1>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={handleClose}
                            aria-label="Cerrar y volver a la tienda"
                            style={CLOSE_BTN_STYLE}
                        >
                            <X size={18} />
                        </button>
                    </div>

                    <div style={{ backgroundColor: '#F6F8F5', border: '1px solid #E5EBE6', borderRadius: '14px', padding: '0.85rem 1rem', fontSize: '0.82rem', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontWeight: 700, color: '#0F172A' }}>{order.client_name}</span>
                            <span style={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0B4F3A' }}>{friendlyNum}</span>
                        </div>
                        <span style={{ fontSize: '0.76rem', color: '#64748B' }}>
                            Entrega programada: {formattedDelivery}
                        </span>
                    </div>

                    <p style={{ margin: 0, fontSize: '0.88rem', color: '#334155', lineHeight: 1.55 }}>
                        {warranty.message}
                    </p>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingTop: '0.2rem' }}>
                        <a
                            href={`https://wa.me/573167022898?text=${waHelpMessage}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ width: '100%', minHeight: '46px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '0.75rem 1rem', backgroundColor: '#25D366', color: '#FFFFFF', borderRadius: '12px', fontWeight: 700, fontSize: '0.9rem', textDecoration: 'none', boxSizing: 'border-box', boxShadow: '0 4px 12px rgba(37, 211, 102, 0.22)' }}
                        >
                            <MessageCircle size={18} />
                            Hablar con soporte por WhatsApp
                        </a>

                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    setOrder(null);
                                    setOrderItems([]);
                                    setWarranty(null);
                                    setErrorMsg(null);
                                    setLookupQuery('');
                                }}
                                style={{ flex: 1, minWidth: '140px', minHeight: '42px', backgroundColor: '#F3F6F4', border: '1px solid #E2E8E4', borderRadius: '12px', color: '#334155', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
                            >
                                Buscar otro pedido
                            </button>
                            <button
                                type="button"
                                onClick={handleClose}
                                style={{ flex: 1, minWidth: '140px', minHeight: '42px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8E4', borderRadius: '12px', color: '#0B4F3A', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                            >
                                <ArrowLeft size={14} />
                                Volver a la tienda
                            </button>
                        </div>
                    </div>
                </div>
            </main>
        );
    }

    return (
        <main style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', padding: 'clamp(1rem, 3vw, 2rem) clamp(0.75rem, 3vw, 1.5rem)', overflowX: 'hidden', boxSizing: 'border-box' }}>
            <div style={{ width: '100%', maxWidth: '560px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div style={CARD_SHELL_STYLE}>
                    {/* Cabecera Editorial Limpia con Salida Directa */}
                    <header style={{ padding: 'clamp(1.15rem, 3.5vw, 1.5rem) clamp(1.15rem, 3.5vw, 1.5rem) 1.1rem', borderBottom: '1px solid #EEF2EF', backgroundColor: '#FFFFFF' }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '0.45rem' }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 700, color: '#0B4F3A' }}>
                                        <ShieldCheck size={15} color="#0D7A57" />
                                        Garantía de Frescura
                                    </span>
                                    <span style={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontSize: '0.75rem', fontWeight: 700, color: '#334155', backgroundColor: '#F3F6F4', padding: '2px 8px', borderRadius: '6px', border: '1px solid #E2E8E4' }}>
                                        {friendlyNum}
                                    </span>
                                </div>

                                <h1 style={{ fontSize: 'clamp(1.15rem, 4vw, 1.38rem)', fontWeight: 800, fontFamily: 'var(--font-outfit), sans-serif', color: '#0F172A', margin: 0, lineHeight: 1.2 }}>
                                    Cuéntanos qué pasó con tu pedido
                                </h1>
                                <p style={{ fontSize: '0.82rem', color: '#64748B', margin: '4px 0 0', lineHeight: 1.4 }}>
                                    Lo revisamos hoy mismo y te respondemos con reposición o nota crédito.
                                </p>
                            </div>

                            <button
                                type="button"
                                onClick={handleClose}
                                aria-label="Cerrar y volver a la tienda"
                                title="Cerrar y volver a la tienda"
                                style={CLOSE_BTN_STYLE}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Tira compacta de contexto del pedido */}
                        <div style={{ marginTop: '0.9rem', padding: '0.6rem 0.85rem', backgroundColor: '#F6F8F5', borderRadius: '12px', border: '1px solid #E8EDE9', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4rem 1rem', fontSize: '0.78rem', color: '#475569' }}>
                            <span style={{ fontWeight: 700, color: '#0F172A' }}>{order.client_name}</span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontVariantNumeric: 'tabular-nums' }}>
                                <Calendar size={13} color="#64748B" />
                                Entrega: {formatBogotaDate(order.delivery_date, { dateStyle: 'medium' }, 'Sin fecha')}
                            </span>
                            {order.shipping_address && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minWidth: 0, maxWidth: '100%' }}>
                                    <Truck size={13} color="#64748B" style={{ flexShrink: 0 }} />
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{order.shipping_address}</span>
                                </span>
                            )}
                        </div>
                    </header>

                    {/* Formulario Unificado */}
                    <form onSubmit={handleSubmit} style={{ padding: 'clamp(1.15rem, 3.5vw, 1.5rem)', display: 'flex', flexDirection: 'column', gap: '1.25rem', boxSizing: 'border-box' }}>
                        {/* 1. Tipo de Novedad */}
                        <div>
                            <label style={{ ...SECTION_LABEL_STYLE, marginBottom: '0.5rem' }}>
                                ¿Qué quieres reportar?
                            </label>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', backgroundColor: '#F3F6F4', padding: '4px', borderRadius: '12px', border: '1px solid #E5EBE6' }}>
                                <button
                                    type="button"
                                    onClick={() => setReportType('product')}
                                    style={{
                                        minHeight: '44px',
                                        padding: '0.5rem 0.75rem',
                                        borderRadius: '9px',
                                        border: 'none',
                                        fontSize: '0.8rem',
                                        fontWeight: 700,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s',
                                        backgroundColor: reportType === 'product' ? '#FFFFFF' : 'transparent',
                                        color: reportType === 'product' ? '#0B4F3A' : '#64748B',
                                        boxShadow: reportType === 'product' ? '0 1px 3px rgba(15, 23, 42, 0.08)' : 'none'
                                    }}
                                >
                                    <Package size={15} />
                                    Un producto
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setReportType('general')}
                                    style={{
                                        minHeight: '44px',
                                        padding: '0.5rem 0.75rem',
                                        borderRadius: '9px',
                                        border: 'none',
                                        fontSize: '0.8rem',
                                        fontWeight: 700,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s',
                                        backgroundColor: reportType === 'general' ? '#FFFFFF' : 'transparent',
                                        color: reportType === 'general' ? '#0B4F3A' : '#64748B',
                                        boxShadow: reportType === 'general' ? '0 1px 3px rgba(15, 23, 42, 0.08)' : 'none'
                                    }}
                                >
                                    <Truck size={15} />
                                    La entrega
                                </button>
                            </div>
                        </div>

                        {/* 2. Selector de Producto (sin tarjeta redundante) */}
                        {reportType === 'product' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <label style={SECTION_LABEL_STYLE}>
                                        Producto afectado
                                    </label>
                                    <span style={{ fontSize: '11px', fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', color: '#64748B' }}>
                                        {orderItems.length} productos en tu pedido
                                    </span>
                                </div>

                                <select
                                    value={selectedItemId}
                                    onChange={(e) => setSelectedItemId(e.target.value)}
                                    className="pqrs-input"
                                    style={{ width: '100%', minHeight: '46px', padding: '0.65rem 0.85rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', fontWeight: 600, color: '#0F172A', outline: 'none', boxSizing: 'border-box' }}
                                >
                                    {orderItems.map((itm) => (
                                        <option key={itm.id} value={itm.id}>
                                            {itm.accounting_id ? `#${itm.accounting_id} ` : ''}{itm.name} — ({itm.quantity} {itm.unit})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* 3. Motivo (2 columnas holgadas sin truncado) */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <label style={SECTION_LABEL_STYLE}>
                                ¿Cuál fue el inconveniente?
                            </label>
                            <div className="pqrs-reasons-grid">
                                {NOVELTY_TYPES.map((nt) => {
                                    const Icon = nt.icon;
                                    const isSelected = reasonId === nt.id;
                                    return (
                                        <button
                                            key={nt.id}
                                            type="button"
                                            onClick={() => setReasonId(nt.id)}
                                            style={{
                                                minHeight: '46px',
                                                padding: '0.55rem 0.75rem',
                                                borderRadius: '12px',
                                                textAlign: 'left',
                                                border: isSelected ? '1.5px solid #0B4F3A' : '1px solid #E2E8E4',
                                                backgroundColor: isSelected ? '#ECFDF5' : '#F8FAF8',
                                                color: isSelected ? '#0B4F3A' : '#334155',
                                                fontSize: '0.8rem',
                                                fontWeight: isSelected ? 700 : 600,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                cursor: 'pointer',
                                                lineHeight: 1.25,
                                                transition: 'all 0.15s'
                                            }}
                                        >
                                            <Icon size={15} color={nt.color} style={{ flexShrink: 0 }} />
                                            <span>{nt.short}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* 4. Cantidad Afectada */}
                        {reportType === 'product' && selectedProduct && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
                                    <label style={SECTION_LABEL_STYLE}>
                                        Cantidad afectada
                                    </label>
                                    <span style={{ fontSize: '11px', color: '#64748B', fontVariantNumeric: 'tabular-nums' }}>
                                        Pedido original: <strong>{selectedProduct.quantity} {selectedProduct.unit}</strong>
                                    </span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        value={affectedQtyStr}
                                        onChange={(e) => {
                                            const raw = e.target.value.replace(/[^0-9.,]/g, '');
                                            setAffectedQtyStr(raw);
                                        }}
                                        className="pqrs-input"
                                        style={{ flex: 1, minHeight: '46px', padding: '0.65rem 0.85rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#0F172A', textAlign: 'right', outline: 'none', boxSizing: 'border-box' }}
                                    />
                                    <span style={{ minHeight: '46px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0 0.85rem', backgroundColor: '#F3F6F4', border: '1px solid #E2E8E4', borderRadius: '12px', fontSize: '0.82rem', fontFamily: 'monospace', fontWeight: 700, color: '#334155', minWidth: '64px', boxSizing: 'border-box' }}>
                                        {selectedProduct.unit}
                                    </span>
                                </div>
                            </div>
                        )}

                        {/* 5. Fotografía de Evidencia */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <label style={SECTION_LABEL_STYLE}>
                                Foto del producto {reportType === 'product' ? '(Obligatoria)' : '(Opcional)'}
                            </label>

                            {!photoPreview ? (
                                <label style={{ border: '1.5px dashed #CBD5E1', backgroundColor: '#F8FAF8', borderRadius: '14px', padding: '1.15rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', cursor: 'pointer', transition: 'border-color 0.15s' }}>
                                    <div style={{ width: '42px', height: '42px', borderRadius: '12px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8E4', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0B4F3A', flexShrink: 0 }}>
                                        <Camera size={20} />
                                    </div>
                                    <div style={{ textAlign: 'left' }}>
                                        <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#0F172A', display: 'block' }}>
                                            Tomar foto o subir desde galería
                                        </span>
                                        <span style={{ fontSize: '11px', color: '#64748B' }}>
                                            JPG, PNG o WebP
                                        </span>
                                    </div>
                                    <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        onChange={handlePhotoChange}
                                        style={{ display: 'none' }}
                                    />
                                </label>
                            ) : (
                                <div style={{ position: 'relative', borderRadius: '14px', overflow: 'hidden', border: '1px solid #E2E8E4', backgroundColor: '#0F172A' }}>
                                    <img
                                        src={photoPreview}
                                        alt="Evidencia cargada"
                                        style={{ width: '100%', height: '180px', objectFit: 'cover', display: 'block' }}
                                    />
                                    <div style={{ position: 'absolute', bottom: '8px', left: '8px', padding: '4px 10px', borderRadius: '8px', backgroundColor: 'rgba(15, 23, 42, 0.78)', color: '#FFFFFF', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <CheckCircle2 size={13} color="#34D399" />
                                        Foto adjunta
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleClearPhoto}
                                        aria-label="Eliminar foto"
                                        style={{ position: 'absolute', top: '8px', right: '8px', width: '34px', height: '34px', borderRadius: '50%', border: 'none', backgroundColor: 'rgba(220, 38, 38, 0.92)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                                        title="Eliminar foto"
                                    >
                                        <X size={16} />
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* 6. Compensación Deseada */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <label style={SECTION_LABEL_STYLE}>
                                ¿Cómo prefieres que lo resolvamos?
                            </label>
                            <div className="pqrs-two-col">
                                <button
                                    type="button"
                                    onClick={() => setResolutionPref('reposicion')}
                                    style={{
                                        minHeight: '54px',
                                        padding: '0.75rem 0.85rem',
                                        borderRadius: '12px',
                                        border: resolutionPref === 'reposicion' ? '1.5px solid #0B4F3A' : '1px solid #E2E8E4',
                                        backgroundColor: resolutionPref === 'reposicion' ? '#ECFDF5' : '#F8FAF8',
                                        textAlign: 'left',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s'
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 700, color: resolutionPref === 'reposicion' ? '#0B4F3A' : '#0F172A', marginBottom: '3px' }}>
                                        <RefreshCw size={14} color={resolutionPref === 'reposicion' ? '#0B4F3A' : '#64748B'} />
                                        Reposición Express
                                    </div>
                                    <p style={{ fontSize: '11.5px', color: '#64748B', lineHeight: 1.35, margin: 0 }}>
                                        Te enviamos el producto nuevo en la próxima ruta.
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setResolutionPref('nota_credito')}
                                    style={{
                                        minHeight: '54px',
                                        padding: '0.75rem 0.85rem',
                                        borderRadius: '12px',
                                        border: resolutionPref === 'nota_credito' ? '1.5px solid #0B4F3A' : '1px solid #E2E8E4',
                                        backgroundColor: resolutionPref === 'nota_credito' ? '#ECFDF5' : '#F8FAF8',
                                        textAlign: 'left',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s'
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 700, color: resolutionPref === 'nota_credito' ? '#0B4F3A' : '#0F172A', marginBottom: '3px' }}>
                                        <FileText size={14} color={resolutionPref === 'nota_credito' ? '#0B4F3A' : '#64748B'} />
                                        Nota Crédito / Saldo
                                    </div>
                                    <p style={{ fontSize: '11.5px', color: '#64748B', lineHeight: 1.35, margin: 0 }}>
                                        Descuento directo aplicado a tu pedido o próxima compra.
                                    </p>
                                </button>
                            </div>
                        </div>

                        {/* 7. Detalle de la Novedad */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                            <label style={SECTION_LABEL_STYLE}>
                                Cuéntanos brevemente qué ocurrió
                            </label>
                            <textarea
                                rows={3}
                                placeholder="Ej: Llegaron 3 tomates golpeados en la parte inferior de la bolsa..."
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="pqrs-input"
                                style={{ width: '100%', padding: '0.75rem 0.85rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', color: '#0F172A', lineHeight: 1.5, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }}
                            />
                        </div>

                        {/* 8. Datos de Contacto */}
                        <div className="pqrs-two-col">
                            <div>
                                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                    Tu nombre
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <User size={15} color="#94A3B8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                    <input
                                        type="text"
                                        placeholder="Tu nombre"
                                        value={contactName}
                                        onChange={(e) => setContactName(e.target.value)}
                                        className="pqrs-input"
                                        style={{ width: '100%', minHeight: '44px', padding: '0.55rem 0.75rem 0.55rem 2.25rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', fontWeight: 500, color: '#0F172A', outline: 'none', boxSizing: 'border-box' }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                    WhatsApp de contacto
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <Phone size={15} color="#94A3B8" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                    <input
                                        type="tel"
                                        placeholder="310 000 0000"
                                        value={contactPhone}
                                        onChange={(e) => setContactPhone(e.target.value)}
                                        className="pqrs-input"
                                        style={{ width: '100%', minHeight: '44px', padding: '0.55rem 0.75rem 0.55rem 2.25rem', backgroundColor: '#F8FAF8', border: '1px solid #CBD5E1', borderRadius: '12px', fontSize: '16px', fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 500, color: '#0F172A', outline: 'none', boxSizing: 'border-box' }}
                                    />
                                </div>
                            </div>
                        </div>

                        {formError && (
                            <div style={{ padding: '0.75rem', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', fontSize: '0.8rem', color: '#B91C1C', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                <AlertTriangle size={16} color="#EF4444" style={{ flexShrink: 0, marginTop: '2px' }} />
                                <span>{formError}</span>
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingTop: '0.25rem' }}>
                            <button
                                type="submit"
                                disabled={submitting}
                                style={{ width: '100%', minHeight: '48px', padding: '0.85rem 1rem', backgroundColor: '#0B4F3A', color: '#FFFFFF', border: 'none', borderRadius: '12px', fontWeight: 700, fontSize: '0.95rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: submitting ? 'not-allowed' : 'pointer', opacity: submitting ? 0.55 : 1, boxShadow: '0 8px 20px rgba(11, 79, 58, 0.22)', boxSizing: 'border-box' }}
                            >
                                {submitting ? (
                                    <>
                                        <Loader2 size={16} className="pqrs-spin" />
                                        Enviando reporte...
                                    </>
                                ) : (
                                    <>
                                        <Send size={16} />
                                        Enviar reporte de garantía
                                    </>
                                )}
                            </button>

                            <button
                                type="button"
                                onClick={handleClose}
                                style={{ width: '100%', minHeight: '40px', background: 'none', border: 'none', color: '#64748B', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                            >
                                <ArrowLeft size={14} />
                                Cancelar y volver a la tienda
                            </button>
                        </div>
                    </form>
                </div>

                <footer style={{ textAlign: 'center', padding: '0.35rem 0 0.75rem', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <p style={{ fontSize: '11px', color: '#64748B', fontWeight: 500, margin: 0 }}>
                        FruFresco · Garantía de Frescura · Soporte WhatsApp <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>+57 316 702 2898</span>
                    </p>
                </footer>
            </div>

            <style jsx global>{`
                .pqrs-reasons-grid {
                    display: grid;
                    grid-template-columns: repeat(2, minmax(0, 1fr));
                    gap: 8px;
                }
                .pqrs-two-col {
                    display: grid;
                    grid-template-columns: repeat(2, minmax(0, 1fr));
                    gap: 10px;
                }
                .pqrs-input:focus {
                    border-color: #0B4F3A !important;
                    background-color: #FFFFFF !important;
                    box-shadow: 0 0 0 3px rgba(11, 79, 58, 0.12);
                }
                .pqrs-spin {
                    animation: pqrsSpin 1s linear infinite;
                }
                @keyframes pqrsSpin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
                @media (max-width: 520px) {
                    .pqrs-reasons-grid,
                    .pqrs-two-col {
                        grid-template-columns: 1fr;
                    }
                }
            `}</style>
        </main>
    );
}

export default function PqrsPage() {
    return (
        <Suspense fallback={
            <div style={{ minHeight: '100vh', backgroundColor: '#F6F8F5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Loader2 size={32} color="#0B4F3A" />
            </div>
        }>
            <PqrsContent />
        </Suspense>
    );
}
