'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { getOrderSpaceDisplayLabel } from '@/lib/stagingSpaceAllocator';
import { reportErrorToBlackBox } from '@/lib/telemetry/gembaBlackBox';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import { resolveRectificationShortageRca } from '@/lib/ops/rectificacionHelpers';
import { formatBogotaDate } from '@/lib/dateUtils';
import { 
  ArrowLeft, 
  Info, 
  CheckCircle2, 
  Circle, 
  Camera, 
  FileText, 
  X, 
  PackageCheck,
  Truck, 
  Check, 
  UserCheck, 
  ShieldCheck, 
  Lock, 
  AlertTriangle,
  AlertCircle,
  Printer,
  RotateCcw,
  Edit3
} from 'lucide-react';

interface MerchandiseItem {
    id: string;
    product_id?: string;
    product_name: string;
    quantity: number;
    unit: string;
    unit_price?: number;
    checked: boolean;
    is_shortage?: boolean;
    actual_quantity?: number;
    initial_picked_quantity?: number;
    shortage_reason?: string;
    quality_status?: string | null;
    quality_notes?: string | null;
    picked_at?: string | null;
}

interface OrderStop {
    id: string;
    order_id: string;
    sequence_id?: number | string;
    client_id?: string;
    customer_name: string;
    stop_number: number;
    location: string;
    crates_count: number;
    is_invoiced_fac_imp?: boolean;
    is_off_agreement_split?: boolean;
    items: MerchandiseItem[];
    is_validated: boolean;
    has_shortages?: boolean;
}

export default function RouteRectificationDetailPage() {
    const { routeId } = useParams();
    const router = useRouter();
    const { profile } = useAuth();

    const [loading, setLoading] = useState(true);
    const [vehiclePlate, setVehiclePlate] = useState('SIN PLACA');
    const [driverName, setDriverName] = useState('Sin Asignar');
    const [certifiedMeta, setCertifiedMeta] = useState<{
        status: string;
        isCertifiedComplete: boolean;
        rectifiedByName: string | null;
        rectifiedAt: string | null;
        checkMode: string | null;
        checkEvidenceUrl: string | null;
        shortagesCount: number;
    } | null>(null);
    const [stops, setStops] = useState<OrderStop[]>([]);
    
    // Modal Chequeo Manual por Papel
    const [showPaperModal, setShowPaperModal] = useState(false);
    const [checkerName, setCheckerName] = useState('');
    const [paperPhotoUrl, setPaperPhotoUrl] = useState<string | null>(null);
    const [uploadingPhoto, setUploadingPhoto] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Modal Declaración de Faltante en Muelle por Escasez / Agotado
    const [showShortageModal, setShowShortageModal] = useState(false);
    const [selectedShortageItem, setSelectedShortageItem] = useState<{
        stopId: string;
        item: MerchandiseItem;
        customerName: string;
        orderId: string;
    } | null>(null);
    const [shortageLoadedQty, setShortageLoadedQty] = useState<string>('0');
    const [shortageReason, setShortageReason] = useState<string>('Desabastecimiento en Plaza / Agotado Corabastos');

    // Modal Certificación de Salida Completa
    const [showCertificationModal, setShowCertificationModal] = useState(false);
    const [certifiedAgreed, setCertifiedAgreed] = useState(false);
    const [submittingCertification, setSubmittingCertification] = useState(false);
    const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Autocompletar nombre de usuario desde la sesión activa
    useEffect(() => {
        if (profile) {
            const activeUserDisplayName = profile.contact_name || profile.company_name || (profile as any).email || '';
            if (activeUserDisplayName && (!checkerName || checkerName.trim() === '')) {
                setCheckerName(activeUserDisplayName);
            }
        }
    }, [profile]);

    useEffect(() => {
        fetchRouteDetail();
    }, [routeId]);

    const fetchRouteDetail = async () => {
        setLoading(true);
        try {
            // 1. Cargar metadatos de la ruta
            const { data: routeData, error: routeErr } = await supabase
                .from('routes')
                .select('*')
                .eq('id', routeId)
                .single();
            if (routeErr) throw routeErr;

            const isAlreadyCertified = Boolean(
                routeData &&
                    (routeData.is_certified_complete ||
                        ['rectified', 'in_transit', 'completed'].includes(String(routeData.status || '')))
            );
            const certifiedShortagesList: any[] = Array.isArray(routeData?.shortages_summary)
                ? routeData.shortages_summary
                : [];

            if (routeData) {
                setVehiclePlate(routeData.vehicle_plate || 'SIN PLACA');
                setDriverName(routeData.driver_name || 'Sin Asignar');
                setCertifiedMeta({
                    status: String(routeData.status || ''),
                    isCertifiedComplete: Boolean(routeData.is_certified_complete),
                    rectifiedByName: routeData.rectified_by_name || null,
                    rectifiedAt: routeData.rectified_at || null,
                    checkMode: routeData.check_mode || null,
                    checkEvidenceUrl: routeData.check_evidence_url || null,
                    shortagesCount: certifiedShortagesList.length,
                });
            }

            // 2. Cargar paradas reales desde route_stops
            let loadedStops: OrderStop[] = [];
            try {
                const { data: routeStopsData, error: stopsError } = await supabase
                    .from('route_stops')
                    .select(`
                        id, sequence_number, status,
                        orders:order_id (
                            id, sequence_id, shipping_address, warehouse_spaces, crates_count, total, subtotal, tax, profile_id, billing_cut_id, invoice_id, logistics_data,
                            profiles:profile_id (
                                id, company_name, contact_name, role
                            ),
                            order_items (
                                id, product_id, quantity, picked_quantity, unit, unit_price, quality_status, quality_notes, picked_at,
                                products (id, name, unit_of_measure, accounting_id)
                            )
                        )
                    `)
                    .eq('route_id', routeId)
                    .order('sequence_number', { ascending: false });

                if (stopsError) throw stopsError;
                if (routeStopsData && routeStopsData.length > 0) {
                    const allOrdersInRoute = routeStopsData.map((s: any) => s.orders).filter(Boolean);
                    loadedStops = routeStopsData.map((rs: any, idx: number) => {
                        const ord = rs.orders || {};
                        const prof = ord.profiles || {};
                        const custName = prof.role === 'b2b_client'
                            ? (prof.company_name || 'Cliente B2B')
                            : (prof.contact_name || prof.company_name || 'Cliente Hogar');
                        
                        const rawItems = ord.order_items || [];
                        const mappedItems: MerchandiseItem[] = rawItems.map((itm: any) => {
                            const hasPicked = itm.picked_quantity !== null && itm.picked_quantity !== undefined;
                            const pickedNum = hasPicked ? Number(itm.picked_quantity) : undefined;
                            const matchedShortage = isAlreadyCertified
                                ? certifiedShortagesList.find(
                                      (sh: any) =>
                                          sh &&
                                          sh.order_id === ord.id &&
                                          (sh.item_id === itm.id || sh.product_id === itm.product_id)
                                  )
                                : undefined;
                            return {
                                id: itm.id,
                                product_id: itm.product_id,
                                product_name: itm.products?.accounting_id ? `#${itm.products.accounting_id} ${itm.products?.name || 'Producto'}` : (itm.products?.name || 'Producto'),
                                quantity: Number(itm.quantity ?? 0),
                                unit: itm.unit || itm.products?.unit_of_measure || 'Kg',
                                unit_price: Number(itm.unit_price) || 0,
                                checked: isAlreadyCertified && !matchedShortage,
                                is_shortage: Boolean(matchedShortage),
                                initial_picked_quantity: pickedNum,
                                actual_quantity: matchedShortage
                                    ? Number(matchedShortage.actual_quantity ?? 0)
                                    : (pickedNum !== undefined ? pickedNum : Number(itm.quantity ?? 0)),
                                shortage_reason: matchedShortage?.reason || '',
                                quality_status: itm.quality_status || null,
                                quality_notes: itm.quality_notes || null,
                                picked_at: itm.picked_at || null,
                            };
                        });

                        const label = getOrderSpaceDisplayLabel(ord, allOrdersInRoute);
                        const spaceLabel = label !== 'S/A' ? `ESP ${label}` : 'Sin Espacio';

                        return {
                            id: rs.id,
                            order_id: ord.id,
                            sequence_id: ord.sequence_id,
                            client_id: ord.profile_id,
                            customer_name: custName,
                            stop_number: rs.sequence_number || (routeStopsData.length - idx),
                            location: spaceLabel,
                            crates_count: Number(ord.crates_count ?? 0),
                            is_invoiced_fac_imp: Boolean(ord.billing_cut_id || ord.invoice_id),
                            is_off_agreement_split: Boolean(ord.logistics_data?.is_off_agreement_split),
                            is_validated: isAlreadyCertified,
                            has_shortages: mappedItems.some((m) => m.is_shortage),
                            items: mappedItems
                        };
                    });
                }
            } catch (stopsErr) {
                console.warn('Error cargando paradas reales de route_stops:', stopsErr);
            }

            setStops(loadedStops);
        } catch (e) {
            console.error('Error loading route rectification details:', e);
            reportErrorToBlackBox({
                source: 'ops',
                module: 'ops_rectificacion',
                route: `/ops/rectificacion/${String(routeId)}`,
                error: e,
                userId: profile?.id || null,
                userRole: profile?.role || null,
            });
        } finally {
            setLoading(false);
        }
    };

    // Alternar ítem individual (Conforme vs Desmarcado)
    const toggleItem = (stopId: string, itemId: string) => {
        setStops(prev => prev.map(stop => {
            if (stop.id !== stopId) return stop;

            const updatedItems = stop.items.map(item => {
                if (item.id === itemId) {
                    // Si estaba como faltante, pulsar el checkbox lo pasa a verificado completo
                    if (item.is_shortage) {
                        return { 
                            ...item, 
                            checked: true, 
                            is_shortage: false, 
                            actual_quantity: item.quantity, 
                            shortage_reason: '' 
                        };
                    }
                    const newChecked = !item.checked;
                    const preservedPicked =
                        item.initial_picked_quantity !== undefined && item.initial_picked_quantity > 0
                            ? item.initial_picked_quantity
                            : item.quantity;
                    return { 
                        ...item, 
                        checked: newChecked,
                        actual_quantity: newChecked ? preservedPicked : (item.initial_picked_quantity ?? item.quantity)
                    };
                }
                return item;
            });

            // Una parada está validada si todos sus ítems están chequeados O declarados como faltante
            const allResolved = updatedItems.every(i => i.checked || i.is_shortage);
            const hasAnyShortage = updatedItems.some(i => i.is_shortage);
            return {
                ...stop,
                items: updatedItems,
                is_validated: allResolved,
                has_shortages: hasAnyShortage
            };
        }));
    };

    // Abrir modal para declarar faltante por agotado/escasez en muelle
    const openShortageModal = (stop: OrderStop, item: MerchandiseItem) => {
        setSelectedShortageItem({
            stopId: stop.id,
            item,
            customerName: stop.customer_name,
            orderId: stop.order_id
        });
        setShortageLoadedQty(String(item.is_shortage ? (item.actual_quantity || 0) : 0));
        setShortageReason(item.shortage_reason || 'Desabastecimiento en Plaza / Agotado Corabastos');
        setShowShortageModal(true);
    };

    // Confirmar declaración de faltante
    const confirmShortage = () => {
        if (!selectedShortageItem) return;
        const { stopId, item } = selectedShortageItem;
        const loaded = Math.max(0, Math.min(item.quantity, Number(shortageLoadedQty) || 0));

        setStops(prev => prev.map(stop => {
            if (stop.id !== stopId) return stop;
            const updatedItems = stop.items.map(i => {
                if (i.id === item.id) {
                    return {
                        ...i,
                        checked: false,
                        is_shortage: true,
                        actual_quantity: loaded,
                        shortage_reason: shortageReason
                    };
                }
                return i;
            });

            const allResolved = updatedItems.every(i => i.checked || i.is_shortage);
            const hasAnyShortage = updatedItems.some(i => i.is_shortage);

            return {
                ...stop,
                items: updatedItems,
                is_validated: allResolved,
                has_shortages: hasAnyShortage
            };
        }));

        setShowShortageModal(false);
        setSelectedShortageItem(null);
    };

    // Restaurar ítem a pedido original completo
    const restoreItem = (stopId: string, itemId: string) => {
        setStops(prev => prev.map(stop => {
            if (stop.id !== stopId) return stop;
            const updatedItems = stop.items.map(i => {
                if (i.id === itemId) {
                    return {
                        ...i,
                        checked: false,
                        is_shortage: false,
                        actual_quantity: i.quantity,
                        shortage_reason: ''
                    };
                }
                return i;
            });

            const allResolved = updatedItems.every(i => i.checked || i.is_shortage);
            const hasAnyShortage = updatedItems.some(i => i.is_shortage);

            return {
                ...stop,
                items: updatedItems,
                is_validated: allResolved,
                has_shortages: hasAnyShortage
            };
        }));
    };

    // Validar pedido completo digitalmente (100% conforme), preservando ítems ya declarados con faltante
    const validateWholeOrder = (stopId: string) => {
        setStops(prev => prev.map(stop => {
            if (stop.id !== stopId) return stop;
            const newStatus = !stop.is_validated;
            const updatedItems = stop.items.map(i => {
                if (newStatus && i.is_shortage) {
                    return i;
                }
                return {
                    ...i,
                    checked: newStatus,
                    is_shortage: false,
                    actual_quantity: i.initial_picked_quantity !== undefined && i.initial_picked_quantity > 0
                        ? i.initial_picked_quantity
                        : i.quantity,
                    shortage_reason: ''
                };
            });
            return {
                ...stop,
                is_validated: newStatus,
                has_shortages: updatedItems.some(i => i.is_shortage),
                items: updatedItems
            };
        }));
    };

    // Persistir faltantes en BD antes de abrir la reimpresión de remisiones
    const persistShortagesAndOpenRemisions = async (
        orderIds: string[],
        shortagesPayload: Array<Record<string, unknown>>
    ) => {
        if (orderIds.length === 0) return;
        if (!isCertifiedReadOnly) {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                const res = await fetch('/api/ops/rectificacion/certify', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                    },
                    body: JSON.stringify({
                        routeId: String(routeId),
                        action: 'save_shortages',
                        vehiclePlate,
                        orderIds,
                        shortages: shortagesPayload,
                    }),
                });
                const json = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(json?.error || `HTTP ${res.status}`);
                }
            } catch (err: any) {
                reportErrorToBlackBox({
                    source: 'ops',
                    module: 'ops_rectificacion',
                    route: `/ops/rectificacion/${String(routeId)}`,
                    error: err,
                    userId: profile?.id || null,
                    userRole: profile?.role || null,
                });
                setFeedbackBanner({
                    type: 'error',
                    text: `Error guardando faltantes antes de imprimir: ${err?.message || 'Error desconocido'}`,
                });
                return;
            }
        }

        const url = `/admin/orders/contingency-print?mode=remissions&orderIds=${orderIds.join(',')}&useLiveNet=1`;
        window.open(url, '_blank');
    };

    // Reimprimir remisión física neta en caliente (persistiendo faltantes primero si aplica)
    const handlePrintRemision = async (orderId: string) => {
        const targetStop = stops.find(s => s.order_id === orderId);
        const stopShortages = (targetStop?.items || [])
            .filter(i => i.is_shortage)
            .map(i => ({
                stop_id: targetStop?.id,
                stop_number: targetStop?.stop_number,
                customer_name: targetStop?.customer_name,
                order_id: orderId,
                sequence_id: targetStop?.sequence_id,
                client_id: targetStop?.client_id,
                is_invoiced_fac_imp: Boolean(targetStop?.is_invoiced_fac_imp),
                is_off_agreement_split: Boolean(targetStop?.is_off_agreement_split),
                item_id: i.id,
                product_id: i.product_id,
                product_name: i.product_name,
                original_quantity: i.quantity,
                actual_quantity: i.actual_quantity ?? 0,
                missing_quantity: i.quantity - (i.actual_quantity ?? 0),
                unit: i.unit,
                unit_price: i.unit_price || 0,
                reason: i.shortage_reason || 'Desabastecimiento en Plaza / Agotado Corabastos',
            }));

        await persistShortagesAndOpenRemisions([orderId], stopShortages);
    };

    // Subir foto de la planilla física en papel a Supabase Storage (evitar Base64 en BD)
    const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setUploadingPhoto(true);
        try {
            const fileExt = file.name.split('.').pop() || 'jpg';
            const fileName = `rectificacion_${String(routeId)}_${Date.now()}.${fileExt}`;
            const { error: uploadError } = await supabase.storage
                .from('delivery-evidence')
                .upload(fileName, file);

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('delivery-evidence')
                .getPublicUrl(fileName);

            setPaperPhotoUrl(publicUrl);
        } catch (err) {
            console.error('Error subiendo planilla a Storage:', err);
            reportErrorToBlackBox({
                source: 'ops',
                module: 'ops_rectificacion',
                route: `/ops/rectificacion/${String(routeId)}`,
                error: err,
                userId: profile?.id || null,
                userRole: profile?.role || null,
            });
            setFeedbackBanner({
                type: 'error',
                text: 'Error al subir la foto de la planilla. Verifica tu conexión.',
            });
        } finally {
            setUploadingPhoto(false);
        }
    };

    // Paso 1: Confirmar Anexo de Foto en Papel -> Pasar a Pantalla de Certificación
    const proceedToCertificationFromPaper = () => {
        if (!checkerName.trim()) {
            setFeedbackBanner({ type: 'error', text: 'Por favor confirma el nombre de la persona responsable.' });
            return;
        }
        if (!paperPhotoUrl) {
            setFeedbackBanner({ type: 'error', text: 'Por favor adjunta una foto de la planilla física de cargue.' });
            return;
        }

        // Marcar todos los pedidos como validados por planilla
        setStops(prev => prev.map(s => ({
            ...s,
            is_validated: true,
            items: s.items.map(i => ({ ...i, checked: true }))
        })));

        setShowPaperModal(false);
        setCertifiedAgreed(false);
        setShowCertificationModal(true);
    };

    // Paso 1b: Iniciar Certificación desde el flujo digital (Checklist en pantalla)
    const proceedToCertificationDigital = () => {
        setCertifiedAgreed(false);
        setShowCertificationModal(true);
    };

    // Recopilar todos los faltantes detectados en la ruta
    const allShortages = stops.flatMap(s => 
        s.items
            .filter(i => i.is_shortage)
            .map(i => ({
                stop_id: s.id,
                stop_number: s.stop_number,
                customer_name: s.customer_name,
                order_id: s.order_id,
                sequence_id: s.sequence_id,
                client_id: s.client_id,
                is_invoiced_fac_imp: Boolean(s.is_invoiced_fac_imp),
                is_off_agreement_split: Boolean(s.is_off_agreement_split),
                item_id: i.id,
                product_id: i.product_id,
                product_name: i.product_name,
                original_quantity: i.quantity,
                actual_quantity: i.actual_quantity ?? 0,
                missing_quantity: i.quantity - (i.actual_quantity ?? 0),
                unit: i.unit,
                unit_price: i.unit_price || 0,
                reason: i.shortage_reason || 'Desabastecimiento en Plaza / Agotado Corabastos'
            }))
    );

    // Paso 2: Finalizar Certificación vía API servidor y Liberar a Transporte
    const finalizeCertification = async () => {
        if (!certifiedAgreed) {
            setFeedbackBanner({
                type: 'error',
                text: 'Debes marcar la casilla de certificación formal para liberar la ruta.',
            });
            return;
        }

        setSubmittingCertification(true);
        try {
            const mode = paperPhotoUrl ? 'paper' : 'digital';
            const { data: { session } } = await supabase.auth.getSession();

            const res = await fetch('/api/ops/rectificacion/certify', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                },
                body: JSON.stringify({
                    routeId: String(routeId),
                    action: 'certify',
                    vehiclePlate,
                    checkerName: checkerName || profile?.contact_name || 'Usuario Activo',
                    paperPhotoUrl: paperPhotoUrl || null,
                    checkMode: mode,
                    shortages: allShortages,
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(json?.error || `HTTP ${res.status}`);
            }

            setShowCertificationModal(false);
            const shortageMsg = allShortages.length > 0
                ? ` Se radicaron ${allShortages.length} novedades de escasez en Calidad y se ajustaron las remisiones.`
                : '';
            setFeedbackBanner({
                type: 'success',
                text: `¡Certificación exitosa! La ruta ${vehiclePlate} fue liberada a Transporte.${shortageMsg}`,
            });
            setTimeout(() => {
                router.push('/ops/driver');
            }, 900);
        } catch (e: any) {
            console.error('Error finalizando certificación de ruta:', e);
            reportErrorToBlackBox({
                source: 'ops',
                module: 'ops_rectificacion',
                route: `/ops/rectificacion/${String(routeId)}`,
                error: e,
                userId: profile?.id || null,
                userRole: profile?.role || null,
            });
            setFeedbackBanner({
                type: 'error',
                text: `Error guardando la certificación en muelle: ${e?.message || 'Error desconocido'}`,
            });
        } finally {
            setSubmittingCertification(false);
        }
    };

    const validatedCount = stops.filter(s => s.is_validated).length;
    const totalStops = stops.length;
    const remainingStops = totalStops - validatedCount;
    const isFullyValidated = totalStops > 0 && validatedCount === totalStops;
    const totalShortagesCount = allShortages.length;
    const isCertifiedReadOnly = Boolean(
        certifiedMeta &&
            (certifiedMeta.isCertifiedComplete ||
                ['rectified', 'in_transit', 'completed'].includes(certifiedMeta.status))
    );

    if (loading) {
        return (
            <div style={{ minHeight: '100vh', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', fontWeight: '800' }}>
                Cargando detalles de ruta...
            </div>
        );
    }

    return (
        <div style={{ minHeight: '100vh', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', paddingBottom: '160px' }}>
            {/* Header Flotante */}
            <div style={{ 
                position: 'sticky', 
                top: 0, 
                backgroundColor: 'var(--ops-surface)', 
                zIndex: 90, 
                borderBottom: '1px solid var(--ops-border)',
                padding: '0.75rem 1rem'
            }}>
                <div style={{ maxWidth: '800px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Link href="/ops/rectificacion" style={{ textDecoration: 'none', color: 'var(--ops-text)' }}>
                        <button style={{ background: 'none', border: 'none', color: 'var(--ops-text)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <ArrowLeft size={20} />
                        </button>
                    </Link>
                    <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: 'var(--ops-text)' }}>
                        Validación de <span style={{ color: 'var(--ops-primary)' }}>Cargue</span> ({vehiclePlate})
                    </h2>
                    {!isCertifiedReadOnly ? (
                        <button 
                            onClick={() => setShowPaperModal(true)}
                            style={{
                                padding: '0.4rem 0.8rem',
                                borderRadius: '10px',
                                backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                border: '1px solid rgba(245, 158, 11, 0.4)',
                                color: '#F59E0B',
                                fontWeight: '800',
                                fontSize: '0.75rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px'
                            }}
                        >
                            <Camera size={14} /> Planilla Papel
                        </button>
                    ) : (
                        <span style={{
                            padding: '0.35rem 0.75rem',
                            borderRadius: '10px',
                            backgroundColor: 'rgba(16, 185, 129, 0.15)',
                            border: '1px solid rgba(16, 185, 129, 0.35)',
                            color: '#34D399',
                            fontWeight: '900',
                            fontSize: '0.72rem'
                        }}>
                            SOLO LECTURA
                        </span>
                    )}
                </div>
            </div>

            <div style={{ maxWidth: '800px', margin: '0 auto', padding: '1rem' }}>
                {feedbackBanner && (
                    <div
                        style={{
                            marginBottom: '1rem',
                            padding: '0.85rem 1rem',
                            borderRadius: '14px',
                            border: `1.5px solid ${feedbackBanner.type === 'error' ? '#EF4444' : '#10B981'}`,
                            backgroundColor: feedbackBanner.type === 'error' ? 'var(--ops-card-danger-bg)' : 'var(--ops-pill-done-bg)',
                            color: feedbackBanner.type === 'error' ? '#EF4444' : 'var(--ops-pill-done-text)',
                            fontWeight: 800,
                            fontSize: '0.86rem',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '0.75rem',
                        }}
                    >
                        <span>{feedbackBanner.text}</span>
                        <button
                            type="button"
                            onClick={() => setFeedbackBanner(null)}
                            aria-label="Cerrar mensaje"
                            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '4px' }}
                        >
                            <X size={16} />
                        </button>
                    </div>
                )}
                {/* Info Card LIFO */}
                <div style={{ 
                    backgroundColor: 'var(--ops-surface)', 
                    borderRadius: '18px', 
                    border: '1px solid var(--ops-border)', 
                    padding: '1rem',
                    marginBottom: '1.25rem',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '12px'
                }}>
                    <Info size={22} color="var(--ops-primary)" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                        <div style={{ fontWeight: '900', fontSize: '0.85rem', color: 'var(--ops-primary)', letterSpacing: '0.04em' }}>
                            LÓGICA DE CARGUE (LIFO)
                        </div>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.78rem', color: 'var(--ops-text-secondary)', lineHeight: '1.4' }}>
                            Carga primero lo que entregarás al final para que quede al fondo del camión. Si algún producto no se alistó por escasez o merma, márcalo como <strong>[Agotado]</strong> para regenerar la remisión limpia y radicar la novedad en Calidad.
                        </p>
                    </div>
                </div>

                {/* Counter Pill Badges */}
                <div style={{ marginBottom: '1.25rem', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ 
                        display: 'inline-flex', 
                        alignItems: 'center', 
                        gap: '8px', 
                        padding: '0.4rem 1rem', 
                        borderRadius: '20px', 
                        backgroundColor: 'rgba(16, 185, 129, 0.12)', 
                        border: '1px solid rgba(16, 185, 129, 0.3)',
                        color: 'var(--ops-primary)',
                        fontWeight: '900',
                        fontSize: '0.8rem',
                        letterSpacing: '0.04em'
                    }}>
                        <PackageCheck size={16} />
                        {validatedCount} / {totalStops} PEDIDOS VALIDADOS
                    </div>

                    {totalShortagesCount > 0 && (
                        <div style={{ 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            gap: '6px', 
                            padding: '0.4rem 0.9rem', 
                            borderRadius: '20px', 
                            backgroundColor: 'rgba(245, 158, 11, 0.15)', 
                            border: '1px solid rgba(245, 158, 11, 0.4)',
                            color: '#F59E0B',
                            fontWeight: '900',
                            fontSize: '0.8rem'
                        }}>
                            <AlertTriangle size={15} color="#F59E0B" />
                            {totalShortagesCount} NOVEDAD(ES) DE ESCASEZ
                        </div>
                    )}
                </div>

                {isCertifiedReadOnly && certifiedMeta && (
                    <div style={{
                        marginBottom: '1rem',
                        padding: '0.95rem 1.1rem',
                        borderRadius: '16px',
                        backgroundColor: 'rgba(16, 185, 129, 0.1)',
                        border: '1px solid rgba(16, 185, 129, 0.35)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.75rem',
                    }}>
                        <div>
                            <div style={{ fontSize: '0.78rem', fontWeight: '900', color: '#34D399', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <ShieldCheck size={16} /> RUTA CERTIFICADA ({certifiedMeta.status.toUpperCase()}) · SOLO LECTURA
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--ops-text-muted)', marginTop: '3px' }}>
                                Verificado por <strong style={{ color: 'var(--ops-text)' }}>{certifiedMeta.rectifiedByName || 'Checker OPS'}</strong>
                                {certifiedMeta.rectifiedAt ? ` el ${formatBogotaDate(certifiedMeta.rectifiedAt)}` : ''}
                                {certifiedMeta.checkMode ? ` · Modo: ${certifiedMeta.checkMode === 'paper' ? 'Planilla Papel' : 'Digital LIFO'}` : ''}
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            {certifiedMeta.checkEvidenceUrl && (
                                <a
                                    href={certifiedMeta.checkEvidenceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                        padding: '0.45rem 0.8rem',
                                        borderRadius: '10px',
                                        border: '1px solid rgba(245, 158, 11, 0.45)',
                                        backgroundColor: 'rgba(245, 158, 11, 0.12)',
                                        color: '#FBBF24',
                                        fontWeight: '800',
                                        fontSize: '0.74rem',
                                        textDecoration: 'none',
                                    }}
                                >
                                    Ver Evidencia Planilla
                                </a>
                            )}
                            <Link
                                href={certifiedMeta.status === 'in_transit' ? `/ops/driver/route-map/${String(routeId)}` : '/ops/driver'}
                                style={{
                                    padding: '0.45rem 0.85rem',
                                    borderRadius: '10px',
                                    backgroundColor: '#10B981',
                                    color: 'white',
                                    fontWeight: '900',
                                    fontSize: '0.74rem',
                                    textDecoration: 'none',
                                }}
                            >
                                Ir a Transporte
                            </Link>
                        </div>
                    </div>
                )}

                {/* Lista de Tarjetas LIFO */}
                {stops.map(stop => (
                    <div 
                        key={stop.id}
                        style={{
                            backgroundColor: 'var(--ops-surface)',
                            borderRadius: '20px',
                            border: `1px solid ${stop.has_shortages ? 'rgba(245, 158, 11, 0.5)' : (stop.is_validated ? 'rgba(16, 185, 129, 0.4)' : 'var(--ops-border)')}`,
                            padding: '1.25rem',
                            marginBottom: '1rem',
                            boxShadow: stop.is_validated ? '0 4px 20px rgba(16, 185, 129, 0.08)' : '0 4px 15px rgba(0,0,0,0.06)',
                            transition: 'all 0.2s'
                        }}
                    >
                        {/* Cabecera del Pedido */}
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', marginBottom: '1rem' }}>
                            <button
                                onClick={() => { if (!isCertifiedReadOnly) validateWholeOrder(stop.id); }}
                                disabled={isCertifiedReadOnly}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    cursor: isCertifiedReadOnly ? 'default' : 'pointer',
                                    padding: 0,
                                    color: stop.is_validated ? (stop.has_shortages ? '#F59E0B' : 'var(--ops-primary)') : 'var(--ops-text-muted)',
                                    marginTop: '2px'
                                }}
                                title="Marcar todo el pedido como validado conforme"
                            >
                                {stop.is_validated ? (
                                    <CheckCircle2 size={26} fill={stop.has_shortages ? 'rgba(245, 158, 11, 0.2)' : 'rgba(16, 185, 129, 0.2)'} />
                                ) : (
                                    <Circle size={26} />
                                )}
                            </button>

                            <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px' }}>
                                    <div>
                                        <div style={{ fontWeight: '900', fontSize: '1.05rem', color: 'var(--ops-text)', letterSpacing: '-0.01em' }}>
                                            {stop.customer_name}
                                        </div>
                                        <div style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--ops-text-muted)', marginTop: '2px' }}>
                                            Parada #{stop.stop_number} de la ruta {stop.sequence_id ? `· Pedido #${stop.sequence_id}` : ''}
                                        </div>
                                    </div>

                                    {/* Botón Reimpresión Directa si hay novedades */}
                                    {stop.has_shortages && (
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handlePrintRemision(stop.order_id);
                                            }}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                padding: '5px 10px',
                                                borderRadius: '8px',
                                                backgroundColor: '#0F172A',
                                                border: '1px solid #0284C7',
                                                color: '#38BDF8',
                                                fontSize: '0.72rem',
                                                fontWeight: '900',
                                                cursor: 'pointer',
                                                boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
                                                whiteSpace: 'nowrap'
                                            }}
                                            title="Reimprimir remisión duplicada con las cantidades netas cargadas en camión"
                                        >
                                            <Printer size={13} /> Reimprimir Remisión
                                        </button>
                                    )}
                                </div>

                                {/* Badges de Ubicación y Canastillas */}
                                <div style={{ display: 'flex', gap: '8px', marginTop: '8px', flexWrap: 'wrap' }}>
                                    <span style={{ 
                                        backgroundColor: '#064e3b', 
                                        color: '#34d399', 
                                        fontSize: '0.68rem', 
                                        fontWeight: '900', 
                                        padding: '4px 10px', 
                                        borderRadius: '8px',
                                        letterSpacing: '0.04em'
                                    }}>
                                        UBICACIÓN: {stop.location}
                                    </span>
                                    <span style={{ 
                                        backgroundColor: '#451a03', 
                                        color: '#fb923c', 
                                        fontSize: '0.68rem', 
                                        fontWeight: '900', 
                                        padding: '4px 10px', 
                                        borderRadius: '8px',
                                        letterSpacing: '0.04em'
                                    }}>
                                        CANASTILLAS: {stop.crates_count}
                                    </span>

                                    {stop.has_shortages && (
                                        <span style={{ 
                                            backgroundColor: '#78350f', 
                                            color: '#fde68a', 
                                            fontSize: '0.68rem', 
                                            fontWeight: '900', 
                                            padding: '4px 10px', 
                                            borderRadius: '8px',
                                            letterSpacing: '0.04em',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px'
                                        }}>
                                            <AlertTriangle size={11} color="#fde68a" /> FALTANTES EN MUELLE
                                        </span>
                                    )}
                                </div>

                                {/* Alerta Banner si hay faltantes */}
                                {stop.has_shortages && (
                                    <div style={{
                                        backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                        border: '1px dashed rgba(245, 158, 11, 0.4)',
                                        borderRadius: '10px',
                                        padding: '0.5rem 0.75rem',
                                        marginTop: '10px',
                                        fontSize: '0.75rem',
                                        color: '#FCD34D',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '8px'
                                    }}>
                                        <span>Este pedido contiene producto(s) no alistados por escasez. La remisión viajará con el valor neto ajustado.</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Contenido / Mercancía a Cargar */}
                        <div style={{ 
                            backgroundColor: 'var(--ops-bg)', 
                            borderRadius: '14px', 
                            padding: '1rem',
                            border: '1px solid var(--ops-border)'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                <div style={{ fontSize: '0.68rem', fontWeight: '900', color: 'var(--ops-text-muted)', letterSpacing: '0.06em' }}>
                                    MERCANCÍA A CARGAR
                                </div>
                                <div style={{ fontSize: '0.68rem', fontWeight: '700', color: 'var(--ops-text-muted)' }}>
                                    {stop.items.filter(i => i.checked).length} cargados · {stop.items.filter(i => i.is_shortage).length} agotados
                                </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                {stop.items.map(item => (
                                    <div 
                                        key={item.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            padding: '0.55rem 0.75rem',
                                            borderRadius: '12px',
                                            backgroundColor: item.is_shortage 
                                                ? 'rgba(245, 158, 11, 0.1)' 
                                                : (item.checked ? 'rgba(16, 185, 129, 0.08)' : 'transparent'),
                                            border: `1px solid ${item.is_shortage 
                                                ? 'rgba(245, 158, 11, 0.35)' 
                                                : (item.checked ? 'rgba(16, 185, 129, 0.25)' : 'rgba(255,255,255,0.06)')}`,
                                            transition: 'all 0.15s',
                                            gap: '10px'
                                        }}
                                    >
                                        {/* Izquierda: Checkbox y Nombre */}
                                        <div 
                                            onClick={() => { if (!isCertifiedReadOnly) toggleItem(stop.id, item.id); }}
                                            style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: isCertifiedReadOnly ? 'default' : 'pointer', flex: 1 }}
                                        >
                                            <div style={{ 
                                                width: '20px', 
                                                height: '20px', 
                                                borderRadius: '5px', 
                                                border: `1.5px solid ${item.is_shortage ? '#F59E0B' : (item.checked ? 'var(--ops-primary)' : 'var(--ops-text-muted)')}`,
                                                backgroundColor: item.is_shortage ? '#78350F' : (item.checked ? 'var(--ops-primary)' : 'transparent'),
                                                display: 'flex', 
                                                alignItems: 'center', 
                                                justifyContent: 'center', 
                                                color: 'white',
                                                flexShrink: 0
                                            }}>
                                                {item.is_shortage ? (
                                                    <AlertTriangle size={13} color="#FDE68A" />
                                                ) : (
                                                    item.checked && <Check size={13} strokeWidth={3} />
                                                )}
                                            </div>

                                            <div>
                                                <span style={{ 
                                                    fontSize: '0.85rem', 
                                                    fontWeight: '800', 
                                                    color: item.is_shortage ? '#FBBF24' : (item.checked ? 'var(--ops-primary)' : 'var(--ops-text)'),
                                                    textDecoration: item.checked ? 'line-through' : 'none',
                                                    opacity: item.checked ? 0.85 : 1
                                                }}>
                                                    {item.product_name}
                                                </span>

                                                {/* Badges de Novedad en Picking (Sobrepeso / Observación / Rechazo) */}
                                                {(item.quality_status === 'red' || item.quality_status === 'yellow' || (item.initial_picked_quantity !== undefined && item.initial_picked_quantity > item.quantity)) && (
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', marginTop: '3px' }}>
                                                        {item.initial_picked_quantity !== undefined && item.initial_picked_quantity > item.quantity && (
                                                            <span style={{ fontSize: '0.64rem', fontWeight: '800', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(16, 185, 129, 0.14)', color: '#34D399', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                                                                SOBREPESO +{Number((item.initial_picked_quantity - item.quantity).toFixed(2))} {item.unit}
                                                            </span>
                                                        )}
                                                        {item.quality_status === 'yellow' && (
                                                            <span style={{ fontSize: '0.64rem', fontWeight: '800', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#FBBF24', border: '1px solid rgba(245, 158, 11, 0.35)' }}>
                                                                OBSERVACIÓN PICKING
                                                            </span>
                                                        )}
                                                        {item.quality_status === 'red' && (
                                                            <span style={{ fontSize: '0.64rem', fontWeight: '800', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: '#F87171', border: '1px solid rgba(239, 68, 68, 0.35)' }}>
                                                                RECHAZO PICKING
                                                            </span>
                                                        )}
                                                        {item.quality_notes && (
                                                            <span style={{ fontSize: '0.68rem', color: 'var(--ops-text-muted)', fontStyle: 'italic' }}>
                                                                {item.quality_notes}
                                                            </span>
                                                        )}
                                                    </div>
                                                )}

                                                {/* Detalle si es faltante */}
                                                {item.is_shortage && (
                                                    <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#FCD34D', marginTop: '1px' }}>
                                                        {resolveRectificationShortageRca(item.shortage_reason).label} · Cargado: {item.actual_quantity} {item.unit} (Faltante: {item.quantity - (item.actual_quantity || 0)} {item.unit})
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Derecha: Cantidad y Botones de Acción */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ 
                                                fontSize: '0.85rem', 
                                                fontWeight: '900', 
                                                color: item.is_shortage ? '#FBBF24' : (item.checked ? 'var(--ops-primary)' : 'var(--ops-text)'),
                                                whiteSpace: 'nowrap'
                                            }}>
                                                {item.is_shortage ? item.actual_quantity : (item.checked ? (item.actual_quantity ?? item.quantity) : (item.quality_status === 'red' ? 0 : (item.initial_picked_quantity ?? 0)))} / {item.quantity} {item.unit}
                                            </span>

                                            {/* Si NO es faltante: Botón Declarar Agotado */}
                                            {!isCertifiedReadOnly && !item.is_shortage ? (
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openShortageModal(stop, item);
                                                    }}
                                                    style={{
                                                        padding: '4px 8px',
                                                        borderRadius: '6px',
                                                        border: '1px solid rgba(245, 158, 11, 0.4)',
                                                        backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                                        color: '#F59E0B',
                                                        fontSize: '0.68rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        whiteSpace: 'nowrap'
                                                    }}
                                                    title="Declarar faltante por escasez o no alistamiento"
                                                >
                                                    <AlertTriangle size={11} /> Agotado
                                                </button>
                                            ) : !isCertifiedReadOnly && item.is_shortage ? (
                                                /* Si ES faltante: Botón Editar y Restaurar */
                                                <div style={{ display: 'flex', gap: '4px' }}>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openShortageModal(stop, item);
                                                        }}
                                                        style={{
                                                            padding: '4px 6px',
                                                            borderRadius: '6px',
                                                            border: '1px solid rgba(245, 158, 11, 0.4)',
                                                            backgroundColor: 'rgba(245, 158, 11, 0.2)',
                                                            color: '#FCD34D',
                                                            fontSize: '0.68rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '3px'
                                                        }}
                                                        title="Editar cantidad cargada"
                                                    >
                                                        <Edit3 size={11} />
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            restoreItem(stop.id, item.id);
                                                        }}
                                                        style={{
                                                            padding: '4px 6px',
                                                            borderRadius: '6px',
                                                            border: '1px solid var(--ops-border)',
                                                            backgroundColor: 'transparent',
                                                            color: 'var(--ops-text-muted)',
                                                            fontSize: '0.68rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '3px'
                                                        }}
                                                        title="Restaurar a pedido original"
                                                    >
                                                        <RotateCcw size={11} />
                                                    </button>
                                                </div>
                                            ) : null}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Floating Action Capsule */}
            <div style={{ 
                position: 'fixed', 
                bottom: 'calc(66px + env(safe-area-inset-bottom, 0px))', 
                left: '50%',
                transform: 'translateX(-50%)',
                maxWidth: '780px',
                width: 'calc(100% - 32px)',
                backgroundColor: isFullyValidated ? (totalShortagesCount > 0 ? '#1E293B' : '#065F46') : '#121d2d',
                borderRadius: '16px',
                border: `1px solid ${isFullyValidated ? (totalShortagesCount > 0 ? '#F59E0B' : '#10B981') : 'rgba(245, 158, 11, 0.4)'}`,
                padding: '0.75rem 1.25rem',
                zIndex: 95,
                boxShadow: isFullyValidated ? '0 8px 30px rgba(0, 0, 0, 0.4)' : '0 8px 30px rgba(0, 0, 0, 0.4)',
                transition: 'all 0.3s ease',
                display: 'flex',
                alignItems: 'center',
                justifyContent: isFullyValidated ? 'space-between' : 'center',
                gap: '1rem',
                flexWrap: 'wrap'
            }}>
                <div style={{ 
                    fontWeight: '800', 
                    fontSize: '0.88rem', 
                    color: isFullyValidated ? (totalShortagesCount > 0 ? '#FCD34D' : '#ECFDF5') : '#FBBF24', 
                    letterSpacing: '0.03em',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    width: isFullyValidated ? 'auto' : '100%',
                    textAlign: 'center'
                }}>
                    {isFullyValidated ? (
                        totalShortagesCount > 0 ? (
                            <>
                                <AlertTriangle size={18} color="#F59E0B" />
                                <span>¡CARGUE RECTIFICADO CON {totalShortagesCount} NOVEDAD(ES)!</span>
                            </>
                        ) : (
                            <>
                                <CheckCircle2 size={20} color="#34D399" />
                                <span>¡CARGUE 100% RECTIFICADO!</span>
                            </>
                        )
                    ) : (
                        <>
                            <AlertTriangle size={18} color="#FBBF24" />
                            <span>{remainingStops === 1 ? 'FALTA 1 PEDIDO POR VALIDAR' : `FALTAN ${remainingStops} PEDIDOS POR VALIDAR`}</span>
                        </>
                    )}
                </div>

                {isCertifiedReadOnly ? (
                    <Link
                        href={certifiedMeta?.status === 'in_transit' ? `/ops/driver/route-map/${String(routeId)}` : '/ops/driver'}
                        style={{
                            padding: '0.55rem 1.1rem',
                            borderRadius: '12px',
                            backgroundColor: '#10B981',
                            color: 'white',
                            fontWeight: '900',
                            fontSize: '0.8rem',
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        IR A TRANSPORTE
                    </Link>
                ) : isFullyValidated && (
                    <button
                        onClick={proceedToCertificationDigital}
                        style={{
                            padding: '0.6rem 1.25rem',
                            borderRadius: '12px',
                            border: 'none',
                            backgroundColor: totalShortagesCount > 0 ? '#D97706' : '#10B981',
                            color: 'white',
                            fontWeight: '900',
                            fontSize: '0.85rem',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.3)',
                            transition: 'all 0.2s',
                            whiteSpace: 'nowrap',
                            margin: '0 auto'
                        }}
                    >
                        <ShieldCheck size={18} /> PASAR A CERTIFICACIÓN Y TRANSPORTE
                    </button>
                )}
            </div>

            {/* MODAL: DECLARACIÓN DE FALTANTE POR ESCASEZ EN MUELLE */}
            {showShortageModal && selectedShortageItem && (
                <div style={{ 
                    position: 'fixed', 
                    top: 0, 
                    left: 0, 
                    right: 0, 
                    bottom: 0, 
                    backgroundColor: 'rgba(0,0,0,0.8)', 
                    backdropFilter: 'blur(6px)',
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    zIndex: 250,
                    padding: '1rem'
                }}>
                    <div style={{ 
                        backgroundColor: 'var(--ops-surface)', 
                        borderRadius: '24px', 
                        border: '1px solid #F59E0B', 
                        padding: '1.5rem',
                        maxWidth: '480px',
                        width: '100%',
                        boxShadow: '0 20px 40px rgba(0,0,0,0.5)',
                        position: 'relative'
                    }}>
                        <button 
                            onClick={() => setShowShortageModal(false)}
                            style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}
                        >
                            <X size={20} />
                        </button>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#F59E0B', fontWeight: '900', fontSize: '0.8rem', letterSpacing: '0.04em', marginBottom: '0.3rem' }}>
                            <AlertTriangle size={18} />
                            COMPUERTA SHIFT-LEFT · NOVEDAD EN MUELLE
                        </div>
                        <h3 style={{ margin: '0 0 0.3rem 0', fontSize: '1.25rem', fontWeight: '900', color: 'var(--ops-text)' }}>
                            Declarar Faltante por Escasez
                        </h3>
                        <div style={{ fontSize: '0.85rem', fontWeight: '800', color: 'var(--ops-primary)', marginBottom: '1rem' }}>
                            {selectedShortageItem.customerName}
                        </div>

                        {/* Tarjeta de Producto */}
                        <div style={{ 
                            backgroundColor: 'var(--ops-bg)', 
                            borderRadius: '14px', 
                            padding: '1rem', 
                            border: '1px solid var(--ops-border)',
                            marginBottom: '1rem'
                        }}>
                            <div style={{ fontSize: '0.95rem', fontWeight: '900', color: 'var(--ops-text)', marginBottom: '4px' }}>
                                {selectedShortageItem.item.product_name}
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)' }}>
                                Cantidad Original Solicitada: <strong style={{ color: 'var(--ops-text)' }}>{selectedShortageItem.item.quantity} {selectedShortageItem.item.unit}</strong>
                            </div>
                        </div>

                        {/* Input Cantidad Realmente Cargada */}
                        <div style={{ marginBottom: '1rem' }}>
                            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                                Cantidad Efectivamente Cargada en Camión ({selectedShortageItem.item.unit}) *
                            </label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <input 
                                    type="text" 
                                    inputMode="decimal"
                                    value={shortageLoadedQty}
                                    onChange={e => setShortageLoadedQty(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.').replace(/^0+(?=\d)/, ''))}
                                    style={{
                                        flex: 1,
                                        padding: '0.65rem 0.85rem',
                                        borderRadius: '12px',
                                        border: '1px solid #F59E0B',
                                        backgroundColor: 'var(--ops-bg)',
                                        color: 'var(--ops-text)',
                                        fontSize: '1rem',
                                        fontWeight: '900',
                                        outline: 'none'
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShortageLoadedQty('0')}
                                    style={{
                                        padding: '0.65rem 1rem',
                                        borderRadius: '12px',
                                        border: '1px solid rgba(245, 158, 11, 0.4)',
                                        backgroundColor: 'rgba(245, 158, 11, 0.15)',
                                        color: '#F59E0B',
                                        fontWeight: '900',
                                        fontSize: '0.78rem',
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    0 Kg (Agotado Total)
                                </button>
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#FCD34D', marginTop: '4px', fontWeight: '700' }}>
                                Faltante no despachado: {Math.max(0, selectedShortageItem.item.quantity - (Number(shortageLoadedQty) || 0))} {selectedShortageItem.item.unit}
                            </div>
                        </div>

                        {/* Selector de Causa RCA */}
                        <div style={{ marginBottom: '1.25rem' }}>
                            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                                Causa Raíz de la Novedad (RCA) *
                            </label>
                            <select
                                value={shortageReason}
                                onChange={e => setShortageReason(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.65rem 0.85rem',
                                    borderRadius: '12px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: 'var(--ops-bg)',
                                    color: 'var(--ops-text)',
                                    fontSize: '0.8rem',
                                    fontWeight: '800',
                                    outline: 'none'
                                }}
                            >
                                <option value="Desabastecimiento en Plaza / Agotado Corabastos">Desabastecimiento en Plaza / Agotado Corabastos (Subtipo: producto_agotado_plaza)</option>
                                <option value="Rechazo en mesa de selección por no conformidad">Rechazo en mesa de selección por calidad / merma</option>
                                <option value="Faltante de inventario en bodega">Faltante físico en bodega de alistamiento</option>
                            </select>
                        </div>

                        {/* Nota Explicativa Shift-Left */}
                        <div style={{ 
                            backgroundColor: 'rgba(56, 189, 248, 0.08)', 
                            border: '1px solid rgba(56, 189, 248, 0.25)', 
                            padding: '0.75rem', 
                            borderRadius: '12px', 
                            marginBottom: '1.25rem',
                            fontSize: '0.74rem',
                            color: '#BAE6FD',
                            lineHeight: '1.35'
                        }}>
                            <strong>Garantía de Facturación Exacta:</strong> Al confirmar, la remisión física se recalculará por las cantidades reales despachadas para su reimpresión inmediata en bodega, y se radicará automáticamente la novedad en Gestión de Calidad imputada a Compras.
                        </div>

                        {/* Botones de Acción */}
                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                            <button
                                type="button"
                                onClick={() => setShowShortageModal(false)}
                                style={{
                                    flex: 1,
                                    padding: '0.75rem',
                                    borderRadius: '12px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: 'transparent',
                                    color: 'var(--ops-text-muted)',
                                    fontWeight: '800',
                                    fontSize: '0.8rem',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={confirmShortage}
                                style={{
                                    flex: 2,
                                    padding: '0.75rem',
                                    borderRadius: '12px',
                                    border: 'none',
                                    backgroundColor: '#F59E0B',
                                    color: 'black',
                                    fontWeight: '900',
                                    fontSize: '0.82rem',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                    boxShadow: '0 4px 14px rgba(245, 158, 11, 0.3)'
                                }}
                            >
                                <Check size={16} /> Confirmar Faltante & Ajustar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL 1: PLANILLA EN PAPEL CON FOTO */}
            {showPaperModal && (
                <div style={{ 
                    position: 'fixed', 
                    top: 0, 
                    left: 0, 
                    right: 0, 
                    bottom: 0, 
                    backgroundColor: 'rgba(0,0,0,0.75)', 
                    backdropFilter: 'blur(6px)',
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    zIndex: 200,
                    padding: '1rem'
                }}>
                    <div style={{ 
                        backgroundColor: 'var(--ops-surface)', 
                        borderRadius: '24px', 
                        border: '1px solid var(--ops-border)', 
                        padding: '1.5rem',
                        maxWidth: '480px',
                        width: '100%',
                        boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
                        position: 'relative'
                    }}>
                        <button 
                            onClick={() => setShowPaperModal(false)}
                            style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}
                        >
                            <X size={20} />
                        </button>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#F59E0B', fontWeight: '900', fontSize: '0.8rem', letterSpacing: '0.04em', marginBottom: '0.2rem' }}>
                            <FileText size={18} />
                            CHEQUEO MANUAL EN PAPEL
                        </div>
                        <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.3rem', fontWeight: '900', color: 'var(--ops-text)' }}>
                            Anexar Planilla Física
                        </h3>
                        <p style={{ margin: '0 0 1.25rem 0', fontSize: '0.8rem', color: 'var(--ops-text-muted)', lineHeight: '1.4' }}>
                            Registra la persona responsable del conteo y sube una fotografía legible de la planilla física de cargue.
                        </p>

                        {/* Nombre de Responsable (Autocompletado de Sesión) */}
                        <div style={{ marginBottom: '1rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                <label style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--ops-text-muted)' }}>
                                    Responsable del Chequeo *
                                </label>
                                <span style={{ fontSize: '0.65rem', fontWeight: '800', color: 'var(--ops-primary)', backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: '2px 6px', borderRadius: '6px' }}>
                                    Sesión Activa
                                </span>
                            </div>
                            <div style={{ position: 'relative' }}>
                                <UserCheck size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--ops-primary)' }} />
                                <input 
                                    type="text" 
                                    placeholder="Cargando nombre del usuario..."
                                    value={checkerName}
                                    onChange={e => setCheckerName(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '0.65rem 0.75rem 0.65rem 2.4rem',
                                        borderRadius: '12px',
                                        border: '1px solid var(--ops-primary)',
                                        backgroundColor: 'var(--ops-bg)',
                                        color: 'var(--ops-text)',
                                        fontSize: '0.85rem',
                                        fontWeight: '800',
                                        outline: 'none'
                                    }}
                                />
                            </div>
                        </div>

                        {/* Cargar Fotografía */}
                        <div style={{ marginBottom: '1.25rem' }}>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                                Foto de la Planilla Física *
                            </label>
                            
                            <input 
                                type="file" 
                                accept="image/*" 
                                capture="environment"
                                ref={fileInputRef}
                                onChange={handlePhotoUpload}
                                style={{ display: 'none' }}
                            />

                            {paperPhotoUrl ? (
                                <div style={{ position: 'relative', borderRadius: '14px', overflow: 'hidden', border: '1px solid var(--ops-primary)', maxHeight: '200px' }}>
                                    <img src={paperPhotoUrl} alt="Planilla física" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    <button 
                                        onClick={() => setPaperPhotoUrl(null)}
                                        style={{ position: 'absolute', top: '8px', right: '8px', backgroundColor: 'rgba(0,0,0,0.7)', border: 'none', color: 'white', borderRadius: '50%', padding: '4px', cursor: 'pointer' }}
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            ) : (
                                <button
                                    onClick={() => fileInputRef.current?.click()}
                                    style={{
                                        width: '100%',
                                        padding: '1.5rem',
                                        borderRadius: '14px',
                                        border: '2px dashed var(--ops-border)',
                                        backgroundColor: 'var(--ops-bg)',
                                        color: 'var(--ops-text-muted)',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        gap: '8px',
                                        transition: 'all 0.2s'
                                    }}
                                >
                                    <Camera size={24} color="#F59E0B" />
                                    <span style={{ fontSize: '0.8rem', fontWeight: '800', color: 'var(--ops-text)' }}>
                                        {uploadingPhoto ? 'Procesando imagen...' : 'Tomar Foto o Cargar Imagen'}
                                    </span>
                                </button>
                            )}
                        </div>

                        {/* Botón de Paso a Certificación */}
                        <button
                            onClick={proceedToCertificationFromPaper}
                            disabled={!checkerName.trim() || !paperPhotoUrl}
                            style={{
                                width: '100%',
                                padding: '0.75rem',
                                borderRadius: '12px',
                                border: 'none',
                                backgroundColor: checkerName.trim() && paperPhotoUrl ? '#F59E0B' : 'var(--ops-border)',
                                color: checkerName.trim() && paperPhotoUrl ? 'black' : 'var(--ops-text-muted)',
                                fontWeight: '900',
                                fontSize: '0.85rem',
                                cursor: checkerName.trim() && paperPhotoUrl ? 'pointer' : 'not-allowed',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px'
                            }}
                        >
                            <ShieldCheck size={16} /> CONTINUAR A CERTIFICACIÓN DE RUTA
                        </button>
                    </div>
                </div>
            )}

            {/* MODAL 2: CERTIFICACIÓN Y DECLARACIÓN DE SALIDA DE RUTA COMPLETA */}
            {showCertificationModal && (
                <div style={{ 
                    position: 'fixed', 
                    top: 0, 
                    left: 0, 
                    right: 0, 
                    bottom: 0, 
                    backgroundColor: 'rgba(0,0,0,0.85)', 
                    backdropFilter: 'blur(8px)',
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    zIndex: 220,
                    padding: '1rem'
                }}>
                    <div style={{ 
                        backgroundColor: 'var(--ops-surface)', 
                        borderRadius: '24px', 
                        border: `1px solid ${totalShortagesCount > 0 ? '#F59E0B' : '#10B981'}`, 
                        padding: '1.75rem',
                        maxWidth: '560px',
                        width: '100%',
                        boxShadow: '0 25px 50px rgba(0,0,0,0.5)',
                        position: 'relative',
                        maxHeight: '90vh',
                        overflowY: 'auto'
                    }}>
                        <button 
                            onClick={() => setShowCertificationModal(false)}
                            style={{ position: 'absolute', top: '16px', right: '16px', background: 'none', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}
                        >
                            <X size={20} />
                        </button>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: totalShortagesCount > 0 ? '#F59E0B' : '#10B981', fontWeight: '900', fontSize: '0.8rem', letterSpacing: '0.05em', marginBottom: '0.3rem' }}>
                            <ShieldCheck size={20} />
                            COMPUERTA SHIFT-LEFT · CERTIFICACIÓN Y SALIDA
                        </div>
                        <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.4rem', fontWeight: '900', color: 'var(--ops-text)', letterSpacing: '-0.02em' }}>
                            Certificación de Salida a Transporte
                        </h3>
                        <p style={{ margin: '0 0 1.25rem 0', fontSize: '0.82rem', color: 'var(--ops-text-muted)', lineHeight: '1.4' }}>
                            Revisa el balance final de cargue antes de autorizar la salida del vehículo <strong style={{ color: 'var(--ops-text)' }}>{vehiclePlate}</strong>.
                        </p>

                        {/* Tarjeta Resumen de Auditoría */}
                        <div style={{ 
                            backgroundColor: 'var(--ops-bg)', 
                            borderRadius: '16px', 
                            border: '1px solid var(--ops-border)', 
                            padding: '1rem',
                            marginBottom: '1.25rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.65rem'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                <span style={{ color: 'var(--ops-text-muted)', fontWeight: '700' }}>AUDITOR EN MUELLE:</span>
                                <span style={{ color: 'var(--ops-primary)', fontWeight: '900' }}>{checkerName || 'Usuario en Sesión'}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                <span style={{ color: 'var(--ops-text-muted)', fontWeight: '700' }}>VEHÍCULO Y CONDUCTOR:</span>
                                <span style={{ color: 'var(--ops-text)', fontWeight: '900' }}>{vehiclePlate} ({driverName})</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                <span style={{ color: 'var(--ops-text-muted)', fontWeight: '700' }}>MÉTODO DE CHEQUEO:</span>
                                <span style={{ color: paperPhotoUrl ? '#F59E0B' : '#10B981', fontWeight: '900' }}>
                                    {paperPhotoUrl ? 'Planilla Física (Foto Adjunta)' : 'Checklist Digital en Muelle'}
                                </span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                <span style={{ color: 'var(--ops-text-muted)', fontWeight: '700' }}>PEDIDOS RECTIFICADOS:</span>
                                <span style={{ color: 'var(--ops-primary)', fontWeight: '900' }}>{stops.length} de {stops.length} Paradas</span>
                            </div>
                        </div>

                        {/* Resumen de Novedades de Escasez Detectadas */}
                        {allShortages.length > 0 && (
                            <div style={{ 
                                backgroundColor: 'rgba(245, 158, 11, 0.08)', 
                                border: '1px solid rgba(245, 158, 11, 0.35)', 
                                borderRadius: '16px', 
                                padding: '1rem', 
                                marginBottom: '1.25rem' 
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.6rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#F59E0B', fontWeight: '900', fontSize: '0.8rem' }}>
                                        <AlertTriangle size={16} />
                                        <span>Novedades a Radicar en Gestión de Calidad ({allShortages.length}):</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const affectedOrderIds = Array.from(new Set(allShortages.map(s => s.order_id)));
                                            void persistShortagesAndOpenRemisions(affectedOrderIds, allShortages);
                                        }}
                                        style={{
                                            padding: '4px 8px',
                                            borderRadius: '6px',
                                            backgroundColor: '#0F172A',
                                            border: '1px solid #38BDF8',
                                            color: '#38BDF8',
                                            fontSize: '0.72rem',
                                            fontWeight: '800',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '4px'
                                        }}
                                        title="Abrir remisiones corregidas para impresión física"
                                    >
                                        <Printer size={12} /> Imprimir Remisiones Corregidas
                                    </button>
                                </div>

                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '160px', overflowY: 'auto', paddingRight: '4px' }}>
                                    {allShortages.map((sh, idx) => (
                                        <div key={idx} style={{ 
                                            backgroundColor: 'rgba(0,0,0,0.25)', 
                                            borderRadius: '8px', 
                                            padding: '0.45rem 0.65rem', 
                                            fontSize: '0.74rem',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center'
                                        }}>
                                            <div>
                                                <strong style={{ color: '#FCD34D' }}>{sh.product_name}</strong>
                                                <span style={{ color: 'var(--ops-text-muted)', marginLeft: '6px' }}>({sh.customer_name})</span>
                                            </div>
                                            <div style={{ color: '#F59E0B', fontWeight: '900' }}>
                                                -{sh.missing_quantity} {sh.unit} (Cargó {sh.actual_quantity})
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div style={{ fontSize: '0.7rem', color: '#FCD34D', marginTop: '0.6rem', lineHeight: '1.3' }}>
                                    {(() => {
                                        const rcaSummaries = Array.from(
                                            new Set(
                                                allShortages.map((sh: any) => {
                                                    const rca = resolveRectificationShortageRca(sh.reason);
                                                    return `${rca.label} → ${rca.responsibleLabel}`;
                                                })
                                            )
                                        );
                                        return (
                                            <>
                                                Se insertará ticket en Calidad (RCA: <em>{rcaSummaries.join(' | ')}</em>).<br/>
                                                La facturación se generará por el valor neto exacto sin requerir notas crédito posteriores.
                                            </>
                                        );
                                    })()}
                                </div>
                            </div>
                        )}

                        {/* Declaración de Responsabilidad (Checkbox obligatorio) */}
                        <label style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '10px',
                            backgroundColor: totalShortagesCount > 0 ? 'rgba(245, 158, 11, 0.08)' : 'rgba(16, 185, 129, 0.08)',
                            border: `1px solid ${totalShortagesCount > 0 ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
                            padding: '0.85rem',
                            borderRadius: '14px',
                            cursor: 'pointer',
                            marginBottom: '1.5rem'
                        }}>
                            <input 
                                type="checkbox" 
                                checked={certifiedAgreed} 
                                onChange={e => setCertifiedAgreed(e.target.checked)}
                                style={{ marginTop: '3px', cursor: 'pointer', accentColor: totalShortagesCount > 0 ? '#F59E0B' : '#10B981', width: '18px', height: '18px' }}
                            />
                            <span style={{ fontSize: '0.8rem', fontWeight: '800', color: 'var(--ops-text)', lineHeight: '1.35' }}>
                                Certifico formalmente que he auditado el cargue del camión <strong style={{ color: totalShortagesCount > 0 ? '#F59E0B' : 'var(--ops-primary)' }}>{vehiclePlate}</strong>, confirmo que las cantidades declaradas coinciden con el furgón y autorizo la salida a reparto.
                            </span>
                        </label>

                        {/* Botones de Acción */}
                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                            <button
                                type="button"
                                onClick={() => setShowCertificationModal(false)}
                                style={{
                                    flex: 1,
                                    padding: '0.75rem',
                                    borderRadius: '12px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: 'transparent',
                                    color: 'var(--ops-text-muted)',
                                    fontWeight: '800',
                                    fontSize: '0.8rem',
                                    cursor: 'pointer'
                                }}
                            >
                                Volver a Revisar
                            </button>

                            <button
                                type="button"
                                onClick={finalizeCertification}
                                disabled={!certifiedAgreed || submittingCertification}
                                style={{
                                    flex: 2,
                                    padding: '0.75rem',
                                    borderRadius: '12px',
                                    border: 'none',
                                    backgroundColor: certifiedAgreed ? (totalShortagesCount > 0 ? '#D97706' : '#10B981') : 'var(--ops-border)',
                                    color: certifiedAgreed ? 'white' : 'var(--ops-text-muted)',
                                    fontWeight: '900',
                                    fontSize: '0.85rem',
                                    cursor: certifiedAgreed && !submittingCertification ? 'pointer' : 'not-allowed',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '8px',
                                    boxShadow: certifiedAgreed ? '0 4px 14px rgba(0,0,0,0.4)' : 'none'
                                }}
                            >
                                <Truck size={16} /> {submittingCertification ? 'CERTIFICANDO Y RADICANDO...' : 'CONFIRMAR Y ENVIAR A TRANSPORTE'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            <RedBoxDrawerButton stage="rectificar" floating />
        </div>
    );
}
