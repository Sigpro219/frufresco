'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { isAbortError, diagnoseStorageError } from '@/lib/errorUtils';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, MapPin, Camera, X, Check, AlertTriangle, Package, CornerDownRight } from 'lucide-react';
import RoleProcessGuide from '@/components/common/RoleProcessGuide';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import VendorSignaturePad from '@/components/ops/VendorSignaturePad';
import { reportErrorToBlackBox } from '@/lib/telemetry/gembaBlackBox';
import { buildRcaMetadataTag } from '@/lib/rcaTaxonomy';
import { resolvePhysicalInstruction } from '@/lib/orderUtils';
import { fetchActiveShiftClient } from '@/lib/ops/operationalShift';
import { useMobileGpsTracker } from '@/components/telemetry/MobileGpsTracker';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';

const COD_PAYMENT_METHODS = new Set(['contra_entrega', 'contraentrega', 'cash_on_delivery']);

function isCodPaymentMethod(order?: { payment_method?: string | null } | null): boolean {
    const normalized = String(order?.payment_method || '').trim().toLowerCase();
    return COD_PAYMENT_METHODS.has(normalized);
}

async function compressEvidenceImage(file: File): Promise<{ uploadBlob: Blob; fileExt: string }> {
    const fallbackExt = file.name.split('.').pop() || 'jpg';
    if (typeof window === 'undefined' || !file.type.startsWith('image/')) {
        return { uploadBlob: file, fileExt: fallbackExt };
    }
    try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
            reader.readAsDataURL(file);
        });
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
            el.src = dataUrl;
        });
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || 1) * scale));
        const height = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return { uploadBlob: file, fileExt: fallbackExt };
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.75)
        );
        if (!compressed || compressed.size >= file.size) {
            return { uploadBlob: file, fileExt: fallbackExt };
        }
        return { uploadBlob: compressed, fileExt: 'jpg' };
    } catch {
        return { uploadBlob: file, fileExt: fallbackExt };
    }
}

interface DeliverableItem {
    id: string;
    product_id: string;
    product_name: string;
    quantity: number;
    picked_quantity: number;
    returned_qty: number;
    unit: string;
    physical_instruction?: string | null;
    return_reason?: string;
    return_evidence_url?: string;
}

export default function DeliveryConfirmationPage() {
    const { id } = useParams(); // stop_id
    const router = useRouter();
    const [stop, setStop] = useState<any>(null);
    const [items, setItems] = useState<DeliverableItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    // Form States
    const [hasNovedad, setHasNovedad] = useState(false);
    const [novedadReason, setNovedadReason] = useState('');
    const [canastillasDelivered, setCanastillasDelivered] = useState(0);
    const [canastillasReceived, setCanastillasReceived] = useState(0);
    const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
    const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
    const [crateDamageEvidenceUrl, setCrateDamageEvidenceUrl] = useState<string | null>(null);
    const [collectedAmount, setCollectedAmount] = useState<number | ''>('');
    const [collectedMethod, setCollectedMethod] = useState<'efectivo' | 'transferencia'>('efectivo');
    const [routePlate, setRoutePlate] = useState<string>('');
    const [hasHardwareGps, setHasHardwareGps] = useState<boolean>(false);
    const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [showNoPhotoConfirm, setShowNoPhotoConfirm] = useState(false);

    useMobileGpsTracker({
        plate: routePlate,
        enabled: Boolean(routePlate && !hasHardwareGps)
    });

    const RETURN_REASONS = [
        "Producto en mal estado",
        "Calidad no aceptable",
        "Error en cantidad",
        "Maduración inadecuada",
        "Precio incorrecto",
        "Otro"
    ];

    const TOTAL_CANCELLATION_REASONS = [
        "Cliente no estaba en casa",
        "Local cerrado",
        "Dirección incorrecta",
        "Cliente rechaza pedido completo",
        "Cancelado por central"
    ];

    const fetchStopData = useCallback(async () => {
        try {
            setLoading(true);

            const { data, error } = await supabase
                .from('route_stops')
                .select(`
                    id, route_id, status,
                    routes:route_id ( vehicle_plate ),
                    orders:order_id (
                        id, profile_id, sequence_id, shipping_address, payment_method, payment_status, total, origin_source, admin_notes, billing_cut_id,
                        profiles:profile_id (
                            id, company_name, contact_name, role, needs_crates, crate_balance
                        ),
                        order_items (
                            id, product_id, quantity, picked_quantity, unit, nickname, variant_label, selected_options,
                            products (id, name, unit_of_measure, accounting_id)
                        )
                    )
                `)
                .eq('id', id)
                .single();

            if (error) throw error;

            const routeObj = Array.isArray((data as any)?.routes) ? (data as any).routes[0] : (data as any)?.routes;
            if (routeObj?.vehicle_plate) {
                setRoutePlate(routeObj.vehicle_plate);
                const { data: fv, error: fvErr } = await supabase
                    .from('fleet_vehicles')
                    .select('tracking_source, last_gps_sync, gps_imei')
                    .ilike('plate', routeObj.vehicle_plate)
                    .maybeSingle();
                if (fvErr) throw fvErr;
                setHasHardwareGps(Boolean(
                    fv?.gps_imei &&
                    fv?.tracking_source === 'hardware_gps' &&
                    fv?.last_gps_sync &&
                    Date.now() - new Date(fv.last_gps_sync).getTime() < 5 * 60 * 1000
                ));
            }

            if (data && data.orders) {
                const orderAny = data.orders as any;
                const p = orderAny.profiles;
                let name = 'Cliente';
                if (p) {
                    name = p.role === 'b2b_client' 
                        ? (p.company_name || 'Sin Razón Social') 
                        : (p.contact_name || p.company_name || 'Cliente B2C');
                }
                orderAny.customer_name = name;
            }

            setStop(data);
            if (data?.orders) {
                setCollectedAmount((data.orders as any).total || 0);
            }
            
            // Initialize items with 0 returned_qty (preserve picked_quantity = 0 without falsy fallback)
            const order = (data as any).orders;
            if (order?.order_items) {
                const formattedItems = (order.order_items as any[]).map(item => {
                    const variant = item.variant_label || item.nickname || '';
                    const prodName = item.products?.accounting_id ? `#${item.products.accounting_id} ${item.products?.name || 'Producto'}` : (item.products?.name || 'Producto');
                    const dispName = variant ? `${prodName} (${variant})` : prodName;
                    const physicalInst = resolvePhysicalInstruction({
                        quantity: item.quantity,
                        unit: item.products?.unit_of_measure,
                        variant_label: item.variant_label,
                        nickname: item.nickname,
                        selected_options: item.selected_options
                    });
                    return {
                        id: item.id,
                        product_id: item.product_id || item.products?.id,
                        product_name: dispName,
                        quantity: item.quantity,
                        picked_quantity: item.picked_quantity !== null && item.picked_quantity !== undefined ? Number(item.picked_quantity) : Number(item.quantity),
                        returned_qty: 0,
                        unit: item.unit || item.products?.unit_of_measure || 'un',
                        physical_instruction: physicalInst
                    };
                });
                setItems(formattedItems);
            }
        } catch (err) {
            if (isAbortError(err)) return;
            console.error('Error fetching stop:', err);
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        if (id) fetchStopData();
    }, [id, fetchStopData]);

    const handleReturnQtyChange = (itemId: string, val: number) => {
        setItems(prev => prev.map(item => 
            item.id === itemId ? { ...item, returned_qty: val } : item
        ));
    };

    const handleItemReasonChange = (itemId: string, reason: string) => {
        setItems(prev => prev.map(item => 
            item.id === itemId ? { ...item, return_reason: reason } : item
        ));
    };

    const handleItemPhotoUpload = async (itemId: string, e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            setSaving(true);
            const { uploadBlob, fileExt } = await compressEvidenceImage(file);
            const fileName = `ret_${itemId}_${Date.now()}.${fileExt}`;
            const { error: uploadError } = await supabase.storage
                .from('delivery-evidence')
                .upload(fileName, uploadBlob);

            if (uploadError) {
                diagnoseStorageError(uploadError, 'delivery-evidence');
                throw uploadError;
            }

            const { data: { publicUrl } } = supabase.storage
                .from('delivery-evidence')
                .getPublicUrl(fileName);
            const url = publicUrl;

            setItems(prev => prev.map(item => 
                item.id === itemId ? { ...item, return_evidence_url: url } : item
            ));
        } catch (err) {
            console.error('Error uploading item photo:', err);
            reportErrorToBlackBox({ source: 'ops', module: 'ops_driver_delivery', route: `/ops/driver/delivery/${String(id)}`, error: err });
            setFeedbackBanner({ type: 'error', text: 'Error al subir foto del producto.' });
        } finally {
            setSaving(false);
        }
    };

    const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            setSaving(true);

            const { uploadBlob, fileExt } = await compressEvidenceImage(file);
            const fileName = `${id}_${Date.now()}.${fileExt}`;
            const { error: uploadError } = await supabase.storage
                .from('delivery-evidence')
                .upload(fileName, uploadBlob);

            if (uploadError) {
                diagnoseStorageError(uploadError, 'delivery-evidence');
                throw uploadError;
            }

            const { data: { publicUrl } } = supabase.storage
                .from('delivery-evidence')
                .getPublicUrl(fileName);

            setEvidenceUrl(publicUrl);
        } catch (err) {
            console.error('Error uploading photo:', err);
            reportErrorToBlackBox({ source: 'ops', module: 'ops_driver_delivery', route: `/ops/driver/delivery/${String(id)}`, error: err });
            setFeedbackBanner({
                type: 'error',
                text: 'Error al subir foto: ' + (err instanceof Error ? err.message : 'Verifica conexión o permisos del bucket.'),
            });
        } finally {
            setSaving(false);
        }
    };

    const handleCratePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            setSaving(true);
            const { uploadBlob, fileExt } = await compressEvidenceImage(file);
            const fileName = `crate_${id}_${Date.now()}.${fileExt}`;
            const { error: uploadError } = await supabase.storage.from('delivery-evidence').upload(fileName, uploadBlob);
            if (uploadError) {
                diagnoseStorageError(uploadError, 'delivery-evidence');
                throw uploadError;
            }
            const { data: { publicUrl } } = supabase.storage.from('delivery-evidence').getPublicUrl(fileName);
            setCrateDamageEvidenceUrl(publicUrl);
        } catch (err) {
            console.error('Error uploading crate photo:', err);
        } finally {
            setSaving(false);
        }
    };

    const uploadSignatureBlob = async (dataUrl: string): Promise<string> => {
        if (!dataUrl.startsWith('data:')) {
            return dataUrl;
        }
        const blobRes = await fetch(dataUrl);
        const blob = await blobRes.blob();
        const fileName = `pod_sig_${String(id)}_${Date.now()}.png`;
        const { error: sigUploadErr } = await supabase.storage
            .from('delivery-evidence')
            .upload(fileName, blob, { contentType: 'image/png', upsert: true });
        if (sigUploadErr) {
            diagnoseStorageError(sigUploadErr, 'delivery-evidence');
            throw sigUploadErr;
        }
        const { data: { publicUrl } } = supabase.storage
            .from('delivery-evidence')
            .getPublicUrl(fileName);
        return publicUrl;
    };

    const handleFinalize = async (skipNoPhotoCheck = false) => {
        const isTotalCancellation = hasNovedad && TOTAL_CANCELLATION_REASONS.includes(novedadReason);
        const partialReturns = items.filter(i => i.returned_qty > 0);

        if (hasNovedad && !isTotalCancellation && partialReturns.length === 0) {
            setFeedbackBanner({
                type: 'error',
                text: 'Debes ingresar DV > 0 en al menos un producto para reportar devolución parcial.'
            });
            return;
        }

        if (!skipNoPhotoCheck && !evidenceUrl && !signatureDataUrl) {
            setShowNoPhotoConfirm(true);
            return;
        }
        if (skipNoPhotoCheck) setShowNoPhotoConfirm(false);

        if (isCodPaymentMethod(stop?.orders) && !isTotalCancellation && Number(collectedAmount || 0) <= 0) {
            const confirmedZeroCod =
                typeof window !== 'undefined'
                    ? window.confirm('Este pedido es Contra Entrega y tiene recaudo en $0. ¿Confirmas cerrar la entrega sin cobro?')
                    : true;
            if (!confirmedZeroCod) return;
        }

        try {
            setSaving(true);
            setShowNoPhotoConfirm(false);

            const activeShift = await fetchActiveShiftClient();
            const isMirrorMode = activeShift?.mode === 'manual_mirror';

            let finalSignatureUrl: string | null = null;
            if (signatureDataUrl) {
                finalSignatureUrl = await uploadSignatureBlob(signatureDataUrl);
            }

            // 1. Registrar primero novedades, billing_returns y PQRs (antes de cerrar parada/ruta)
            if (!isMirrorMode && isTotalCancellation) {
                const { error: cancelEvErr } = await supabase.from('delivery_events').insert({
                    stop_id: id,
                    order_id: stop.orders.id,
                    event_type: 'cancellation',
                    description: novedadReason,
                    evidence_url: evidenceUrl
                });
                if (cancelEvErr) throw cancelEvErr;

                if (items && items.length > 0) {
                    for (const item of items) {
                        const qtyRet = item.picked_quantity ?? item.quantity;
                        if (qtyRet <= 0) continue;
                        const dedupKey = `driver_${stop.orders.id}_${item.product_id}`;
                        const brPayload: Record<string, any> = {
                            order_id: stop.orders.id,
                            product_id: item.product_id,
                            quantity_returned: qtyRet,
                            reason: `Cancelación Total en Entrega: ${novedadReason}`,
                            photo_url: evidenceUrl,
                            status: 'pending_review',
                            source: 'driver_app',
                            dedup_key: dedupKey,
                            defect_category_l1: 'comercial_cliente',
                            defect_subtype_l2: 'sobrestock_cliente',
                            imputed_responsible: 'cliente',
                        };
                        const { error: brErr } = await supabase.from('billing_returns').insert(brPayload);
                        if (brErr && brErr.code !== '23505') {
                            throw brErr;
                        }
                    }
                }

                // Automatic insertion into customer_service_pqrs
                const clientId = stop.orders?.profiles?.id || (stop.orders as any)?.profile_id;
                const isReplacement = stop.orders?.origin_source === 'customer_service' || (stop.orders?.admin_notes || '').includes('REPOSICIÓN');
                if (clientId) {
                    const rcaTag = buildRcaMetadataTag({
                        categoryL1: 'comercial_cliente',
                        subtypeL2: 'sobrestock_cliente',
                        responsible: 'cliente',
                        notes: `Cancelación total reportada por conductor: ${novedadReason}`,
                        isReplacementRejection: isReplacement
                    });

                    const subject = isReplacement 
                        ? `[ALERTA PING-PONG] Cancelación de Reposición - Pedido #${stop.orders.sequence_id || stop.orders.id.substring(0, 8)}`
                        : `[Conductor] Cancelación Total en Entrega - Pedido #${stop.orders.sequence_id || stop.orders.id.substring(0, 8)}`;

                    const desc = isReplacement
                        ? `[ALERTA CORTE DE BUCLE]: Este pedido era una REPOSICIÓN previa. El cliente canceló la entrega. NO volver a reprogramar despacho; compensar mediante Nota Crédito.\n\nMotivo del conductor: ${novedadReason}\nCliente: ${stop.orders.customer_name}\nDirección: ${stop.orders.shipping_address}\n\n${rcaTag}`
                        : `El conductor reportó cancelación total de la entrega en sitio.\n\nMotivo del conductor: ${novedadReason}\nCliente: ${stop.orders.customer_name}\nDirección: ${stop.orders.shipping_address}\n\n${rcaTag}`;

                    const { error: pqrCancelErr } = await supabase.from('customer_service_pqrs').insert({
                        client_id: clientId,
                        order_id: stop.orders.id,
                        type: 'reclamo',
                        category: 'entrega',
                        priority: 'urgent',
                        subject: subject,
                        description: desc,
                        primary_photo_url: evidenceUrl,
                        status: 'pending'
                    });
                    if (pqrCancelErr) throw pqrCancelErr;
                }
            } else if (!isMirrorMode && hasNovedad) {
                const isReplacement = stop.orders?.origin_source === 'customer_service' || (stop.orders?.admin_notes || '').includes('REPOSICIÓN');
                for (const item of partialReturns) {
                    const { error: partEvErr } = await supabase.from('delivery_events').insert({
                        stop_id: id,
                        order_id: stop.orders.id,
                        event_type: 'partial_rejection',
                        description: `PRODUCTO: ${item.product_name} | MOTIVO: ${item.return_reason || 'No especificado'} | CANT: ${item.returned_qty}`,
                        evidence_url: item.return_evidence_url || evidenceUrl
                    });
                    if (partEvErr) throw partEvErr;

                    const dedupKey = `driver_${stop.orders.id}_${item.product_id}`;
                    const brPayload: Record<string, any> = {
                        order_id: stop.orders.id,
                        product_id: item.product_id,
                        quantity_returned: item.returned_qty,
                        reason: item.return_reason || `Novedad de entrega reportada por conductor`,
                        photo_url: item.return_evidence_url || evidenceUrl,
                        status: 'pending_review',
                        source: 'driver_app',
                        dedup_key: dedupKey,
                        defect_category_l1: 'dano_mecanico',
                        defect_subtype_l2: 'golpe_magulladura',
                        imputed_responsible: 'transporte',
                    };
                    const { error: brErr } = await supabase.from('billing_returns').insert(brPayload);
                    if (brErr) {
                        if (brErr.code === '23505') {
                            const { error: brUpdErr } = await supabase
                                .from('billing_returns')
                                .update({
                                    quantity_returned: item.returned_qty,
                                    reason: brPayload.reason,
                                    photo_url: brPayload.photo_url,
                                    defect_category_l1: brPayload.defect_category_l1,
                                    defect_subtype_l2: brPayload.defect_subtype_l2,
                                    imputed_responsible: brPayload.imputed_responsible,
                                })
                                .eq('dedup_key', dedupKey)
                                .in('status', ['pending_review', 'approved']);
                            if (brUpdErr) throw brUpdErr;
                        } else {
                            throw brErr;
                        }
                    }
                }

                if (partialReturns.length > 0) {
                    const clientId = stop.orders?.profiles?.id || (stop.orders as any)?.profile_id;
                    if (clientId) {
                        const itemsSummary = partialReturns.map(i => `• ${i.product_name}: ${i.returned_qty} ${i.unit} devueltos (Motivo: ${i.return_reason || 'No especificado'})`).join('\n');
                        const firstPhoto = partialReturns.find(i => i.return_evidence_url)?.return_evidence_url || evidenceUrl;
                        const additionalPhotos = partialReturns
                            .filter(i => i.return_evidence_url && i.return_evidence_url !== firstPhoto)
                            .map(i => i.return_evidence_url as string);

                        const rcaTag = buildRcaMetadataTag({
                            categoryL1: 'dano_mecanico',
                            subtypeL2: 'golpe_magulladura',
                            responsible: 'transporte',
                            notes: `Rechazo parcial en entrega conductor`,
                            isReplacementRejection: isReplacement
                        });

                        const subject = isReplacement 
                            ? `[ALERTA PING-PONG] Rechazo Parcial en Reposición - Pedido #${stop.orders.sequence_id || stop.orders.id.substring(0, 8)}`
                            : `[Conductor] Rechazo Parcial en Entrega - Pedido #${stop.orders.sequence_id || stop.orders.id.substring(0, 8)}`;

                        const desc = isReplacement
                            ? `[ALERTA CORTE DE BUCLE]: Este pedido era una REPOSICIÓN previa. El cliente devolvió parcialmente los productos. NO volver a reprogramar; liquidar los kilos rechazados como Nota Crédito.\n\n${itemsSummary}\n\nCliente: ${stop.orders.customer_name}\nDirección: ${stop.orders.shipping_address}\n\n${rcaTag}`
                            : `El conductor registró devolución de producto(s) en sitio:\n\n${itemsSummary}\n\nCliente: ${stop.orders.customer_name}\nDirección: ${stop.orders.shipping_address}\n\n${rcaTag}`;

                        const { error: pqrPartErr } = await supabase.from('customer_service_pqrs').insert({
                            client_id: clientId,
                            order_id: stop.orders.id,
                            type: 'reclamo',
                            category: 'producto',
                            priority: isReplacement ? 'urgent' : 'high',
                            subject: subject,
                            description: desc,
                            primary_photo_url: firstPhoto,
                            additional_photos: additionalPhotos.length > 0 ? additionalPhotos : null,
                            status: 'pending'
                        });
                        if (pqrPartErr) throw pqrPartErr;
                    }
                }
            }

            // 2. Actualizar parada, pedido y cierre de ruta solo después de persistir novedades/retornos
            const isContraEntrega = isCodPaymentMethod(stop?.orders);
            const finalCollectedAmount = (isContraEntrega && !isTotalCancellation)
                ? (collectedAmount === '' ? 0 : collectedAmount)
                : 0;
            const finalCollectedMethod = (isContraEntrega && !isTotalCancellation)
                ? collectedMethod
                : 'none';

            const { error: stopUpdErr } = await supabase.from('route_stops').update({
                status: isTotalCancellation ? 'failed' : 'delivered',
                completion_time: new Date().toISOString(),
                collected_amount: finalCollectedAmount,
                collected_method: finalCollectedMethod,
                pod_photo_url: evidenceUrl || null,
                pod_signature_url: finalSignatureUrl,
            }).eq('id', id);
            if (stopUpdErr) throw stopUpdErr;

            if (!isMirrorMode && stop?.orders?.id) {
                const { error: orderStatusErr } = await supabase
                    .from('orders')
                    .update({ status: 'delivered' })
                    .eq('id', stop.orders.id);
                if (orderStatusErr) throw orderStatusErr;
            }

            const { data: remainingStops, error: remStopsErr } = await supabase
                .from('route_stops')
                .select('id, status')
                .eq('route_id', stop.route_id);
            if (remStopsErr) throw remStopsErr;

            const hasPending = remainingStops?.some(s => s.id !== id && (s.status === 'pending' || s.status === 'arrived'));
            if (!hasPending) {
                const { error: routeDoneErr } = await supabase
                    .from('routes')
                    .update({ status: 'completed' })
                    .eq('id', stop.route_id);
                if (routeDoneErr) throw routeDoneErr;
            }

            if (isMirrorMode) {
                setFeedbackBanner({ type: 'success', text: 'Entrega validada en Modo Espejo (sin duplicar asientos manuales).' });
                router.push(`/ops/driver/route-map/${stop.route_id}`);
                return;
            }

            // 3. Inventory Integration (Returns ya registrados canónicamente arriba como 'route_return' hacia Columna O)
            
            // 4. Record Canastillas movement & atomic balance update (excluyendo canastillas compradas B2C Escenario 459)
            const purchasedStorefrontCratesQty = items
                .filter(i => i.product_id === STOREFRONT_CRATE_PRODUCT_ID)
                .reduce((acc, i) => acc + Math.max(0, Number(i.picked_quantity ?? i.quantity) || 0), 0);
            const loanableCratesDelivered = Math.max(0, canastillasDelivered - purchasedStorefrontCratesQty);

            if (loanableCratesDelivered > 0 || canastillasReceived > 0) {
                const targetProfileId = (stop?.orders as any)?.profile_id || (stop?.orders as any)?.profiles?.id;
                const targetOrderId = stop?.orders?.id;
                const netChange = loanableCratesDelivered - canastillasReceived;

                let newBalance: number | null = null;
                if (targetProfileId) {
                    const { data: profData, error: profFetchErr } = await supabase
                        .from('profiles')
                        .select('crate_balance')
                        .eq('id', targetProfileId)
                        .single();
                    if (profFetchErr) throw profFetchErr;
                    
                    const currentBal = Number(profData?.crate_balance || 0);
                    newBalance = Math.max(0, currentBal + netChange);

                    const { error: profUpdErr } = await supabase
                        .from('profiles')
                        .update({ crate_balance: newBalance })
                        .eq('id', targetProfileId);
                    if (profUpdErr) throw profUpdErr;
                }

                const { error: assetErr } = await supabase.from('asset_movements').insert({
                    route_id: stop.route_id,
                    order_id: targetOrderId || null,
                    profile_id: targetProfileId || null,
                    type: netChange >= 0 ? 'delivery' : 'pickup',
                    movement_type: loanableCratesDelivered > 0 && canastillasReceived > 0 
                        ? 'exchange' 
                        : (loanableCratesDelivered > 0 ? 'delivery_loan' : 'driver_pickup'),
                    delivered_qty: loanableCratesDelivered,
                    received_qty: canastillasReceived,
                    quantity: netChange,
                    balance_after: newBalance,
                    notes: `Despacho Remisión #${(stop?.orders as any)?.sequence_id || 'S/N'}: ${loanableCratesDelivered} prest. (${purchasedStorefrontCratesQty} compradas B2C) / ${canastillasReceived} rec. (${stop.orders?.customer_name || 'Cliente'})`,
                    evidence_url: evidenceUrl || null
                });
                if (assetErr) throw assetErr;
            }

            if (crateDamageEvidenceUrl) {
                const { error: dmgErr } = await supabase.from('asset_movements').insert({
                    route_id: stop.route_id,
                    order_id: stop.order_id || (stop.orders as any)?.id || null,
                    profile_id: (stop.orders as any)?.profile_id || (stop.orders as any)?.profiles?.id || null,
                    type: 'damage',
                    movement_type: 'crate_damage',
                    delivered_qty: 0,
                    received_qty: 0,
                    quantity: 0,
                    notes: `Evidencia daño/pérdida de canastilla en Remisión #${(stop?.orders as any)?.sequence_id || 'S/N'} (${stop.orders?.customer_name || 'Cliente'})`,
                    evidence_url: crateDamageEvidenceUrl
                });
                if (dmgErr) throw dmgErr;
            }

            setFeedbackBanner({ type: 'success', text: 'Entrega finalizada e inventario sincronizado.' });
            router.push(`/ops/driver/route-map/${stop.route_id}`);
        } catch (err: unknown) {
            console.error('Error finalizing delivery:', err);
            reportErrorToBlackBox({ source: 'ops', module: 'ops_driver_delivery', route: `/ops/driver/delivery/${String(id)}`, error: err });
            const message = err instanceof Error ? err.message : 'Error desconocido';
            setFeedbackBanner({ type: 'error', text: 'Error al guardar reporte: ' + message });
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--ops-text-muted)' }}>Preparando remisión...</div>;

    return (
        <div style={{ padding: '1rem', paddingBottom: '7rem', maxWidth: '600px', margin: '0 auto', color: 'var(--ops-text)', minHeight: '100vh', backgroundColor: 'var(--ops-bg)' }}>
            {feedbackBanner && (
                <div
                    style={{
                        marginBottom: '1rem',
                        padding: '0.75rem 0.9rem',
                        borderRadius: '12px',
                        border: `1.5px solid ${feedbackBanner.type === 'error' ? '#EF4444' : '#10B981'}`,
                        backgroundColor: feedbackBanner.type === 'error' ? 'var(--ops-card-danger-bg)' : 'var(--ops-pill-done-bg)',
                        color: feedbackBanner.type === 'error' ? '#EF4444' : 'var(--ops-pill-done-text)',
                        fontWeight: 800,
                        fontSize: '0.84rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                    }}
                >
                    <span>{feedbackBanner.text}</span>
                    <button type="button" onClick={() => setFeedbackBanner(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
                        <X size={15} />
                    </button>
                </div>
            )}
             <header style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <button 
                        onClick={() => router.back()} 
                        style={{ 
                            background: 'rgba(255, 255, 255, 0.05)', 
                            border: '1px solid rgba(255, 255, 255, 0.08)', 
                            color: 'white', 
                            padding: '0.6rem', 
                            borderRadius: '12px',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}
                    >
                        <ArrowLeft size={18} />
                    </button>
                    <h1 style={{ fontSize: '1.4rem', fontWeight: '900', margin: 0, letterSpacing: '-0.3px' }}>
                        Cierre de <span style={{ color: '#059669' }}>Entrega</span>
                    </h1>
                </div>
                <RoleProcessGuide role="driver" compact sectionTitle="Protocolo Conductor" />
            </header>

            <div className="premium-card" style={{ 
                padding: '1.5rem', 
                marginBottom: '1.5rem' 
            }}>
                {/* Alerta si es Pedido de Reposición */}
                {(stop?.orders?.origin_source === 'customer_service' || (stop?.orders?.admin_notes || '').includes('REPOSICIÓN')) && (
                    <div style={{
                        backgroundColor: 'rgba(239, 68, 68, 0.15)',
                        border: '1px solid rgba(239, 68, 68, 0.4)',
                        borderRadius: '10px',
                        padding: '0.75rem 1rem',
                        marginBottom: '1rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        fontSize: '0.75rem',
                        color: '#FCA5A5'
                    }}>
                        <AlertTriangle size={20} color="#F87171" style={{ flexShrink: 0 }} />
                        <div>
                            <strong style={{ color: 'white', fontSize: '0.8rem', display: 'block' }}>PEDIDO DE REPOSICIÓN (REGLA DE CORTE DE BUCLE)</strong>
                            Si el cliente rechaza algún producto, el saldo NO se reprogramará en un tercer viaje. Se liquidará contablemente como Nota Crédito.
                        </div>
                    </div>
                )}

                <div style={{ fontSize: '1.2rem', fontWeight: '800', color: 'white' }}>{stop?.orders?.customer_name || 'Cargando cliente...'}</div>
                <div style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}>
                    <MapPin size={14} style={{ color: '#059669' }} /> 
                    <span>{stop?.orders?.shipping_address || 'Sin dirección'}</span>
                </div>

                {/* Alerta Cobro Contra Entrega */}
                {isCodPaymentMethod(stop?.orders) && (
                    <div style={{
                        backgroundColor: 'rgba(245, 158, 11, 0.1)',
                        border: '1px solid rgba(245, 158, 11, 0.3)',
                        borderRadius: '12px',
                        padding: '1rem',
                        marginBottom: '1.5rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        textAlign: 'left'
                    }}>
                        <AlertTriangle size={24} color="#F59E0B" />
                        <div>
                            <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#F59E0B', letterSpacing: '0.5px', textTransform: 'uppercase', fontFamily: 'var(--font-inter), sans-serif' }}>
                                PAGO CONTRA ENTREGA REQUERIDO
                            </div>
                            <div style={{ fontSize: '1.2rem', fontWeight: '900', color: 'white', marginTop: '2px', fontFamily: 'var(--font-outfit), sans-serif' }}>
                                Cobrar: {(stop?.orders?.total || 0).toLocaleString('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 })}
                            </div>
                        </div>
                    </div>
                )}

                {/* Resumen de Productos a Entregar */}
                {items.length > 0 && (
                    <div style={{ backgroundColor: 'rgba(15, 23, 42, 0.6)', padding: '1rem 1.25rem', borderRadius: '16px', border: '1px solid rgba(255, 255, 255, 0.08)', marginBottom: '1.5rem' }}>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#10B981', marginBottom: '0.8rem', letterSpacing: '0.5px' }}>
                            PRODUCTOS A ENTREGAR ({items.length})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                            {items.map(item => (
                                <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.4rem' }}>
                                    <div style={{ flex: 1, paddingRight: '0.5rem' }}>
                                        <div style={{ fontSize: '0.85rem', fontWeight: '700', color: 'white' }}>{item.product_name}</div>
                                        {item.physical_instruction && (
                                            <div style={{ fontSize: '0.72rem', color: '#6EE7B7', fontWeight: '700', marginTop: '1px' }}>
                                                ↳ {item.physical_instruction}
                                            </div>
                                        )}
                                    </div>
                                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                        <span style={{ fontSize: '0.85rem', fontWeight: '800', color: '#F3F4F6' }}>
                                            {item.picked_quantity ?? item.quantity} {item.unit}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Photo Evidence Section */}
                <div style={{ marginBottom: '1.5rem' }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#059669', marginBottom: '0.6rem', letterSpacing: '0.5px' }}>EVIDENCIA (FOTO)</div>
                    {evidenceUrl ? (
                        <div style={{ position: 'relative' }}>
                             <img src={evidenceUrl} alt="Evidence" style={{ width: '100%', borderRadius: '12px', height: '200px', objectFit: 'cover' }} />
                             <button 
                                onClick={() => setEvidenceUrl(null)} 
                                style={{ 
                                    position: 'absolute', 
                                    top: 10, 
                                    right: 10, 
                                    background: 'rgba(239, 68, 68, 0.85)', 
                                    border: 'none', 
                                    color: 'white', 
                                    borderRadius: '50%', 
                                    width: '30px', 
                                    height: '30px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer'
                                }}
                             >
                                <X size={16} />
                             </button>
                        </div>
                    ) : (
                        <label style={{ 
                            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px',
                            padding: '2rem 1.5rem', border: '1px dashed rgba(255, 255, 255, 0.15)', borderRadius: '12px', cursor: 'pointer',
                            backgroundColor: 'rgba(9, 13, 22, 0.3)', transition: 'all 0.2s ease'
                        }} className="upload-label">
                            <Camera size={32} style={{ color: '#059669' }} />
                            <span style={{ fontSize: '0.8rem', color: '#9CA3AF', fontWeight: '500' }}>Subir foto de la planilla recibida</span>
                            <input type="file" accept="image/*" capture="environment" onChange={handlePhotoUpload} style={{ position: 'absolute', width: '1px', height: '1px', padding: '0', margin: '-1px', overflow: 'hidden', clip: 'rect(0,0,0,0)', border: '0', whiteSpace: 'nowrap' }} />
                        </label>
                    )}

                    <div style={{ marginTop: '0.85rem' }}>
                        <VendorSignaturePad
                            value={signatureDataUrl}
                            onChange={setSignatureDataUrl}
                            disabled={saving}
                            capturedLabel="Firma de cliente capturada (cambiar)"
                            emptyButtonLabel="+ Capturar firma del cliente (POD)"
                            modalTitle="Firma de recibido del cliente (POD)"
                            placeholderLabel="Firma del cliente aquí"
                        />
                    </div>
                </div>

                {/* Canastillas Control */}
                <div style={{ backgroundColor: 'rgba(15, 23, 42, 0.6)', padding: '1.25rem', borderRadius: '16px', border: '1px solid rgba(255, 255, 255, 0.08)', marginBottom: '1.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.8rem', fontSize: '0.75rem', fontWeight: '800', color: stop?.orders?.profiles?.needs_crates !== false ? '#10B981' : '#F59E0B', backgroundColor: stop?.orders?.profiles?.needs_crates !== false ? 'rgba(16, 185, 129, 0.1)' : 'rgba(245, 158, 11, 0.1)', padding: '0.5rem 0.8rem', borderRadius: '8px', border: stop?.orders?.profiles?.needs_crates !== false ? '1px solid rgba(16, 185, 129, 0.2)' : '1px solid rgba(245, 158, 11, 0.2)' }}>
                        {stop?.orders?.profiles?.needs_crates !== false ? (
                            <><Package size={14} /> Cliente CON Préstamo Autorizado. Dejar canastillas prestadas.</>
                        ) : (
                            <><AlertTriangle size={14} /> Cliente SIN Préstamo. Conserve las canastillas vacías en el camión.</>
                        )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                            <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#9CA3AF', marginBottom: '0.4rem', letterSpacing: '0.3px' }}>CANASTILLAS ENTREGADAS</div>
                            <input 
                                type="text" 
                                inputMode="numeric"
                                className="input-op" 
                                value={canastillasDelivered}
                                onChange={(e) => setCanastillasDelivered(parseInt(e.target.value.replace(/[^0-9]/g, ''), 10) || 0)}
                                style={{ 
                                    width: '100%', 
                                    padding: '0.8rem', 
                                    borderRadius: '12px', 
                                    border: '1px solid rgba(255, 255, 255, 0.08)', 
                                    backgroundColor: 'rgba(9, 13, 22, 0.5)', 
                                    color: 'white',
                                    outline: 'none',
                                    fontWeight: '900'
                                }}
                            />
                        </div>
                        <div>
                            <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#9CA3AF', marginBottom: '0.4rem', letterSpacing: '0.3px' }}>CANASTILLAS RECIBIDAS</div>
                            <input 
                                type="text" 
                                inputMode="numeric"
                                className="input-op" 
                                value={canastillasReceived}
                                onChange={(e) => setCanastillasReceived(parseInt(e.target.value.replace(/[^0-9]/g, ''), 10) || 0)}
                                style={{ 
                                    width: '100%', 
                                    padding: '0.8rem', 
                                    borderRadius: '12px', 
                                    border: '1px solid rgba(255, 255, 255, 0.08)', 
                                    backgroundColor: 'rgba(9, 13, 22, 0.5)', 
                                    color: 'white',
                                    outline: 'none',
                                    fontWeight: '900'
                                }}
                            />
                        </div>
                    </div>

                    <div style={{ marginTop: '0.8rem', textAlign: 'right' }}>
                        <label style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', fontWeight: '800', color: '#F87171', backgroundColor: 'rgba(239, 68, 68, 0.1)', padding: '4px 10px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.2)' }}>
                            <Camera size={12} /> {crateDamageEvidenceUrl ? 'Foto Canastilla Adjunta' : 'Reportar Canastilla Dañada / Perdida (Foto)'}
                            <input type="file" accept="image/*" capture="environment" onChange={handleCratePhotoUpload} style={{ display: 'none' }} />
                        </label>
                    </div>
                </div>

                {/* Cobro Contra Entrega Form */}
                {isCodPaymentMethod(stop?.orders) && (
                    <div style={{
                        padding: '1.25rem',
                        borderRadius: '16px',
                        border: '1px solid rgba(5, 150, 105, 0.2)',
                        backgroundColor: 'rgba(5, 150, 105, 0.03)',
                        marginBottom: '1.5rem',
                        textAlign: 'left'
                    }}>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#059669', marginBottom: '0.8rem', letterSpacing: '0.5px', textTransform: 'uppercase', fontFamily: 'var(--font-inter), sans-serif' }}>
                            REGISTRO DE RECAUDO (CONTRA ENTREGA)
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '1rem' }}>
                            <div>
                                <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#9CA3AF', marginBottom: '0.4rem', letterSpacing: '0.3px', fontFamily: 'var(--font-inter), sans-serif' }}>VALOR COBRADO ($)</div>
                                <input 
                                    type="text" 
                                    inputMode="numeric"
                                    className="input-op" 
                                    placeholder="0"
                                    value={collectedAmount}
                                    onChange={(e) => {
                                        const clean = e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '');
                                        setCollectedAmount(clean === '' ? '' : parseInt(clean, 10) || 0);
                                    }}
                                    style={{ 
                                        width: '100%', 
                                        padding: '0.8rem', 
                                        borderRadius: '12px', 
                                        border: '1px solid rgba(255, 255, 255, 0.08)', 
                                        backgroundColor: 'rgba(9, 13, 22, 0.5)', 
                                        color: 'white',
                                        outline: 'none',
                                        fontWeight: 'bold',
                                        fontSize: '1rem',
                                        boxSizing: 'border-box'
                                    }}
                                />
                            </div>
                            <div>
                                <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#9CA3AF', marginBottom: '0.4rem', letterSpacing: '0.3px', fontFamily: 'var(--font-inter), sans-serif' }}>MÉTODO DE COBRO</div>
                                <select 
                                    value={collectedMethod}
                                    onChange={(e: any) => setCollectedMethod(e.target.value)}
                                    style={{ 
                                        width: '100%', 
                                        padding: '0.8rem', 
                                        borderRadius: '12px', 
                                        border: '1px solid rgba(255, 255, 255, 0.08)', 
                                        backgroundColor: 'rgba(9, 13, 22, 0.5)', 
                                        color: 'white',
                                        outline: 'none',
                                        fontWeight: '600',
                                        height: '46px',
                                        boxSizing: 'border-box'
                                    }}
                                >
                                    <option value="efectivo">Efectivo</option>
                                    <option value="transferencia">Transferencia</option>
                                </select>
                            </div>
                        </div>
                    </div>
                )}

                {/* Novedades Switch */}
                <div style={{ marginBottom: '1.5rem' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'white', fontWeight: '600', fontSize: '0.95rem', cursor: 'pointer' }}>
                        <input 
                            type="checkbox" 
                            checked={hasNovedad} 
                            onChange={(e) => setHasNovedad(e.target.checked)} 
                            style={{ 
                                accentColor: '#059669', 
                                width: '16px', 
                                height: '16px' 
                            }} 
                        />
                        ¿Reportar Novedad / Devolución?
                    </label>
                    
                    {hasNovedad && (
                        <div style={{ marginTop: '1.2rem', display: 'flex', flexDirection: 'column', gap: '1.2rem', borderTop: '1px solid rgba(255, 255, 255, 0.08)', paddingTop: '1.2rem' }}>
                            <div>
                                <div style={{ fontSize: '0.7rem', color: '#F59E0B', fontWeight: '800', marginBottom: '0.4rem', letterSpacing: '0.5px' }}>TIPO DE NOVEDAD</div>
                                <select 
                                    value={novedadReason}
                                    onChange={(e) => {
                                        setNovedadReason(e.target.value);
                                        // If total cancellation, clear individual returns
                                        if (TOTAL_CANCELLATION_REASONS.includes(e.target.value)) {
                                            setItems(prev => prev.map(i => ({ ...i, returned_qty: 0 })));
                                        }
                                    }}
                                    style={{ 
                                        width: '100%', 
                                        padding: '0.8rem', 
                                        borderRadius: '12px', 
                                        border: '1px solid rgba(245, 158, 11, 0.4)', 
                                        backgroundColor: 'var(--ops-surface)', 
                                        color: 'var(--ops-text)',
                                        outline: 'none'
                                    }}
                                >
                                    <option value="" style={{ backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)' }}>Selecciona tipo de reporte...</option>
                                    <optgroup label="CANCELACIÓN TOTAL" style={{ color: '#EF4444', backgroundColor: 'var(--ops-surface)' }}>
                                        {TOTAL_CANCELLATION_REASONS.map(r => <option key={r} value={r} style={{ backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)' }}>{r}</option>)}
                                    </optgroup>
                                    <optgroup label="DEVOLUCIÓN PARCIAL / PRODUCTO" style={{ color: '#059669', backgroundColor: 'var(--ops-surface)' }}>
                                        <option value="devolucion_parcial" style={{ backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)' }}>Reportar daños o faltantes por producto</option>
                                    </optgroup>
                                </select>
                            </div>

                            {/* Granular Partial Return UI */}
                            {novedadReason === 'devolucion_parcial' && (
                                <div>
                                    <div style={{ fontSize: '0.7rem', color: '#059669', fontWeight: '800', marginBottom: '0.8rem', letterSpacing: '0.5px' }}>DETALLE DE PRODUCTOS DEVUELTOS</div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                        {items.map(item => (
                                            <div key={item.id} style={{ 
                                                backgroundColor: 'rgba(9, 13, 22, 0.4)', 
                                                padding: '1rem', 
                                                borderRadius: '12px', 
                                                border: item.returned_qty > 0 ? '1px solid rgba(5, 150, 105, 0.3)' : '1px solid rgba(255, 255, 255, 0.05)' 
                                            }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: item.returned_qty > 0 ? '1rem' : 0 }}>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ fontSize: '0.85rem', fontWeight: '700' }}>{item.product_name}</div>
                                                        <div style={{ fontSize: '0.65rem', color: item.picked_quantity <= 0 ? '#F59E0B' : '#9CA3AF', marginTop: '2px' }}>
                                                            Alistado: {item.picked_quantity} {item.unit}
                                                            {Number(item.quantity) !== Number(item.picked_quantity) ? ` (Pedido: ${Number(item.quantity)} ${item.unit})` : ''}
                                                            {item.picked_quantity <= 0 ? ' · Sin alistamiento' : ''}
                                                        </div>
                                                        {item.physical_instruction && (
                                                            <div style={{ fontSize: '0.65rem', color: '#10B981', fontWeight: '700', marginTop: '1px' }}>
                                                                ↳ {item.physical_instruction}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: item.picked_quantity <= 0 ? '#64748B' : '#EF4444', fontWeight: '800' }}>DV:</span>
                                                        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                            <input 
                                                                type="text"
                                                                inputMode="decimal"
                                                                disabled={item.picked_quantity <= 0}
                                                                value={item.returned_qty}
                                                                onChange={(e) => {
                                                                    const clean = e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.');
                                                                    const num = Math.min(item.picked_quantity, Math.max(0, parseFloat(clean) || 0));
                                                                    handleReturnQtyChange(item.id, num);
                                                                }}
                                                                style={{ 
                                                                    width: '85px', 
                                                                    padding: '0.4rem', 
                                                                    paddingRight: '2.4rem', 
                                                                    borderRadius: '8px', 
                                                                    border: '1px solid rgba(255, 255, 255, 0.08)', 
                                                                    backgroundColor: 'rgba(0,0,0,0.3)', 
                                                                    color: item.picked_quantity <= 0 ? '#64748B' : 'white', 
                                                                    textAlign: 'center',
                                                                    outline: 'none',
                                                                    cursor: item.picked_quantity <= 0 ? 'not-allowed' : 'text',
                                                                    opacity: item.picked_quantity <= 0 ? 0.5 : 1,
                                                                }}
                                                            />
                                                            <button 
                                                                type="button"
                                                                disabled={item.picked_quantity <= 0}
                                                                onClick={() => handleReturnQtyChange(item.id, item.picked_quantity)}
                                                                style={{ 
                                                                    position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)',
                                                                    backgroundColor: 'rgba(239, 68, 68, 0.2)', 
                                                                    color: '#EF4444', 
                                                                    border: '1px solid rgba(239, 68, 68, 0.3)', 
                                                                    borderRadius: '5px',
                                                                    fontSize: '0.55rem', 
                                                                    fontWeight: '800', 
                                                                    padding: '3px 5px', 
                                                                    cursor: item.picked_quantity <= 0 ? 'not-allowed' : 'pointer',
                                                                    opacity: item.picked_quantity <= 0 ? 0.4 : 1,
                                                                }}
                                                            >
                                                                TODO
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>

                                                {item.returned_qty > 0 && (
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', borderTop: '1px dashed rgba(255, 255, 255, 0.05)', paddingTop: '0.8rem' }}>
                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 60px', gap: '0.5rem' }}>
                                                            <select 
                                                                value={item.return_reason || ''}
                                                                onChange={(e) => handleItemReasonChange(item.id, e.target.value)}
                                                                style={{ padding: '0.6rem', borderRadius: '8px', backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)', border: '1px solid var(--ops-border)', fontSize: '0.75rem', outline: 'none' }}
                                                            >
                                                                <option value="" style={{ backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)' }}>Motivo devolución...</option>
                                                                {RETURN_REASONS.map(r => <option key={r} value={r} style={{ backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)' }}>{r}</option>)}
                                                            </select>
                                                            
                                                            <label style={{ 
                                                                display: 'flex', alignItems: 'center', justifyContent: 'center', 
                                                                backgroundColor: item.return_evidence_url ? 'rgba(5, 150, 105, 0.2)' : 'rgba(255,255,255,0.05)',
                                                                border: item.return_evidence_url ? '1px solid rgba(5, 150, 105, 0.3)' : '1px solid rgba(255,255,255,0.08)',
                                                                borderRadius: '8px', cursor: 'pointer', height: '36px',
                                                                color: item.return_evidence_url ? '#059669' : '#9CA3AF'
                                                            }}>
                                                                {item.return_evidence_url ? <Check size={16} /> : <Camera size={16} />}
                                                                <input type="file" accept="image/*" capture="environment" onChange={(e) => handleItemPhotoUpload(item.id, e)} style={{ position: 'absolute', width: '1px', height: '1px', padding: '0', margin: '-1px', overflow: 'hidden', clip: 'rect(0,0,0,0)', border: '0', whiteSpace: 'nowrap' }} />
                                                            </label>
                                                        </div>
                                                        {item.return_evidence_url && (
                                                            <img src={item.return_evidence_url} alt="Item evidence" style={{ width: '100%', height: '80px', objectFit: 'cover', borderRadius: '8px' }} />
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <button 
                onClick={() => void handleFinalize(false)}
                disabled={saving}
                style={{ 
                    width: '100%', 
                    padding: '1.2rem', 
                    borderRadius: '16px', 
                    border: 'none', 
                    backgroundColor: '#059669', 
                    color: 'white', 
                    fontWeight: '800', 
                    fontSize: '1.1rem',
                    boxShadow: '0 4px 20px rgba(5, 150, 105, 0.25)',
                    cursor: saving ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    transition: 'all 0.2s ease'
                }}>
                {saving ? 'GUARDANDO...' : (
                    <>
                        <span>FINALIZAR ENTREGA</span>
                        <Check size={18} />
                    </>
                )}
            </button>

            <style jsx>{`
                .premium-card {
                    background: rgba(30, 41, 59, 0.45);
                    backdrop-filter: blur(12px);
                    border: 1px solid rgba(255, 255, 255, 0.08);
                    border-radius: 16px;
                    box-shadow: 0 8px 32px 0 rgba(0, 0, 0, 0.2);
                }
                .upload-label:hover {
                    background-color: rgba(9, 13, 22, 0.4) !important;
                    border-color: rgba(5, 150, 105, 0.3) !important;
                }
            `}</style>
            {showNoPhotoConfirm && (
                <div
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.65)',
                        zIndex: 120,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                >
                    <div
                        style={{
                            width: '100%',
                            maxWidth: '420px',
                            backgroundColor: 'var(--ops-surface)',
                            border: '1.5px solid var(--ops-border)',
                            borderRadius: '16px',
                            padding: '1.15rem',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.85rem',
                        }}
                    >
                        <div style={{ fontWeight: 900, fontSize: '1rem', color: 'var(--ops-text)' }}>
                            Finalizar sin foto ni firma POD
                        </div>
                        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--ops-text-secondary)' }}>
                            ¿Deseas confirmar esta entrega sin foto de evidencia ni firma digital del cliente?
                        </p>
                        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={() => setShowNoPhotoConfirm(false)}
                                style={{ minHeight: '44px', padding: '0 0.9rem', borderRadius: '10px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-chip-bg)', color: 'var(--ops-text)', fontWeight: 800, cursor: 'pointer' }}
                            >
                                Volver
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleFinalize(true)}
                                style={{ minHeight: '44px', padding: '0 0.9rem', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: '#FFFFFF', fontWeight: 900, cursor: 'pointer' }}
                            >
                                Confirmar Entrega
                            </button>
                        </div>
                    </div>
                </div>
            )}
            <RedBoxDrawerButton stage="transporte" floating />
        </div>
    );
}
