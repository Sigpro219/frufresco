'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/authContext';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import OpsMobileHudBar from '@/components/ops/OpsMobileHudBar';
import OpsMenuSheet, { type OpsMenuAction } from '@/components/ops/OpsMenuSheet';
import OpsAndonStrip from '@/components/ops/OpsAndonStrip';
import { useOpsAndonAlerts } from '@/hooks/useOpsAndonAlerts';
import Image from 'next/image';
import { isAbortError } from '@/lib/errorUtils';
import { CATEGORY_MAP } from '@/lib/constants';
import {
  canAccessRecepcionSupervisor,
  computeTargetMass,
  evaluateScaleAttempt,
  isPartialSubmitBlockedByExcess,
  matchesRecepcionSearch,
  sanitizeDecimalInput,
} from '@/lib/ops/recepcionMassHelper';
import {
  addBogotaDays,
  formatBogotaDate,
  getBogotaDateString,
  parseBogotaDate,
} from '@/lib/dateUtils';
import { 
  Calendar, 
  BookOpen, 
  List, 
  Apple, 
  Package, 
  X, 
  LayoutGrid, 
  RefreshCw, 
  Sparkles, 
  Building2, 
  MapPin, 
  Scale, 
  Clock, 
  CheckCircle, 
  AlertTriangle, 
  XCircle, 
  Search, 
  Check, 
  Camera, 
  PackageX, 
  ThumbsDown, 
  HelpCircle,
  Truck,
  Eye,
  EyeOff,
  Wrench,
  TrendingUp,
  AlertOctagon,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';

// Interfaces
interface Product {
    name: string;
    unit_of_measure: string;
    category: string;
    inventory_group?: string;
    image_url?: string;
    parent_id?: string | null;
    parent_unit_of_measure?: string | null;
    weight_kg?: number | null;
    accounting_id?: number | string | null;
}

interface Purchase {
    id: string;
    product_id: string;
    product: Product;
    quantity: number; // Cantidad original comprada
    picked_up_quantity?: number; // Cantidad recogida en plaza (si aplica)
    picked_quantity?: number; // Alias legado
    status: string;
    cost_center_id?: string;
    rejection_reason?: string;
    voucher_image_url?: string;
    variant_label?: string;
    task_id?: string;
    provider_id?: string;
    pickup_dispatch_id?: string | null;
    pickup_dispatch?: {
        dispatch_code?: string | null;
    } | null;
    provider?: {
        name: string;
    };
}

const RECEPTION_CATEGORIES = [
    { name: "ABARROTES & LÁCTEOS", dbValue: "INVENTARIO DE ABARROTES, FRUTOS SECOS, LACTEOS Y CARNES FRIAS" },
    { name: "FRUTAS", dbValue: "INVENTARIO DE FRUTAS Y OTROS" },
    { name: "FRESAS Y MORAS", dbValue: "INVENTARIO DE FRESAS Y MORAS" },
    { name: "HORTALIZAS", dbValue: "INVENTARIO DE HORTALIZAS" },
    { name: "PAPAS, PLÁTANO, TOMATE", dbValue: "INVENTARIO DE PAPAS, PLATANO, TOMATE Y AGUACATES" },
    { name: "VERDURAS", dbValue: "INVENTARIO DE VERDURAS" }
];

export default function ReceptionPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [incomingItems, setIncomingItems] = useState<Purchase[]>([]);
    const [selectedItem, setSelectedItem] = useState<Purchase | null>(null);

    // Form States
    const [inputQty, setInputQty] = useState<string>('');
    const [attemptCount, setAttemptCount] = useState(0);
    const [attemptHistory, setAttemptHistory] = useState<{ value: number, status: 'valid' | 'invalid' }[]>([]);
    const [validationMessage, setValidationMessage] = useState<string | null>(null);
    const [qualityStatus, setQualityStatus] = useState<'green' | 'yellow' | 'red' | null>(null);
    const [showRejectionOptions, setShowRejectionOptions] = useState(false);
    const [processing, setProcessing] = useState(false);

    // Filter/Tab State
    const [activeTab, setActiveTab] = useState<'transport' | 'received'>('transport');
    const [searchTerm, setSearchTerm] = useState('');
    const [targetDateLabel, setTargetDateLabel] = useState('');

    useEffect(() => {
        document.title = 'onFRU OPS | Recepción';
    }, []);
    const {
        alerts: andonAlerts,
        urgentSeverityByProduct,
        resolveOrSnooze: resolveOrSnoozeAndon,
    } = useOpsAndonAlerts('recepcion', targetDateLabel || undefined);
    const [activeCategory, setActiveCategory] = useState<string>('Todas');
    const [showMenuSheet, setShowMenuSheet] = useState(false);
    const [showFilterGrid, setShowFilterGrid] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [previousItemStatus, setPreviousItemStatus] = useState<string>('picked_up');
    const [alreadyEnteredQty, setAlreadyEnteredQty] = useState<number>(0);
    const [expandedVouchers, setExpandedVouchers] = useState<Record<string, boolean>>({});
    const [rejectionFile, setRejectionFile] = useState<File | null>(null);
    const [rejectionPreview, setRejectionPreview] = useState<string | null>(null);
    const [showCustomRejectInput, setShowCustomRejectInput] = useState(false);
    const [customRejectReason, setCustomRejectReason] = useState('');
    const [toastMsg, setToastMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

    const showRecepcionToast = (text: string, type: 'success' | 'error' = 'success') => {
        setToastMsg({ text, type });
        setTimeout(() => {
            setToastMsg((prev) => (prev?.text === text ? null : prev));
        }, 3500);
    };

    const { profile } = useAuth();
    const isSupervisorAllowed = canAccessRecepcionSupervisor(profile);

    const customPermsNormalized = (profile?.custom_permissions || [])
        .filter((p: string) => p && !p.startsWith('-'))
        .map((p: string) => p.replace(/^\+/, '').toLowerCase());
    const hasCategoryRestrictions = customPermsNormalized.some(p => p.startsWith('ops.recepcion.category:'));

    const isCategoryAllowed = (catName: string) => {
        if (!hasCategoryRestrictions) return true;
        const requiredPerm = `ops.recepcion.category:${catName}`.toLowerCase();
        return customPermsNormalized.includes(requiredPerm) ||
            customPermsNormalized.includes('*') ||
            customPermsNormalized.includes('ops.recepcion') ||
            customPermsNormalized.includes('ops.recepcion.*');
    };

    useEffect(() => {
        const allowed = [];
        const categories = RECEPTION_CATEGORIES.map(c => c.name);
        const allowedCats = categories.filter(c => isCategoryAllowed(c));
        if (allowedCats.length === categories.length) {
            allowed.push('Todas');
        }
        allowed.push(...allowedCats);
        allowed.push('Rechazados');

        if (allowed.length > 0 && !allowed.includes(activeCategory)) {
            setActiveCategory(allowed[0]);
        }
    }, [profile, activeCategory]);

    const getCategoryBadgeStyle = (category: string) => {
        switch (category) {
            case 'FR': // Frutas
                return {
                    backgroundColor: 'rgba(245, 158, 11, 0.15)',
                    color: '#F59E0B'
                };
            case 'TU': // Tubérculos
                return {
                    backgroundColor: 'rgba(168, 85, 247, 0.15)',
                    color: '#A855F7'
                };
            case 'VE': // Verduras
            case 'HO': // Hortalizas
                return {
                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                    color: '#10B981'
                };
            default: // Despensa / Abarrotes
                return {
                    backgroundColor: 'rgba(6, 182, 212, 0.15)',
                    color: '#06B6D4'
                };
        }
    };

    const formatDateFriendly = (dateStr: string) => {
        if (!dateStr) return "";
        const safeDate = parseBogotaDate(dateStr);
        const dayName = formatBogotaDate(safeDate, { weekday: 'long' });
        const dayNum = formatBogotaDate(safeDate, { day: 'numeric' });
        const month = formatBogotaDate(safeDate, { month: 'short' });
        return `${dayName.charAt(0).toUpperCase() + dayName.slice(1)} ${dayNum} ${month}`;
    };

    useEffect(() => {
        fetchIncoming();
        const interval = setInterval(fetchIncoming, 30000);
        return () => clearInterval(interval);
    }, [activeTab]);

    const fetchIncoming = async () => {
        setLoading(true);
        try {
            const now = new Date();
            const todayBogota = getBogotaDateString(now);
            setTargetDateLabel(todayBogota);

            // Jornada de Compra inicia a las 17:00 COT del día anterior si aún no son las 17:00 COT
            const bogotaHour = Number(
                new Intl.DateTimeFormat('en-GB', {
                    timeZone: 'America/Bogota',
                    hour: '2-digit',
                    hour12: false,
                }).format(now)
            );
            const shiftDateStr = bogotaHour < 17 ? addBogotaDays(todayBogota, -1) : todayBogota;
            const shiftStartISO = new Date(`${shiftDateStr}T17:00:00-05:00`).toISOString();
            const historyStartISO = new Date(`${addBogotaDays(todayBogota, -1)}T00:00:00-05:00`).toISOString();

            // Fetch ALL relevant statuses for Reception context (48h window for Historial, preserving pre-digital exclusion)
            const { data, error } = await supabase
                .from('purchases')
                .select(`
                    *,
                    product:products (
                        name,
                        unit_of_measure,
                        category,
                        inventory_group,
                        image_url,
                        parent_id,
                        weight_kg,
                        web_conversion_factor,
                        accounting_id
                    ),
                    provider:providers (
                        name
                    ),
                    pickup_dispatch:pickup_dispatches (
                        dispatch_code
                    )
                `)
                .is('voided_at', null)
                .not('is_pre_digital_entry', 'is', true)
                .or(`status.in.(picked_up,partial_pickup,receiving),and(status.in.(received_ok,received_review,received_rejected,received_partial),created_at.gte.${historyStartISO})`)
                .order('created_at', { ascending: false });

            if (error) throw error;
            const rows = data || [];
            const parentIds = Array.from(new Set(rows.map((r: any) => r.product?.parent_id).filter(Boolean)));
            if (parentIds.length > 0) {
                const { data: parentRows } = await supabase
                    .from('products')
                    .select('id, unit_of_measure')
                    .in('id', parentIds);
                const parentUomMap: Record<string, string | null> = {};
                (parentRows || []).forEach((pr: any) => {
                    parentUomMap[pr.id] = pr.unit_of_measure ?? null;
                });
                rows.forEach((r: any) => {
                    if (r.product?.parent_id) {
                        r.product.parent_unit_of_measure = parentUomMap[r.product.parent_id] ?? null;
                    }
                });
            }
            setIncomingItems(rows);
        } catch (err: any) {
            if (isAbortError(err)) return;
            console.error('Error fetching incoming items details:', {
                message: err?.message,
                code: err?.code,
                details: err?.details,
                hint: err?.hint,
                raw: err
            });
        } finally {
            setLoading(false);
        }
    };

    const handleStartReception = async (item: Purchase) => {
        // Al hacer click, guardamos el estado previo y lo pasamos a "En Recepción"
        try {
            const prevStatus = item.status || 'picked_up';
            setPreviousItemStatus(prevStatus);
            let priorPurchaseUnits = 0;
            const { data: prevEntries, error: prevEntriesErr } = await supabase
                .from('inventory_movements')
                .select('quantity')
                .eq('reference_type', 'purchase_reception')
                .eq('reference_id', item.id)
                .eq('type', 'entry')
                .gt('quantity', 0);
            if (prevEntriesErr) throw prevEntriesErr;
            if (prevEntries && prevEntries.length > 0) {
                const priorTargetMass = prevEntries.reduce((acc: number, row: any) => acc + Number(row.quantity || 0), 0);
                const unitFactor = computeTargetMass(1, item.product, item.variant_label) || 1;
                priorPurchaseUnits = parseFloat((priorTargetMass / unitFactor).toFixed(4));
            }
            setAlreadyEnteredQty(priorPurchaseUnits);
            if (item.status !== 'receiving') {
                const { error: startErr } = await supabase
                    .from('purchases')
                    .update({ status: 'receiving' })
                    .eq('id', item.id);
                if (startErr) throw startErr;
                item.status = 'receiving';
            }
            setSelectedItem(item);
            setInputQty('');
            setAttemptCount(0);
            setAttemptHistory([]);
            setValidationMessage(null);
            setQualityStatus(null);
            setShowRejectionOptions(false);
            setShowCustomRejectInput(false);
            setCustomRejectReason('');
        } catch (err: unknown) {
            if (isAbortError(err)) return;
            console.error(err);
            showRecepcionToast('Error al iniciar recepción', 'error');
        }
    };

    const handleValidateQuantity = () => {
        if (!selectedItem || !inputQty) return;

        const measured = parseFloat(inputQty);
        if (!Number.isFinite(measured) || measured <= 0) return;

        // La "Verdad" es lo que recogió el transportador (si existe) o lo comprado, menos lo ya ingresado en parciales previos
        const totalExpected = selectedItem.picked_up_quantity || selectedItem.picked_quantity || selectedItem.quantity;
        const expected = Math.max(0, parseFloat((totalExpected - alreadyEnteredQty).toFixed(4)));

        const evaluation = evaluateScaleAttempt(measured, expected, attemptCount);

        // Registrar intento
        setAttemptHistory(prev => [...prev, { value: measured, status: evaluation.attemptStatus }]);
        setAttemptCount(evaluation.nextAttemptCount);
        setValidationMessage(evaluation.message);
        if (evaluation.shouldClearInput) {
            setInputQty(''); // Limpiar para obligar a re-pesar
        }
    };

    const handleSubmitResult = async (finalStatus: string, finalReason?: string) => {
        if (!selectedItem) return;
        setProcessing(true);
        try {
            let finalVoucherUrl = selectedItem.voucher_image_url || null;

            // Upload photo for rejection if present
            if (finalStatus === 'received_rejected' && rejectionFile) {
                const fileExt = rejectionFile.name.split('.').pop();
                const fileName = `rejection_${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
                const filePath = `${fileName}`;

                const { error: uploadError } = await supabase.storage
                    .from('vouchers')
                    .upload(filePath, rejectionFile);

                if (uploadError) throw uploadError;

                const { data: { publicUrl } } = supabase.storage
                    .from('vouchers')
                    .getPublicUrl(filePath);
                
                finalVoucherUrl = publicUrl;
            }

            const updateData: Record<string, any> = { 
                status: finalStatus,
                voucher_image_url: finalVoucherUrl
            };
            if (finalReason) updateData.rejection_reason = finalReason;

            // Validar peso real en báscula (prohibido fallback a expected en parciales; descontar parciales previos)
            const totalExpected = selectedItem.picked_up_quantity || selectedItem.picked_quantity || selectedItem.quantity;
            const expected = Math.max(0, parseFloat((totalExpected - alreadyEnteredQty).toFixed(4)));
            const parsedInput = parseFloat(inputQty);
            const lastAttemptVal = attemptHistory.length > 0 ? attemptHistory[attemptHistory.length - 1].value : NaN;
            if (finalStatus === 'received_rejected' && alreadyEnteredQty > 0) {
                showRecepcionToast(
                    `Ya ingresaron ${alreadyEnteredQty.toFixed(2)} a inventario; no puedes rechazar el 100% de esta compra.`,
                    'error'
                );
                setProcessing(false);
                return;
            }
            let receivedQty = Number.isFinite(parsedInput) && parsedInput > 0 ? parsedInput : expected;
            if (finalStatus === 'received_partial') {
                const partialVal =
                    Number.isFinite(parsedInput) && parsedInput > 0
                        ? parsedInput
                        : Number.isFinite(lastAttemptVal) && lastAttemptVal > 0
                            ? lastAttemptVal
                            : NaN;
                if (!Number.isFinite(partialVal) || partialVal <= 0) {
                    showRecepcionToast('Ingresa el peso real medido en báscula antes de confirmar parcial.', 'error');
                    setProcessing(false);
                    return;
                }
                if (isPartialSubmitBlockedByExcess(partialVal, expected)) {
                    showRecepcionToast('Un pesaje igual o superior al esperado no puede registrarse como entrega parcial. Pese nuevamente para validar exacto o excedente.', 'error');
                    setProcessing(false);
                    return;
                }
                receivedQty = partialVal;
            }

            // Validar existencia de bodega activa habilitada para inventario ANTES de mutar purchases o Kardex
            const { data: warehouseData, error: whErr } = await supabase
                .from('warehouses')
                .select('id')
                .eq('is_active', true)
                .eq('is_inventory_enabled', true)
                .order('id', { ascending: true })
                .limit(1)
                .maybeSingle();
            if (whErr || !warehouseData?.id) {
                throw new Error(whErr?.message || 'No se encontró bodega activa para registrar el movimiento.');
            }

            // 1. Update purchase status
            const { error: purchaseError } = await supabase
                .from('purchases')
                .update(updateData)
                .eq('id', selectedItem.id);

            if (purchaseError) throw purchaseError;

            // Escenario 540: Cerrar despacho de recogida solo cuando Recepción finaliza todos sus ítems entregados
            if (selectedItem.pickup_dispatch_id) {
                const { data: dispatchItems, error: dispItemsErr } = await supabase
                    .from('purchases')
                    .select('id, status')
                    .eq('pickup_dispatch_id', selectedItem.pickup_dispatch_id)
                    .neq('status', 'rejected')
                    .is('voided_at', null);
                if (dispItemsErr) throw dispItemsErr;

                const allReceived =
                    Array.isArray(dispatchItems) &&
                    dispatchItems.length > 0 &&
                    dispatchItems.every((di) =>
                        ['received_ok', 'received_review', 'received_rejected'].includes(String(di.status || ''))
                    );

                if (allReceived) {
                    const { error: dispCloseErr } = await supabase
                        .from('pickup_dispatches')
                        .update({
                            status: 'received_closed',
                            received_closed_at: new Date().toISOString(),
                        })
                        .eq('id', selectedItem.pickup_dispatch_id);
                    if (dispCloseErr) throw dispCloseErr;
                }
            }

            // Resolve any active provider novelties for this purchase (e.g. quality warnings from pickup)
            const { error: resNovErr } = await supabase
                .from('provider_novelties')
                .update({
                    resolved: true,
                    resolution_action: finalStatus === 'received_rejected' ? 'rejected' : 'received',
                    resolved_at: new Date().toISOString()
                })
                .eq('purchase_id', selectedItem.id)
                .eq('resolved', false);
            if (resNovErr) throw resNovErr;

            // Reopen buyer task and log provider novelty if rejected in receiving
            if (finalStatus === 'received_rejected' && selectedItem.task_id) {
                const baseQtyToDeduct = selectedItem.quantity;

                const { data: task, error: taskFetchError } = await supabase
                    .from('procurement_tasks')
                    .select('id, total_requested, total_purchased, unit')
                    .eq('id', selectedItem.task_id)
                    .single();

                if (taskFetchError) throw taskFetchError;
                if (task) {
                    let baseQtyToDeductConverted = baseQtyToDeduct;

                    if (selectedItem.product.unit_of_measure && task.unit && selectedItem.product.unit_of_measure !== task.unit) {
                        const { data: convData, error: convErr } = await supabase
                            .from('product_conversions')
                            .select('conversion_factor')
                            .eq('product_id', selectedItem.product_id)
                            .eq('from_unit', selectedItem.product.unit_of_measure)
                            .eq('to_unit', task.unit)
                            .maybeSingle();

                        if (convErr) throw convErr;
                        if (convData && parseFloat(convData.conversion_factor) > 0) {
                            baseQtyToDeductConverted = baseQtyToDeduct * parseFloat(convData.conversion_factor);
                        }
                    }

                    const newPurchased = Math.max(0, Number(((task.total_purchased || 0) - baseQtyToDeductConverted).toFixed(2)));
                    const newTaskStatus =
                        newPurchased <= 0 ? 'pending' : newPurchased >= task.total_requested ? 'completed' : 'partial';

                    const { error: taskUpdateError } = await supabase
                        .from('procurement_tasks')
                        .update({
                            total_purchased: newPurchased,
                            status: newTaskStatus
                        })
                        .eq('id', task.id);

                    if (taskUpdateError) throw taskUpdateError;
                }

                // Log the novelty in provider_novelties table
                const noveltyPayload = {
                    purchase_id: selectedItem.id,
                    task_id: selectedItem.task_id || null,
                    provider_id: selectedItem.provider_id || null,
                    product_id: selectedItem.product_id,
                    variant_label: selectedItem.variant_label || null,
                    novelty_type: 'rejection',
                    quantity: selectedItem.quantity,
                    unit: selectedItem.product.unit_of_measure || null,
                    reason: finalReason || 'Rechazado en recepción',
                    description: `Rechazado en bodega durante el recibo por control de calidad.`,
                    evidence_url: finalVoucherUrl || null,
                };

                const { error: noveltyError } = await supabase
                    .from('provider_novelties')
                    .insert([noveltyPayload]);

                if (noveltyError) throw noveltyError;
            }

            // Calculate excess (Sobrante) usando picked_up_quantity real de Recogida
            let notePrefix = '';
            if (finalStatus !== 'received_rejected' && receivedQty > expected) {
                const diff = parseFloat((receivedQty - expected).toFixed(2));
                notePrefix = `[Sobrante: +${diff} ${selectedItem.product.unit_of_measure}] `;
            }

            // 2. Inventory Integration via handle_inventory_movement (siempre p_status_from: '' en 'entry')
            const hasParent = Boolean(selectedItem.product?.parent_id && selectedItem.product.parent_id !== selectedItem.product_id);
            const targetProductId = hasParent ? selectedItem.product.parent_id! : selectedItem.product_id;
            const toTargetMass = (qty: number) =>
                computeTargetMass(qty, { ...selectedItem.product, id: selectedItem.product_id }, selectedItem.variant_label);
            const originTag = hasParent
                ? ` [Origen hijo ${selectedItem.product?.accounting_id ? `#${selectedItem.product.accounting_id} ` : ''}${selectedItem.product?.name || ''}]`
                : '';

            if (finalStatus !== 'received_rejected') {
                const statusTo =
                    finalStatus === 'received_ok' || finalStatus === 'received_partial'
                        ? 'available'
                        : 'in_process';

                if (receivedQty > expected) {
                    const excessQty = parseFloat((receivedQty - expected).toFixed(2));

                    // 2a. Expected quantity goes to active inventory (available/in_process) - Opción A 1x
                    const { error: movExpectedErr } = await supabase.from('inventory_movements').insert({
                        product_id: targetProductId,
                        warehouse_id: warehouseData.id,
                        quantity: Math.abs(toTargetMass(expected)),
                        type: 'entry',
                        status_from: '',
                        status_to: statusTo,
                        notes: `Ingreso por recepción: ${selectedItem.variant_label ? `(${selectedItem.variant_label}) ` : ''}- OK (Cantidad Esperada)${originTag}`,
                        reference_type: 'purchase_reception',
                        reference_id: selectedItem.id,
                        created_at: new Date().toISOString()
                    });
                    if (movExpectedErr) throw movExpectedErr;

                    // 2b. Excess quantity goes to quarantine (in_process) - Opción A 1x
                    const { error: movExcessErr } = await supabase.from('inventory_movements').insert({
                        product_id: targetProductId,
                        warehouse_id: warehouseData.id,
                        quantity: Math.abs(toTargetMass(excessQty)),
                        type: 'entry',
                        status_from: '',
                        status_to: 'in_process',
                        notes: `[Excedente: +${excessQty} ${selectedItem.product.unit_of_measure}] Pendiente de aprobación por supervisor${originTag}`,
                        reference_type: 'purchase_reception',
                        reference_id: selectedItem.id,
                        created_at: new Date().toISOString()
                    });
                    if (movExcessErr) throw movExcessErr;

                    // 2c. Log weight discrepancy for supervisor approval
                    const { error: discrepancyError } = await supabase.from('weight_discrepancies').insert([{
                        purchase_id: selectedItem.id,
                        product_id: selectedItem.product_id,
                        expected_quantity: expected,
                        received_quantity: receivedQty,
                        status: 'pending_approval'
                    }]);
                    if (discrepancyError) throw discrepancyError;
                } else {
                    // Normal or partial reception without excess - Opción A 1x
                    const { error: movNormalErr } = await supabase.from('inventory_movements').insert({
                        product_id: targetProductId,
                        warehouse_id: warehouseData.id,
                        quantity: Math.abs(toTargetMass(receivedQty)),
                        type: 'entry',
                        status_from: '',
                        status_to: statusTo,
                        notes: `${notePrefix}Ingreso por recepción: ${selectedItem.variant_label ? `(${selectedItem.variant_label}) ` : ''}- ${finalReason || 'OK'}${originTag}`,
                        reference_type: 'purchase_reception',
                        reference_id: selectedItem.id,
                        created_at: new Date().toISOString()
                    });
                    if (movNormalErr) throw movNormalErr;
                }
            } else {
                // Record absolute rejection in inventory movements with quantity 0 - Opción A 1x
                const { error: movRejErr } = await supabase.from('inventory_movements').insert({
                    product_id: targetProductId,
                    warehouse_id: warehouseData.id,
                    quantity: 0,
                    type: 'entry',
                    status_from: '',
                    status_to: 'rejected',
                    notes: `Rechazo en recepción: ${selectedItem.variant_label ? `(${selectedItem.variant_label}) ` : ''}- ${finalReason || 'Motivo no especificado'}${originTag}`,
                    reference_type: 'purchase_reception',
                    reference_id: selectedItem.id,
                    created_at: new Date().toISOString()
                });
                if (movRejErr) throw movRejErr;
            }

            if (finalStatus === 'received_review') {
                showRecepcionToast('Recepción registrada. Lote retenido en revisión / cuarentena (Caja Roja).', 'success');
            } else if (finalStatus !== 'received_rejected' && receivedQty > expected) {
                showRecepcionToast('Recepción registrada. Excedente enviado al supervisor.', 'success');
            } else {
                showRecepcionToast('Recepción registrada e inventario actualizado', 'success');
            }
            setSelectedItem(null);
            setRejectionFile(null);
            setRejectionPreview(null);
            setShowCustomRejectInput(false);
            setCustomRejectReason('');
            setInputQty('');
            fetchIncoming();
        } catch (err: unknown) {
            console.error('Error in handleSubmitResult:', err);
            const message = err instanceof Error
                ? err.message
                : (typeof err === 'object' && err !== null && 'message' in err && typeof (err as { message?: unknown }).message === 'string')
                    ? (err as { message: string }).message
                    : 'Error desconocido';
            showRecepcionToast('Error al guardar recepción: ' + message, 'error');
        } finally {
            setProcessing(false);
        }
    };

    const handleCloseModal = async () => {
        if (!selectedItem) return;

        // Restaurar el estado previo exacto (ej. partial_pickup o received_partial) al cancelar sin guardar
        if (selectedItem.status === 'receiving') {
            const restoreStatus = previousItemStatus && previousItemStatus !== 'receiving' ? previousItemStatus : 'picked_up';
            const { error: restoreErr } = await supabase
                .from('purchases')
                .update({ status: restoreStatus })
                .eq('id', selectedItem.id);
            if (restoreErr) {
                showRecepcionToast('No se pudo restaurar el estado previo: ' + restoreErr.message, 'error');
            } else {
                setIncomingItems(prev => prev.map(i => i.id === selectedItem.id ? { ...i, status: restoreStatus } : i));
            }
        }

        setShowRejectionOptions(false);
        setRejectionFile(null);
        setRejectionPreview(null);
        setSelectedItem(null);
        setInputQty('');
    };

    // Helper to identify inventory group (prioritizing product field, falling back dynamically on category)
    const getInventoryGroup = (item: Purchase) => {
        if (item.product.inventory_group) return item.product.inventory_group;
        const cat = item.product.category;
        if (['LA', 'DE', 'CO'].includes(cat)) return "INVENTARIO DE ABARROTES, FRUTOS SECOS, LACTEOS Y CARNES FRIAS";
        if (cat === 'FR') return "INVENTARIO DE FRUTAS Y OTROS";
        if (cat === 'HO') return "INVENTARIO DE HORTALIZAS";
        if (cat === 'TU') return "INVENTARIO DE PAPAS, PLATANO, TOMATE Y AGUACATES";
        if (cat === 'VE') return "INVENTARIO DE VERDURAS";
        return "INVENTARIO DE ABARROTES, FRUTOS SECOS, LACTEOS Y CARNES FRIAS"; // Default fallback
    };

    const permittedIncomingItems = incomingItems.filter(item => {
        const catGroup = getInventoryGroup(item);
        const matchingCat = RECEPTION_CATEGORIES.find(c => c.dbValue === catGroup);
        if (!matchingCat) {
            return !hasCategoryRestrictions;
        }
        return isCategoryAllowed(matchingCat.name);
    });

    // Category mappings for stats and filters
    const categoryStats = RECEPTION_CATEGORIES.map(cat => {
        const catItems = permittedIncomingItems.filter(i => getInventoryGroup(i) === cat.dbValue);
        const completed = catItems.filter(i => ['received_ok', 'received_review', 'received_partial'].includes(i.status)).length;
        const percentage = catItems.length > 0 ? Math.round((completed / catItems.length) * 100) : 0;
        return {
            name: cat.name,
            dbValue: cat.dbValue,
            percentage,
            count: catItems.length
        };
    });

    const visibleItems = permittedIncomingItems.filter(item => {
        if (!matchesRecepcionSearch(item, searchTerm)) return false;

        // Special Filter: Rejecteds (Global)
        if (activeCategory === 'Rechazados') return item.status === 'received_rejected';

        // Category Filter
        if (activeCategory !== 'Todas') {
            const groupObj = categoryStats.find(s => s.name === activeCategory);
            if (groupObj && getInventoryGroup(item) !== groupObj.dbValue) {
                return false;
            }
        }

        // Tab Filter
        if (activeTab === 'transport') return ['picked_up', 'partial_pickup', 'receiving', 'received_partial'].includes(item.status);
        // 'received' tab
        return ['received_ok', 'received_review', 'received_rejected'].some(s => item.status.includes(s));
    }).sort((a, b) => {
        const sevA = urgentSeverityByProduct.get(a.product_id);
        const sevB = urgentSeverityByProduct.get(b.product_id);
        const scoreA = sevA === 'red' ? 0 : sevA === 'amber' ? 1 : 2;
        const scoreB = sevB === 'red' ? 0 : sevB === 'amber' ? 1 : 2;
        if (scoreA !== scoreB) return scoreA - scoreB;
        if (a.status === 'received_partial' && b.status !== 'received_partial') return -1;
        if (a.status !== 'received_partial' && b.status === 'received_partial') return 1;
        return 0;
    });

    const nowHud = new Date();
    const todayBogotaHud = getBogotaDateString(nowHud);
    const bogotaHourHud = Number(
        new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Bogota',
            hour: '2-digit',
            hour12: false,
        }).format(nowHud)
    );
    const shiftStartHudIso = new Date(`${(bogotaHourHud < 17 ? addBogotaDays(todayBogotaHud, -1) : todayBogotaHud)}T17:00:00-05:00`).toISOString();
    const currentShiftItems = permittedIncomingItems.filter(p => {
        if (['picked_up', 'partial_pickup', 'receiving', 'received_partial'].includes(p.status)) return true;
        const refTs = (p as any).pickup_loaded_at || (p as any).created_at;
        return Boolean(refTs && refTs >= shiftStartHudIso);
    });

    // PENDIENTES: Lo que viene en camino (completo) o se está recibiendo ahora
    const pendingCount = currentShiftItems.filter(p => ['picked_up', 'receiving'].includes(p.status)).length;
    
    // PARCIALES: Lo que llegó incompleto del mercado O lo que recibió incompleto la bodega
    const partialCount = currentShiftItems.filter(p => ['partial_pickup', 'received_partial'].includes(p.status)).length;

    // ÉXITO: Recibido conforme
    const successCount = currentShiftItems.filter(p => ['received_ok', 'received_review'].includes(p.status)).length;
    
    // RECHAZO: No recibido en bodega
    const rejectedCount = currentShiftItems.filter(p => p.status === 'received_rejected').length;

    const completedCount = successCount + partialCount; // Definimos progreso como lo que ya entró (aunque sea parcial)
    const totalCount = currentShiftItems.length;
    
    // El progreso real hacia la meta de bodega (sin contar rechazados como "avance exitoso")
    const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
    
    const menuActions: OpsMenuAction[] = [
        ...(isSupervisorAllowed
            ? [{
                id: 'supervisor',
                label: 'Panel de Supervisor',
                sublabel: 'Cuarentenas, Excedentes y Donaciones',
                icon: <ShieldCheck size={18} />,
                accent: 'amber' as const,
                onClick: () => router.push('/ops/recepcion/supervisor'),
            }]
            : []),
        {
            id: 'categories',
            label: 'Filtrar por Categoría',
            sublabel: `Actual: ${activeCategory}`,
            icon: <LayoutGrid size={18} />,
            accent: 'green',
            onClick: () => setShowFilterGrid(v => !v),
        },
        {
            id: 'refresh',
            label: 'Actualizar Entradas',
            sublabel: formatDateFriendly(targetDateLabel) || 'Jornada actual',
            icon: <RefreshCw size={18} />,
            onClick: () => fetchIncoming(),
        },
        {
            id: 'guide',
            label: 'Guía Rápida (Conteo Ciego)',
            sublabel: 'Cómo pesar y calificar calidad',
            icon: <BookOpen size={18} />,
            onClick: () => setShowGuide(true),
        },
    ];

    return (
        <div style={{ fontFamily: 'Inter, sans-serif', backgroundColor: 'var(--ops-bg)', minHeight: '100vh', paddingBottom: '5.5rem' }}>
            <style>{`
                .ops-recepcion-sticky-shell {
                    position: sticky;
                    top: 0;
                    z-index: 50;
                    background-color: var(--ops-hud-bg, #070B12);
                    border-bottom: 1.5px solid var(--ops-border, #243247);
                }
                @media (min-width: 768px) {
                    .ops-recepcion-sticky-shell {
                        top: 63px;
                    }
                }
            `}</style>

            <div className="ops-recepcion-sticky-shell no-print">
                <OpsMobileHudBar
                    sticky={false}
                    primaryLabel="Recepción"
                    primaryValue={`${pendingCount + partialCount} pend.`}
                    primaryAccent={partialCount > 0 ? 'amber' : 'green'}
                    secondaryTelemetry={`${completedCount}/${totalCount} · ${formatDateFriendly(targetDateLabel) || 'Hoy'}`}
                    completed={completedCount}
                    total={totalCount}
                    onOpenMenu={() => setShowMenuSheet(true)}
                    desktopExtra={
                        isSupervisorAllowed ? (
                            <button
                                type="button"
                                onClick={() => router.push('/ops/recepcion/supervisor')}
                                style={{
                                    minHeight: '38px',
                                    padding: '0 0.75rem',
                                    borderRadius: '10px',
                                    border: '1px solid rgba(245, 158, 11, 0.45)',
                                    backgroundColor: 'rgba(245, 158, 11, 0.14)',
                                    color: 'var(--ops-pill-partial-text, #FDE68A)',
                                    fontSize: '0.76rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                }}
                            >
                                <ShieldCheck size={15} /> Supervisor
                            </button>
                        ) : undefined
                    }
                />

                {/* Sub-barra compacta de 1 línea: Tránsito / Historial + Categoría activa */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    padding: '0.45rem 0.85rem',
                    maxWidth: '960px',
                    margin: '0 auto',
                }}>
                    <div style={{
                        flex: 1,
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '4px',
                        padding: '3px',
                        borderRadius: '11px',
                        backgroundColor: 'var(--ops-chip-bg, #111927)',
                        border: '1px solid var(--ops-border, #243247)',
                    }}>
                        <button
                            type="button"
                            onClick={() => setActiveTab('transport')}
                            style={{
                                minHeight: '40px',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: activeTab === 'transport' ? '#10B981' : 'transparent',
                                color: activeTab === 'transport' ? '#031810' : 'var(--ops-text-secondary, #CBD5E1)',
                                fontWeight: 900,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.35rem',
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            <Truck size={15} /> Tránsito ({pendingCount + partialCount})
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab('received')}
                            style={{
                                minHeight: '40px',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: activeTab === 'received' ? '#10B981' : 'transparent',
                                color: activeTab === 'received' ? '#031810' : 'var(--ops-text-secondary, #CBD5E1)',
                                fontWeight: 900,
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.35rem',
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            <CheckCircle size={15} /> Historial ({successCount + rejectedCount})
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowFilterGrid(v => !v)}
                        title={showFilterGrid ? 'Ocultar categorías' : 'Filtrar categoría'}
                        style={{
                            minHeight: '44px',
                            minWidth: '44px',
                            padding: '0 0.7rem',
                            borderRadius: '11px',
                            border: `1px solid ${showFilterGrid || activeCategory !== 'Todas' ? 'var(--ops-primary)' : 'var(--ops-border)'}`,
                            backgroundColor: showFilterGrid || activeCategory !== 'Todas' ? 'rgba(16,185,129,0.14)' : 'var(--ops-chip-bg, #111927)',
                            color: 'var(--ops-text)',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '5px',
                            cursor: 'pointer',
                            flexShrink: 0,
                        }}
                    >
                        {showFilterGrid ? <X size={16} /> : <LayoutGrid size={16} />}
                        <span className="hidden sm:inline">{activeCategory === 'Todas' ? 'Categorías' : activeCategory}</span>
                    </button>
                </div>

                {/* Buscador instantáneo por #ID, producto, proveedor o despacho REC-XXXX */}
                <div style={{
                    padding: '0 0.85rem 0.55rem',
                    maxWidth: '960px',
                    margin: '0 auto',
                }}>
                    <div style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                    }}>
                        <Search
                            size={16}
                            style={{
                                position: 'absolute',
                                left: '0.85rem',
                                color: 'var(--ops-text-muted)',
                                pointerEvents: 'none',
                            }}
                        />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Buscar #ID, producto, proveedor o REC-XXXX..."
                            aria-label="Buscar recepción por ID, producto, proveedor o despacho"
                            style={{
                                width: '100%',
                                minHeight: '44px',
                                padding: '0.5rem 2.5rem 0.5rem 2.35rem',
                                borderRadius: '11px',
                                border: '1px solid var(--ops-border, #243247)',
                                backgroundColor: 'var(--ops-chip-bg, #111927)',
                                color: 'var(--ops-text)',
                                fontSize: '0.85rem',
                                fontWeight: 600,
                                outline: 'none',
                            }}
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                aria-label="Limpiar búsqueda"
                                style={{
                                    position: 'absolute',
                                    right: '0.45rem',
                                    minWidth: '34px',
                                    minHeight: '34px',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: 'transparent',
                                    color: 'var(--ops-text-muted)',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                }}
                            >
                                <X size={16} />
                            </button>
                        )}
                    </div>
                </div>

                {showFilterGrid && (
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                            gap: '0.4rem',
                            padding: '0 0.85rem 0.65rem',
                            maxWidth: '960px',
                            margin: '0 auto',
                        }}
                    >
                        {["Todas", ...categoryStats.map(s => s.name), "Rechazados"].filter(cat => {
                            if (cat === "Todas") {
                                const categories = RECEPTION_CATEGORIES.map(c => c.name);
                                return categories.every(c => isCategoryAllowed(c));
                            }
                            if (cat === "Rechazados") return true;
                            return isCategoryAllowed(cat);
                        }).map((cat) => {
                            const stat = categoryStats.find(s => s.name === cat);
                            const isActive = activeCategory === cat;
                            const pct = cat === "Todas" ? progress : (stat?.percentage ?? null);
                            return (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => {
                                        setActiveCategory(cat);
                                        setShowFilterGrid(false);
                                    }}
                                    style={{
                                        minHeight: '44px',
                                        padding: '0.45rem 0.7rem',
                                        borderRadius: '10px',
                                        border: isActive
                                            ? `1.5px solid ${cat === 'Rechazados' ? '#EF4444' : 'var(--ops-primary)'}`
                                            : '1px solid var(--ops-border)',
                                        backgroundColor: isActive
                                            ? (cat === 'Rechazados' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)')
                                            : 'var(--ops-surface)',
                                        color: cat === 'Rechazados' ? 'var(--ops-badge-danger-text, #EF4444)' : 'var(--ops-text)',
                                        fontSize: '0.72rem',
                                        fontWeight: 800,
                                        textAlign: 'left',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '0.35rem',
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {cat === 'Todas' ? 'Ver Todo' : cat}
                                    </span>
                                    <span style={{ fontSize: '0.68rem', opacity: 0.85 }}>
                                        {cat === 'Rechazados' ? rejectedCount : `${pct ?? 0}%`}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <OpsMenuSheet
                isOpen={showMenuSheet}
                title="Menú de Recepción"
                onClose={() => setShowMenuSheet(false)}
                actions={menuActions}
            />

            <OpsAndonStrip
                alerts={andonAlerts}
                onResolveOrSnooze={resolveOrSnoozeAndon}
                compact
            />

            {/* Category Filter — Colapsable (Mismo lenguaje de compras) */}
            <div style={{ marginBottom: "0.6rem" }}>
                <style dangerouslySetInnerHTML={{ __html: `
                    @keyframes fadeSlideDown {
                        from { opacity: 0; transform: translateY(-6px); }
                        to   { opacity: 1; transform: translateY(0); }
                    }
                `}} />

                {/* Barra activa: siempre visible */}
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    {/* Pill de categoría activa */}
                    <div
                        style={{
                            flex: 1,
                            padding: "0.5rem 1rem",
                            borderRadius: "12px",
                            backgroundColor: activeCategory === 'Rechazados' ? "rgba(239, 68, 68, 0.12)" : "rgba(16, 185, 129, 0.12)",
                            border: activeCategory === 'Rechazados' ? "1px solid #EF4444" : "1px solid var(--ops-primary)",
                            color: activeCategory === 'Rechazados' ? "#EF4444" : "var(--ops-text)",
                            fontSize: "0.75rem",
                            fontWeight: "800",
                            textTransform: "uppercase",
                            letterSpacing: "0.05em",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                        }}
                    >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                            {activeCategory === "Todas" ? (
                                <><List size={14} /> Ver Todo</>
                            ) : activeCategory === "Rechazados" ? (
                                <><XCircle size={14} /> Rechazados</>
                            ) : (
                                (() => {
                                    const s = categoryStats.find(s => s.name === activeCategory);
                                    return `${activeCategory}${s ? ` · ${s.percentage}%` : ""}`;
                                })()
                            )}
                        </span>
                        {activeCategory !== "Todas" && (
                            <span style={{ opacity: 0.7, fontSize: "0.65rem" }}>activo</span>
                        )}
                    </div>

                    {/* Botón toggle del grid */}
                    <button
                        onClick={() => setShowFilterGrid(v => !v)}
                        title={showFilterGrid ? "Ocultar filtros" : "Cambiar categoría"}
                        style={{
                            width: "40px",
                            height: "40px",
                            borderRadius: "12px",
                            border: `1px solid ${showFilterGrid ? "var(--ops-primary)" : "var(--ops-border)"}`,
                            backgroundColor: showFilterGrid ? "rgba(16,185,129,0.15)" : "var(--ops-surface)",
                            color: showFilterGrid ? "var(--ops-primary)" : "var(--ops-text-muted)",
                            fontSize: "1rem",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                            flexShrink: 0,
                            transition: "all 0.2s ease",
                        }}
                    >
                        {showFilterGrid ? <X size={16} /> : <LayoutGrid size={16} />}
                    </button>
                </div>

                {/* Grid de Filtros */}
                {showFilterGrid && (
                    <div
                        style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            gap: "0.4rem",
                            marginTop: "0.5rem",
                            animation: "fadeSlideDown 0.18s ease-out",
                        }}
                    >
                        {["Todas", ...categoryStats.map(s => s.name), "Rechazados"].filter(cat => {
                            if (cat === "Todas") {
                                const categories = RECEPTION_CATEGORIES.map(c => c.name);
                                return categories.every(c => isCategoryAllowed(c));
                            }
                            if (cat === "Rechazados") return true;
                            return isCategoryAllowed(cat);
                        }).map((cat) => {
                            const stat = categoryStats.find(s => s.name === cat);
                            const isActive = activeCategory === cat;
                            const pct = cat === "Todas" ? progress : (stat?.percentage ?? null);

                            // Custom styling for Rechazados button in grid
                            if (cat === "Rechazados") {
                                return (
                                    <button
                                        key={cat}
                                        onClick={() => {
                                            setActiveCategory(cat);
                                            setShowFilterGrid(false);
                                        }}
                                        style={{
                                            padding: "0.55rem 0.75rem",
                                            borderRadius: "10px",
                                            border: isActive ? "1px solid #EF4444" : "1px solid #7F1D1D",
                                            backgroundColor: isActive ? "rgba(239, 68, 68, 0.12)" : "var(--ops-surface)",
                                            color: isActive ? "#EF4444" : "#F87171",
                                            fontSize: "0.7rem",
                                            fontWeight: "700",
                                            textAlign: "left",
                                            cursor: "pointer",
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: "2px",
                                            transition: "all 0.15s ease",
                                        }}
                                    >
                                        <span style={{ textTransform: "uppercase", letterSpacing: "0.03em", lineHeight: 1.2, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                                            <XCircle size={14} /> RECHAZADOS
                                        </span>
                                        <span style={{ fontSize: "0.65rem", fontWeight: "900", color: "#EF4444" }}>
                                            {rejectedCount} rechazados
                                        </span>
                                    </button>
                                );
                            }

                            return (
                                <button
                                    key={cat}
                                    onClick={() => {
                                        setActiveCategory(cat);
                                        setShowFilterGrid(false);
                                    }}
                                    style={{
                                        padding: "0.55rem 0.75rem",
                                        borderRadius: "10px",
                                        border: isActive 
                                            ? "1px solid var(--ops-primary)" 
                                            : pct === 100 
                                                ? "1px solid rgba(16, 185, 129, 0.6)" 
                                                : "1px solid var(--ops-border)",
                                        backgroundColor: isActive
                                            ? "rgba(16, 185, 129, 0.12)"
                                            : pct === 100 
                                                ? "rgba(16, 185, 129, 0.15)"
                                                : "var(--ops-surface)",
                                        color: isActive ? "var(--ops-text)" : pct === 100 ? "#059669" : "var(--ops-text-muted)",
                                        fontSize: "0.7rem",
                                        fontWeight: "700",
                                        textAlign: "left",
                                        cursor: "pointer",
                                        display: "flex",
                                        flexDirection: "column",
                                        gap: "2px",
                                        transition: "all 0.15s ease",
                                        boxShadow: pct === 100 && !isActive ? "0 0 12px rgba(16, 185, 129, 0.25)" : "none",
                                        transform: pct === 100 && !isActive ? "scale(1.02)" : "scale(1)",
                                    }}
                                >
                                    <span style={{ textTransform: "uppercase", letterSpacing: "0.03em", lineHeight: 1.2, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                                        {cat === "Todas" ? <List size={12} /> : null}
                                        {cat === "Todas" ? "VER TODO" : (
                                            <>
                                                {cat} {pct === 100 && <Sparkles size={12} style={{ color: "var(--ops-primary)", display: "inline-flex" }} />}
                                            </>
                                        )}
                                    </span>
                                    {pct !== null && (
                                        <span
                                            style={{
                                                fontSize: "0.65rem",
                                                fontWeight: "900",
                                                opacity: isActive ? 0.85 : 0.9,
                                                color: isActive
                                                    ? (pct === 100 ? "#10B981" : pct > 0 ? "#F59E0B" : "inherit")
                                                    : pct === 100 ? "#10B981" : pct > 0 ? "#F59E0B" : "inherit",
                                                textShadow: pct === 100 && !isActive ? "0 0 8px rgba(16, 185, 129, 0.4)" : "none",
                                            }}
                                        >
                                            {pct === 100 ? "100% LISTO" : `${pct}% listo`}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Segmented Control Selector (Mismo estilo glassmorphic que recogida) */}
            <div style={{ 
                background: 'color-mix(in srgb, var(--ops-surface) 65%, transparent)',
                backdropFilter: 'blur(12px)',
                WebkitBackdropFilter: 'blur(12px)',
                padding: '4px',
                borderRadius: '12px',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                marginBottom: '0.65rem',
                border: '1px solid color-mix(in srgb, var(--ops-border) 60%, transparent)',
                marginLeft: '0.5rem',
                marginRight: '0.5rem',
                boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.04)',
            }}>
                <button
                    onClick={() => setActiveTab('transport')}
                    style={{
                        padding: '0.45rem 0.2rem',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: activeTab === 'transport' ? 'var(--ops-primary)' : 'transparent',
                        color: activeTab === 'transport' ? '#FFFFFF' : 'var(--ops-text-muted)',
                        fontWeight: '900',
                        fontSize: '0.8rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.3rem',
                        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                >
                    <Truck size={14} /> Tránsito
                </button>
                <button
                    onClick={() => setActiveTab('received')}
                    style={{
                        padding: '0.45rem 0.2rem',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: activeTab === 'received' ? 'var(--ops-primary)' : 'transparent',
                        color: activeTab === 'received' ? '#FFFFFF' : 'var(--ops-text-muted)',
                        fontWeight: '900',
                        fontSize: '0.8rem',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.3rem',
                        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                >
                    <CheckCircle size={14} /> Historial
                </button>
            </div>

            {/* MAIN GRID */}
            <div style={{ padding: '0.9rem 0.85rem', maxWidth: '960px', margin: '0 auto' }}>
                {loading ? (
                    <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--ops-text-muted)' }}>Cargando entradas...</div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {visibleItems.length === 0 && (
                            <div style={{ textAlign: 'center', padding: '3rem 1.5rem', backgroundColor: 'var(--ops-surface)', border: '1px solid var(--ops-border)', borderRadius: '16px', color: 'var(--ops-text-muted)' }}>
                                <p style={{ fontSize: '1rem', fontWeight: 700, margin: 0 }}>No hay mercancía en esta sección.</p>
                            </div>
                        )}

                        {visibleItems.map(item => {
                            const isDone = ['received_ok', 'received_review'].includes(item.status);
                            const isPartial = item.status === 'received_partial';
                            const isRejected = item.status === 'received_rejected';
                            const isReceiving = item.status === 'receiving';

                            let statusText = 'PENDIENTE';
                            let statusColor = 'var(--ops-text-secondary)';
                            let leftBorderColor = 'var(--ops-card-pending-border, var(--ops-border))';
                            let cardBg = 'var(--ops-card-pending-bg, var(--ops-surface))';

                            if (isDone) {
                                statusText = 'RECIBIDO';
                                statusColor = 'var(--ops-card-done-border, #10B981)';
                                leftBorderColor = 'var(--ops-card-done-border, #10B981)';
                                cardBg = 'var(--ops-card-done-bg, var(--ops-surface))';
                            } else if (isPartial) {
                                statusText = 'PARCIAL';
                                statusColor = '#F59E0B';
                                leftBorderColor = 'var(--ops-card-partial-border, #F59E0B)';
                                cardBg = 'var(--ops-card-partial-bg, var(--ops-surface))';
                            } else if (isRejected) {
                                statusText = 'RECHAZADO';
                                statusColor = '#EF4444';
                                leftBorderColor = 'var(--ops-card-danger-border, #EF4444)';
                                cardBg = 'var(--ops-card-danger-bg, var(--ops-surface))';
                            } else if (isReceiving) {
                                statusText = 'EN PROCESO';
                                statusColor = '#3B82F6';
                                leftBorderColor = '#3B82F6';
                            }

                            return (
                                <div
                                    key={item.id}
                                    onClick={() => activeTab === 'transport' ? handleStartReception(item) : null}
                                    style={{
                                        backgroundColor: cardBg,
                                        borderRadius: '14px',
                                        padding: '0.9rem 1rem',
                                        border: '1px solid var(--ops-border)',
                                        borderLeft: `6px solid ${leftBorderColor}`,
                                        cursor: activeTab === 'transport' ? 'pointer' : 'default',
                                        transition: 'all 0.2s ease',
                                        display: 'grid',
                                        gridTemplateColumns: '64px 1fr',
                                        gap: '0.8rem',
                                        alignItems: 'center',
                                        opacity: (isDone || isRejected) ? 0.55 : 1,
                                    }}
                                >
                                    {/* Product image */}
                                    <div style={{
                                        width: '70px',
                                        height: '70px',
                                        borderRadius: '10px',
                                        overflow: 'hidden',
                                        backgroundColor: 'var(--ops-bg)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        border: '1px solid var(--ops-border)'
                                    }}>
                                        {item.product?.image_url ? (
                                            <img src={item.product.image_url} alt={item.product.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                        ) : (
                                            <Package size={24} style={{ opacity: 0.6, color: 'var(--ops-text-muted)' }} />
                                        )}
                                    </div>

                                    {/* Info */}
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', gap: '0.5rem' }}>
                                            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                                <span style={{
                                                    backgroundColor: getCategoryBadgeStyle(item.product.category).backgroundColor,
                                                    color: getCategoryBadgeStyle(item.product.category).color,
                                                    padding: '0.15rem 0.5rem',
                                                    borderRadius: '999px',
                                                    fontSize: '0.65rem',
                                                    fontWeight: '700'
                                                }}>
                                                    {CATEGORY_MAP[item.product.category] || item.product.category}
                                                </span>
                                                {urgentSeverityByProduct.has(item.product_id) && (
                                                    <span
                                                        style={{
                                                            padding: '0.15rem 0.45rem',
                                                            borderRadius: '999px',
                                                            backgroundColor:
                                                                urgentSeverityByProduct.get(item.product_id) === 'red'
                                                                    ? 'var(--ops-card-danger-bg)'
                                                                    : 'var(--ops-card-partial-bg)',
                                                            color:
                                                                urgentSeverityByProduct.get(item.product_id) === 'red'
                                                                    ? 'var(--ops-badge-danger-text)'
                                                                    : 'var(--ops-badge-warn-text)',
                                                            border:
                                                                urgentSeverityByProduct.get(item.product_id) === 'red'
                                                                    ? '1px solid var(--ops-badge-danger-text)'
                                                                    : '1px solid var(--ops-badge-warn-text)',
                                                            fontSize: '0.65rem',
                                                            fontWeight: '900',
                                                        }}
                                                    >
                                                        CAMIÓN EN RIESGO
                                                    </span>
                                                )}
                                                {item.pickup_dispatch?.dispatch_code && (
                                                    <span style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '3px',
                                                        padding: '0.15rem 0.5rem',
                                                        borderRadius: '999px',
                                                        backgroundColor: 'rgba(59, 130, 246, 0.14)',
                                                        color: '#60A5FA',
                                                        border: '1px solid rgba(59, 130, 246, 0.35)',
                                                        fontSize: '0.65rem',
                                                        fontWeight: 900,
                                                        fontFamily: 'monospace',
                                                    }}>
                                                        <Truck size={11} /> {item.pickup_dispatch.dispatch_code}
                                                    </span>
                                                )}
                                                {item.voucher_image_url && activeTab === 'received' && (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setExpandedVouchers(prev => ({
                                                                ...prev,
                                                                [item.id]: !prev[item.id]
                                                            }));
                                                        }}
                                                        style={{
                                                            backgroundColor: expandedVouchers[item.id] ? 'var(--ops-primary)' : 'rgba(59, 130, 246, 0.1)',
                                                            color: expandedVouchers[item.id] ? '#FFFFFF' : '#3B82F6',
                                                            border: 'none',
                                                            borderRadius: '999px',
                                                            padding: '0.15rem 0.5rem',
                                                            fontSize: '0.65rem',
                                                            fontWeight: '700',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '2px',
                                                            transition: 'all 0.2s'
                                                        }}
                                                    >
                                                        <Camera size={12} /> {expandedVouchers[item.id] ? 'Ocultar Soporte' : 'Ver Soporte'}
                                                    </button>
                                                )}
                                            </div>
                                            <span style={{ fontSize: '0.65rem', fontWeight: '900', color: statusColor }}>{statusText}</span>
                                        </div>

                                        <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 800, color: isDone ? 'var(--ops-text-muted)' : 'var(--ops-text)', lineHeight: '1.3', textDecoration: isDone ? 'line-through' : 'none', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                                            {item.product?.accounting_id && (
                                                <span style={{ fontSize: '0.78rem', fontWeight: 900, fontFamily: 'monospace', color: 'var(--ops-text-secondary)', textDecoration: 'none' }}>
                                                    #{item.product.accounting_id}
                                                </span>
                                            )}
                                            <span>{item.product.name}</span>
                                            {item.variant_label && (
                                                <span style={{ color: 'var(--ops-primary)', fontWeight: 'bold', fontSize: '0.8rem' }}>
                                                    ({item.variant_label})
                                                </span>
                                            )}
                                        </h3>

                                        <div style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)', display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: '0.2rem' }}>
                                            <span>Unidad:</span>
                                            <strong style={{ color: 'var(--ops-text)' }}>{item.product.unit_of_measure}</strong>
                                        </div>

                                        {item.provider && (
                                            <div style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)', display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: '0.2rem' }}>
                                                <Building2 size={14} /> <span>Prov:</span>
                                                <strong style={{ color: 'var(--ops-text)' }}>{item.provider.name}</strong>
                                            </div>
                                        )}

                                        {item.voucher_image_url && activeTab === 'received' && expandedVouchers[item.id] && (
                                            <div style={{ 
                                                width: '100%', maxHeight: '200px', borderRadius: '12px', overflow: 'hidden', 
                                                marginTop: '0.5rem', border: '1px solid var(--ops-border)', cursor: 'pointer'
                                            }} onClick={(e) => { e.stopPropagation(); window.open(item.voucher_image_url, '_blank'); }}>
                                                <img 
                                                    src={item.voucher_image_url} 
                                                    alt="Voucher" 
                                                    style={{ width: '100%', maxHeight: '200px', objectFit: 'contain', backgroundColor: '#000' }} 
                                                />
                                            </div>
                                        )}

                                        {item.status === 'received_rejected' && (
                                            <div style={{ marginTop: '0.5rem', padding: '0.4rem', backgroundColor: 'rgba(239, 68, 68, 0.1)', borderRadius: '8px', color: '#EF4444', fontSize: '0.75rem', fontWeight: 'bold' }}>
                                                Motivo: {item.rejection_reason || 'Sin especificar'}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>


            {/* MODAL DE RECEPCIÓN */}
            {
                selectedItem && (
                    <div style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(12px)',
                        display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 1000
                    }}>
                        <style dangerouslySetInnerHTML={{ __html: `
                            @keyframes slideUpModal {
                                from { transform: translateY(100%); }
                                to { transform: translateY(0); }
                            }
                            .mobile-bottom-sheet {
                                animation: slideUpModal 0.25s cubic-bezier(0.16, 1, 0.3, 1);
                            }
                        `}} />
                        <div 
                            className="mobile-bottom-sheet"
                            style={{
                                position: 'relative',
                                backgroundColor: 'var(--ops-surface)',
                                color: 'var(--ops-text)',
                                borderTop: '1px solid var(--ops-border)',
                                borderLeft: '1px solid var(--ops-border)',
                                borderRight: '1px solid var(--ops-border)',
                                width: '100%',
                                maxWidth: '600px',
                                borderTopLeftRadius: '28px',
                                borderTopRightRadius: '28px',
                                padding: '2rem',
                                paddingBottom: 'calc(2rem + env(safe-area-inset-bottom, 0px))',
                                boxShadow: '0 -10px 30px rgba(0, 0, 0, 0.3)',
                                maxHeight: '90vh',
                                overflowY: 'auto'
                            }}
                        >
                            <h2 style={{ fontSize: '1.5rem', fontWeight: '900', color: 'var(--ops-text)', marginBottom: '0.2rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                Validar Entrada <Scale size={18} style={{ color: 'var(--ops-primary)' }} />
                            </h2>
                            <button
                                onClick={() => { setQualityStatus(null); setShowRejectionOptions(true); }}
                                style={{
                                    display: 'block', background: 'none', border: 'none', color: '#DC2626',
                                    fontSize: '0.8rem', fontWeight: '800', cursor: 'pointer', textDecoration: 'underline',
                                    marginBottom: '1rem', padding: 0
                                }}
                            >
                                ¿Rechazar Entrada?
                            </button>
                            <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
                                <div style={{ backgroundColor: 'var(--ops-bg)', border: '1px solid var(--ops-border)', padding: '0.5rem 1rem', borderRadius: '8px' }}>
                                    <span style={{ fontSize: '0.85rem', color: 'var(--ops-text-muted)', display: 'block' }}>Producto</span>
                                    <strong style={{ color: 'var(--ops-text)' }}>
                                        {selectedItem.product?.accounting_id ? `#${selectedItem.product.accounting_id} ` : ''}
                                        {selectedItem.product.name}
                                        {selectedItem.variant_label && ` (${selectedItem.variant_label})`}
                                    </strong>
                                </div>
                                <div style={{ backgroundColor: 'var(--ops-bg)', border: '1px solid var(--ops-border)', padding: '0.5rem 1rem', borderRadius: '8px' }}>
                                    <span style={{ fontSize: '0.85rem', color: 'var(--ops-text-muted)', display: 'block' }}>Unidad</span>
                                    <strong style={{ color: 'var(--ops-text)' }}>{selectedItem.product.unit_of_measure}</strong>
                                </div>

                                {/* Intentos Dinámicos */}
                                {attemptHistory.map((attempt, idx) => (
                                    <div key={idx} style={{
                                        backgroundColor: attempt.status === 'valid' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                        padding: '0.5rem 1rem', borderRadius: '8px',
                                        border: attempt.status === 'valid' ? '1px solid #10B981' : '1px solid #EF4444'
                                    }}>
                                        <span style={{ fontSize: '0.85rem', color: attempt.status === 'valid' ? '#10B981' : '#EF4444', display: 'block' }}>
                                            {idx === 0 ? '1er' : '2do'} intento
                                        </span>
                                        <strong style={{ color: attempt.status === 'valid' ? '#10B981' : '#EF4444', fontSize: '1.2rem' }}>
                                            {attempt.value}
                                        </strong>
                                    </div>
                                ))}
                            </div>

                            {showRejectionOptions ? (
                                <div style={{ animation: 'fadeIn 0.3s' }}>
                                    <h3 style={{ textAlign: 'center', color: '#EF4444', marginBottom: '1rem', fontSize: '1.2rem', fontWeight: '800' }}>¿Por qué se rechaza?</h3>
                                    
                                    {/* PHOTO EVIDENCE INPUT */}
                                    <div style={{ marginBottom: '1.5rem' }}>
                                        <input
                                            type="file"
                                            id="rejectionPhotoInput"
                                            onChange={(e) => {
                                                const file = e.target.files?.[0];
                                                if (file) {
                                                    setRejectionFile(file);
                                                    setRejectionPreview(URL.createObjectURL(file));
                                                }
                                            }}
                                             style={{
                                                 position: 'absolute',
                                                 width: '1px',
                                                 height: '1px',
                                                 padding: '0',
                                                 margin: '-1px',
                                                 overflow: 'hidden',
                                                 clip: 'rect(0, 0, 0, 0)',
                                                 whiteSpace: 'nowrap',
                                                 border: '0'
                                             }}
                                        />
                                        {rejectionPreview ? (
                                            <div style={{ position: 'relative', width: '100%', height: '180px', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--ops-border)', backgroundColor: '#000' }}>
                                                <img src={rejectionPreview} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                                                <div style={{ position: 'absolute', bottom: '0.5rem', right: '0.5rem', display: 'flex', gap: '0.5rem' }}>
                                                    <label htmlFor="rejectionPhotoInput" style={{ padding: '0.4rem 0.8rem', background: 'rgba(0,0,0,0.7)', color: 'white', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><RefreshCw size={12} /> Cambiar Foto</label>
                                                </div>
                                            </div>
                                        ) : (
                                            <label
                                                htmlFor="rejectionPhotoInput"
                                                style={{
                                                    width: '100%',
                                                    minHeight: '110px',
                                                    borderRadius: '12px',
                                                    backgroundColor: 'rgba(239, 68, 68, 0.05)',
                                                    border: '2px dashed #EF4444',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    color: '#EF4444',
                                                    cursor: 'pointer',
                                                    padding: '1.2rem'
                                                }}
                                            >
                                                <Camera size={32} />
                                                <span style={{ fontSize: '0.85rem', fontWeight: '900', marginTop: '0.3rem' }}>FOTO OBLIGATORIA — TAP PARA AGREGAR</span>
                                                <span style={{ fontSize: '0.7rem', marginTop: '0.2rem', opacity: 0.8 }}>Se requiere evidencia para registrar el rechazo</span>
                                            </label>
                                        )}
                                    </div>

                                    {!rejectionFile && (
                                        <div style={{ textAlign: 'center', padding: '0.5rem', marginBottom: '1rem', backgroundColor: 'rgba(239, 68, 68, 0.08)', borderRadius: '10px', border: '1px solid rgba(239, 68, 68, 0.2)' }}>
                                            <span style={{ fontSize: '0.8rem', color: '#EF4444', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px', justifyContent: 'center', width: '100%' }}><Camera size={14} /> Agrega la foto antes de seleccionar el motivo</span>
                                        </div>
                                    )}

                                    <div style={{ display: 'grid', gap: '0.8rem' }}>
                                        <button
                                            disabled={!rejectionFile || processing}
                                            onClick={() => handleSubmitResult('received_rejected', 'Mala Calidad / Feo')}
                                            style={{ 
                                                padding: '1rem', borderRadius: '12px', 
                                                backgroundColor: rejectionFile ? '#FEE2E2' : 'var(--ops-border)', 
                                                color: rejectionFile ? '#DC2626' : 'var(--ops-text-muted)', 
                                                border: 'none', fontWeight: 'bold', fontSize: '1rem', 
                                                cursor: rejectionFile ? 'pointer' : 'not-allowed',
                                                opacity: rejectionFile ? 1 : 0.5,
                                                display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center'
                                            }}
                                        >
                                            <ThumbsDown size={14} /> Mala Calidad / Feo
                                        </button>
                                        <button
                                            disabled={!rejectionFile || processing}
                                            onClick={() => handleSubmitResult('received_rejected', 'Producto Equivocado')}
                                            style={{ 
                                                padding: '1rem', borderRadius: '12px', 
                                                backgroundColor: rejectionFile ? '#FEE2E2' : 'var(--ops-border)', 
                                                color: rejectionFile ? '#DC2626' : 'var(--ops-text-muted)', 
                                                border: 'none', fontWeight: 'bold', fontSize: '1rem', 
                                                cursor: rejectionFile ? 'pointer' : 'not-allowed',
                                                opacity: rejectionFile ? 1 : 0.5,
                                                display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center'
                                            }}
                                        >
                                            <XCircle size={14} /> Producto Equivocado
                                        </button>
                                        <button
                                            disabled={!rejectionFile || processing}
                                            onClick={() => handleSubmitResult('received_rejected', 'Averiado / Roto')}
                                            style={{ 
                                                padding: '1rem', borderRadius: '12px', 
                                                backgroundColor: rejectionFile ? '#FEE2E2' : 'var(--ops-border)', 
                                                color: rejectionFile ? '#DC2626' : 'var(--ops-text-muted)', 
                                                border: 'none', fontWeight: 'bold', fontSize: '1rem', 
                                                cursor: rejectionFile ? 'pointer' : 'not-allowed',
                                                opacity: rejectionFile ? 1 : 0.5,
                                                display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center'
                                            }}
                                        >
                                            <Wrench size={14} /> Averiado / Roto
                                        </button>
                                        <button
                                            disabled={!rejectionFile || processing}
                                            onClick={() => {
                                                if (!rejectionFile) return;
                                                setShowCustomRejectInput((prev) => !prev);
                                            }}
                                            style={{ 
                                                padding: '1rem', borderRadius: '12px', 
                                                backgroundColor: rejectionFile ? 'var(--ops-bg)' : 'var(--ops-border)', 
                                                color: rejectionFile ? 'var(--ops-text)' : 'var(--ops-text-muted)', 
                                                border: rejectionFile ? '1px solid var(--ops-border)' : 'none', 
                                                fontWeight: 'bold', fontSize: '1rem', 
                                                cursor: rejectionFile ? 'pointer' : 'not-allowed',
                                                opacity: rejectionFile ? 1 : 0.5,
                                                display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center'
                                            }}
                                        >
                                            <HelpCircle size={14} /> Otro Motivo...
                                        </button>
                                        {showCustomRejectInput && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.25rem' }}>
                                                <input
                                                    type="text"
                                                    value={customRejectReason}
                                                    onChange={(e) => setCustomRejectReason(e.target.value)}
                                                    placeholder="Describe el motivo del rechazo..."
                                                    style={{
                                                        width: '100%',
                                                        padding: '0.75rem',
                                                        borderRadius: '10px',
                                                        border: '1px solid var(--ops-border)',
                                                        backgroundColor: 'var(--ops-surface)',
                                                        color: 'var(--ops-text)',
                                                        fontSize: '0.92rem',
                                                    }}
                                                />
                                                <button
                                                    type="button"
                                                    disabled={!rejectionFile || !customRejectReason.trim() || processing}
                                                    onClick={() => {
                                                        if (!rejectionFile || !customRejectReason.trim()) return;
                                                        handleSubmitResult('received_rejected', customRejectReason.trim());
                                                    }}
                                                    style={{
                                                        padding: '0.8rem',
                                                        borderRadius: '10px',
                                                        border: 'none',
                                                        backgroundColor: '#EF4444',
                                                        color: '#FFFFFF',
                                                        fontWeight: 800,
                                                        cursor: !rejectionFile || !customRejectReason.trim() || processing ? 'not-allowed' : 'pointer',
                                                        opacity: !rejectionFile || !customRejectReason.trim() || processing ? 0.5 : 1,
                                                    }}
                                                >
                                                    Confirmar Rechazo
                                                </button>
                                            </div>
                                        )}
                                        <button
                                            onClick={handleCloseModal}
                                            style={{ marginTop: '0.5rem', background: 'none', border: 'none', textDecoration: 'underline', color: 'var(--ops-text-muted)', cursor: 'pointer', fontSize: '0.9rem' }}
                                        >
                                            Cancelar y Volver
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                !validationMessage || validationMessage.includes('Diferencia') ? (
                                    // FASE 1: INGRESO CIEGO
                                    <div style={{ marginBottom: '2rem' }}>
                                        {alreadyEnteredQty > 0 && (
                                            <div
                                                style={{
                                                    marginBottom: '0.75rem',
                                                    padding: '0.6rem 0.75rem',
                                                    borderRadius: '10px',
                                                    border: '1px solid var(--ops-card-partial-border)',
                                                    backgroundColor: 'var(--ops-card-partial-bg)',
                                                    color: 'var(--ops-pill-partial-text)',
                                                    fontSize: '0.82rem',
                                                    fontWeight: 800,
                                                }}
                                            >
                                                Ya ingresaron {alreadyEnteredQty.toFixed(2)} {selectedItem.product.unit_of_measure} previamente. Pesa únicamente el adicional.
                                            </div>
                                        )}
                                        <label style={{ display: 'block', fontWeight: 'bold', marginBottom: '0.5rem', color: 'var(--ops-text-muted)' }}>
                                            {alreadyEnteredQty > 0 ? 'Ingrese Cantidad Adicional Recibida' : 'Ingrese Cantidad Recibida'}
                                        </label>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                value={inputQty || ''}
                                                onChange={e => setInputQty(sanitizeDecimalInput(e.target.value))}
                                                placeholder="0.00"
                                                autoFocus
                                                style={{
                                                    width: '100%', padding: '1rem', fontSize: '1.6rem', fontWeight: 900,
                                                    fontVariantNumeric: 'tabular-nums',
                                                    borderRadius: '12px', border: '2px solid var(--ops-border)', outline: 'none',
                                                    color: 'var(--ops-text)', backgroundColor: 'var(--ops-bg)',
                                                    textAlign: 'center'
                                                }}
                                            />
                                            <button
                                                onClick={handleValidateQuantity}
                                                disabled={!inputQty}
                                                style={{
                                                    width: '100%', padding: '1rem', borderRadius: '12px', backgroundColor: 'var(--ops-primary)', color: 'white',
                                                    border: 'none', fontWeight: 'bold', fontSize: '1.1rem', cursor: 'pointer'
                                                }}
                                            >
                                                Validar
                                            </button>
                                        </div>

                                        {validationMessage && (
                                            <div style={{ animation: 'fadeIn 0.3s' }}>
                                                <div style={{ marginTop: '1rem', padding: '0.8rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: '#EF4444', borderRadius: '8px', fontWeight: 'bold' }}>
                                                    {validationMessage}
                                                </div>

                                                {/* Opción de Parcial Anticipado (oculta si el último intento fue excedente o >= esperado) */}
                                                {(() => {
                                                    const totalExp = selectedItem.picked_up_quantity || selectedItem.picked_quantity || selectedItem.quantity;
                                                    const remExp = Math.max(0, parseFloat((totalExp - alreadyEnteredQty).toFixed(4)));
                                                    const lastAttempt = attemptHistory.length > 0 ? attemptHistory[attemptHistory.length - 1].value : NaN;
                                                    if (Number.isFinite(lastAttempt) && isPartialSubmitBlockedByExcess(lastAttempt, remExp)) {
                                                        return null;
                                                    }
                                                    return (
                                                        <div style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem', padding: '1rem', backgroundColor: 'rgba(245, 158, 11, 0.12)', borderRadius: '12px', border: '1px dashed #FCD34D' }}>
                                                            <span style={{ fontSize: '0.85rem', color: '#F59E0B', fontWeight: 'bold' }}>¿Es una entrega parcial conocida?</span>
                                                            <button
                                                                onClick={() => handleSubmitResult('received_partial', 'Parcial confirmado por operador (Diferencia)')}
                                                                style={{
                                                                    padding: '0.8rem 1.2rem', borderRadius: '8px',
                                                                    backgroundColor: '#F59E0B', color: 'white', border: 'none',
                                                                    fontWeight: 'bold', cursor: 'pointer', fontSize: '0.95rem',
                                                                    boxShadow: '0 2px 4px rgba(245, 158, 11, 0.2)',
                                                                    display: 'inline-flex', alignItems: 'center', gap: '4px'
                                                                }}
                                                            >
                                                                <AlertTriangle size={14} /> Confirmar como PARCIAL
                                                            </button>
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        )}

                                        {/* Si falló 2 veces... */}
                                        {attemptCount > 1 && (
                                            <div style={{ marginTop: '1.5rem', borderTop: '1px solid var(--ops-border)', paddingTop: '1.5rem' }}>
                                                <p style={{ fontWeight: 'bold', marginBottom: '1rem' }}>¿Cómo desea proceder?</p>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                                    <button
                                                        onClick={() => handleSubmitResult('received_partial', 'Déficit confirmado en recepción')}
                                                        style={{ padding: '1rem', backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#F59E0B', border: '1px solid rgba(245, 158, 11, 0.3)', borderRadius: '10px', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                                                        <AlertTriangle size={14} /> Recibir como PARCIAL
                                                    </button>
                                                    <button
                                                        onClick={() => setShowRejectionOptions(true)}
                                                        style={{ padding: '1rem', backgroundColor: 'rgba(239, 68, 68, 0.15)', color: '#EF4444', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '10px', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                                                        <XCircle size={14} /> RECHAZAR TODO
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    // FASE 2: CALIDAD
                                    <div style={{ animation: 'fadeIn 0.3s' }}>
                                        <div style={{
                                            backgroundColor: validationMessage?.includes('Excedente') ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                            color: validationMessage?.includes('Excedente') ? '#F59E0B' : '#10B981',
                                            padding: '1rem',
                                            borderRadius: '12px',
                                            fontWeight: 'bold',
                                            marginBottom: '2rem',
                                            textAlign: 'center',
                                        }}>
                                            {validationMessage || 'Cantidad Correcta'}
                                        </div>

                                        <h3 style={{ textAlign: 'center', marginBottom: '1rem', color: 'var(--ops-text)' }}>Validar Calidad</h3>
                                        <div style={{ display: 'flex', gap: '1.25rem', justifyContent: 'center', marginBottom: '1.5rem' }}>
                                            <button
                                                type="button"
                                                aria-label="Conforme"
                                                onClick={() => { setQualityStatus('green'); setShowRejectionOptions(false); }}
                                                style={{
                                                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem',
                                                    background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--ops-text)'
                                                }}
                                            >
                                                <span style={{
                                                    width: '68px', height: '68px', borderRadius: '50%',
                                                    backgroundColor: qualityStatus === 'green' ? '#10B981' : 'var(--ops-border)',
                                                    border: qualityStatus === 'green' ? '4px solid #D1FAE5' : 'none',
                                                    color: qualityStatus === 'green' ? 'white' : 'var(--ops-text)',
                                                    display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s',
                                                    transform: qualityStatus === 'green' ? 'scale(1.08)' : 'scale(1)'
                                                }}><Check size={20} /></span>
                                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: qualityStatus === 'green' ? '#10B981' : 'var(--ops-text-muted, var(--ops-text))' }}>Conforme</span>
                                            </button>
                                            <button
                                                type="button"
                                                aria-label="Para Revisión"
                                                onClick={() => { setQualityStatus('yellow'); setShowRejectionOptions(false); }}
                                                style={{
                                                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem',
                                                    background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--ops-text)'
                                                }}
                                            >
                                                <span style={{
                                                    width: '68px', height: '68px', borderRadius: '50%',
                                                    backgroundColor: qualityStatus === 'yellow' ? '#F59E0B' : 'var(--ops-border)',
                                                    border: qualityStatus === 'yellow' ? '4px solid #FEF3C7' : 'none',
                                                    color: qualityStatus === 'yellow' ? 'white' : 'var(--ops-text)',
                                                    display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s',
                                                    transform: qualityStatus === 'yellow' ? 'scale(1.08)' : 'scale(1)'
                                                }}><AlertTriangle size={20} /></span>
                                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: qualityStatus === 'yellow' ? '#F59E0B' : 'var(--ops-text-muted, var(--ops-text))' }}>Obs.</span>
                                            </button>
                                            <button
                                                type="button"
                                                aria-label="No Conforme"
                                                onClick={() => { setQualityStatus('red'); setShowRejectionOptions(true); }}
                                                style={{
                                                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem',
                                                    background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--ops-text)'
                                                }}
                                            >
                                                <span style={{
                                                    width: '68px', height: '68px', borderRadius: '50%',
                                                    backgroundColor: qualityStatus === 'red' ? '#EF4444' : 'var(--ops-border)',
                                                    border: qualityStatus === 'red' ? '4px solid #FEE2E2' : 'none',
                                                    color: qualityStatus === 'red' ? 'white' : 'var(--ops-text)',
                                                    display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s',
                                                    transform: qualityStatus === 'red' ? 'scale(1.08)' : 'scale(1)'
                                                }}><X size={20} /></span>
                                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: qualityStatus === 'red' ? '#EF4444' : 'var(--ops-text-muted, var(--ops-text))' }}>Rechazar</span>
                                            </button>
                                        </div>

                                        <div style={{ textAlign: 'center', marginTop: '-1rem', marginBottom: '1.5rem', fontWeight: '600', color: qualityStatus === 'green' ? '#10B981' : qualityStatus === 'yellow' ? '#F59E0B' : '#EF4444' }}>
                                            {qualityStatus === 'green' ? 'Conforme' : qualityStatus === 'yellow' ? 'Para Revisión' : qualityStatus === 'red' ? 'No Conforme' : ''}
                                        </div>

                                        {/* Actions */}
                                        <button
                                            disabled={!qualityStatus || processing}
                                            onClick={() => {
                                                const finalStatus = qualityStatus === 'yellow' ? 'received_review' : 'received_ok';
                                                handleSubmitResult(finalStatus);
                                            }}
                                            style={{
                                                width: '100%', minHeight: '48px', padding: '1rem', borderRadius: '14px',
                                                backgroundColor: 'var(--ops-primary)', color: 'white', border: 'none',
                                                fontWeight: '900', fontSize: '1.05rem', cursor: 'pointer',
                                                opacity: (!qualityStatus || processing) ? 0.5 : 1
                                            }}
                                        >
                                            {processing ? 'Guardando...' : 'FINALIZAR RECEPCIÓN'}
                                        </button>
                                    </div>
                                )
                            )}

                            <button
                                onClick={handleCloseModal}
                                style={{
                                    position: 'absolute', top: '1.2rem', right: '1.2rem',
                                    backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text-muted)',
                                    borderRadius: '50%', width: '40px', height: '40px',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    border: '1px solid var(--ops-border)', cursor: 'pointer',
                                    transition: 'background-color 0.2s'
                                }}
                            >
                                <X size={20} />
                            </button>
                        </div>
                    </div>
                )
            }

            {/* Guía Rápida Compacta (Tokens OPS Día/Noche) */}
            {showGuide && (
                <div
                    onClick={() => setShowGuide(false)}
                    style={{
                        position: 'fixed', inset: 0, zIndex: 1150,
                        backgroundColor: 'rgba(2, 6, 23, 0.82)', backdropFilter: 'blur(4px)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
                    }}
                >
                    <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            width: '100%', maxWidth: '440px', borderRadius: '18px',
                            backgroundColor: 'var(--ops-surface)', border: '1.5px solid var(--ops-border)',
                            padding: '1.25rem', color: 'var(--ops-text)',
                            display: 'flex', flexDirection: 'column', gap: '0.85rem',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900 }}>Guía Rápida · Conteo Ciego</h3>
                            <button
                                type="button"
                                onClick={() => setShowGuide(false)}
                                style={{
                                    width: '44px', height: '44px', borderRadius: '10px',
                                    border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-chip-bg)',
                                    color: 'var(--ops-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                                }}
                            >
                                <X size={18} />
                            </button>
                        </div>
                        <div style={{ fontSize: '0.86rem', color: 'var(--ops-text-secondary)', lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            <div><strong style={{ color: 'var(--ops-text)' }}>1. Pesa a ciegas:</strong> digita el peso real en báscula. Si hay déficit, el sistema pide un 2do pesaje de confirmación.</div>
                            <div><strong style={{ color: 'var(--ops-text)' }}>2. Califica calidad:</strong> Verde ingresa directo a disponible; Amarillo pasa a Cuarentena para Supervisor; Rojo exige foto de rechazo.</div>
                            <div><strong style={{ color: 'var(--ops-text)' }}>3. Excedentes:</strong> lo esperado entra normal y el sobrante queda pendiente de aprobación por Supervisor.</div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowGuide(false)}
                            style={{
                                width: '100%', minHeight: '48px', borderRadius: '12px', border: 'none',
                                backgroundColor: '#10B981', color: '#031810', fontWeight: 900, fontSize: '0.95rem', cursor: 'pointer',
                            }}
                        >
                            Entendido
                        </button>
                    </div>
                </div>
            )}
            <style dangerouslySetInnerHTML={{ __html: `
                ::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }
                html, body { -ms-overflow-style: none !important; scrollbar-width: none !important; }

                @media (max-width: 480px) {
                    .header-title-container {
                        font-size: 1.15rem !important;
                        gap: 0.35rem !important;
                    }
                    .header-date-badge {
                        font-size: 0.68rem !important;
                        padding: 2px 6px !important;
                    }
                    .header-tutor-btn {
                        font-size: 0.68rem !important;
                        padding: 0.4rem 0.6rem !important;
                    }
                }
            `}} />
            {toastMsg && (
                <div
                    role="status"
                    style={{
                        position: 'fixed',
                        bottom: '5.5rem',
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 1200,
                        padding: '0.75rem 1.25rem',
                        borderRadius: '999px',
                        backgroundColor: toastMsg.type === 'error' ? '#EF4444' : '#10B981',
                        color: toastMsg.type === 'error' ? '#FFFFFF' : '#031810',
                        fontWeight: 800,
                        fontSize: '0.9rem',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
                    }}
                >
                    {toastMsg.text}
                </div>
            )}
            <RedBoxDrawerButton stage="recepcion" quarantineDefault floating />
        </div>
    );
}
