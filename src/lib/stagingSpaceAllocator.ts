/**
 * Motor de Asignación de Bahías de Piso (1 a 120 nominal, crecimiento elástico 121+)
 * y Cubicaje de Canastillas para FruFresco (Manual y Digital)
 *
 * Reglas de Negocio FruFresco (Enmienda 2026-11-23):
 * - 120 Espacios nominales en el suelo de la nave central (crecimiento elástico 121+ sin truncar).
 * - avg_kg_per_crate = 12.5 kg (estimación de volumen).
 * - space_capacity = 36 canastillas apilables por bahía.
 * - Ordenamiento estricto descendente por peso total combinado (Padre + Hijo Remisión $0):
 *   el pedido más pesado ocupa el Espacio 1, seguido en orden descendente.
 */

import { computeLineWeightKg } from '@/lib/orders/unitConversionEngine';

export const DEFAULT_NOMINAL_SPACES = 120;

export function resolveOrderWeightKg(order: any): number {
    const headerWeight = Number(order?.total_weight_kg);
    if (Number.isFinite(headerWeight) && headerWeight > 0) return headerWeight;
    const items = Array.isArray(order?.order_items) ? order.order_items : [];
    const itemsWeight = items.reduce((sum: number, it: any) => {
        return sum + computeLineWeightKg({
            quantity: it?.quantity,
            billingUnit: it?.unit,
            productUnitOfMeasure: it?.products?.unit_of_measure,
            productWeightKg: it?.products?.weight_kg,
        });
    }, 0);
    return Number.isFinite(itemsWeight) && itemsWeight > 0 ? Math.round(itemsWeight * 100) / 100 : 0;
}

function compareOrderTieBreak(
    aId: string,
    aSeq: number | string | undefined,
    bId: string,
    bSeq: number | string | undefined
): number {
    const hasA = aSeq !== undefined && aSeq !== null && String(aSeq).trim() !== '';
    const hasB = bSeq !== undefined && bSeq !== null && String(bSeq).trim() !== '';
    if (hasA && hasB) {
        const seqCmp = String(aSeq).localeCompare(String(bSeq), undefined, { numeric: true });
        if (seqCmp !== 0) return seqCmp;
    } else if (hasA !== hasB) {
        return hasA ? -1 : 1;
    }
    return String(aId).localeCompare(String(bId));
}

export interface OrderStagingInput {
    id: string;
    sequence_id?: number | string;
    client_id?: string;
    customer_name?: string;
    company_name?: string;
    shipping_address?: string;
    neighborhood?: string;
    zone_id?: string;
    zone_name?: string;
    lat?: number | null;
    lng?: number | null;
    total_weight_kg: number;
    existing_spaces?: number[];
    delivery_slot?: string;
    manual_delivery_time?: string;
    is_manual_delivery?: boolean;
    clientType?: 'hogar' | 'institucional';
    delivery_restrictions?: string | null;
    logistics_data?: any;
    profile_logistics_data?: any;
}

export interface StagingAllocationResult {
    order_id: string;
    sequence_id?: number | string;
    customer_name: string;
    shipping_address: string;
    zone_name: string;
    delivery_window_label?: string;
    total_weight_kg: number;
    estimated_crates: number;
    spaces_needed: number;
    assigned_spaces: number[];
    space_label: string; // "21" o "4-5" o "1-3"
    clientType?: 'hogar' | 'institucional';
}

export interface StagingAllocatorConfig {
    avg_kg_per_crate?: number;   // Default: 12.5
    space_capacity?: number;     // Default: 36
    max_spaces?: number;         // Default: 150
}

/**
 * Normaliza y deduce la zona geográfica principal a partir de dirección o zona
 */
export function deduceGeographicZone(order: OrderStagingInput): string {
    if (order.zone_name) return order.zone_name.trim();
    if (order.zone_id) return order.zone_id.trim();

    const addr = (order.shipping_address || '').toUpperCase();
    const neigh = (order.neighborhood || '').toUpperCase();
    const full = `${addr} ${neigh}`;

    if (full.includes('GIRARDOT') || full.includes('RICAURTE') || full.includes('MELGAR') || full.includes('ANAPOIMA') || full.includes('LA MESA')) {
        return '1. Corredor Foráneo (Suroccidente)';
    }
    if (full.includes('FONTIBON') || full.includes('FONTIBÓN') || full.includes('MODELIA') || full.includes('SALITRE') || full.includes('AEROPUERTO') || full.includes('ENGATIVA') || full.includes('ENGATIVÁ') || full.includes('CALLE 26')) {
        return '2. Corredor Occidente (Fontibón / Salitre)';
    }
    if (full.includes('TEUSAQUILLO') || full.includes('PALERMO') || full.includes('GALERIAS') || full.includes('GALERÍAS') || full.includes('CENTRO') || full.includes('CANDELARIA') || full.includes('MACARENA') || full.includes('CRA 7')) {
        return '3. Corredor Centro (Teusaquillo / Centro)';
    }
    if (full.includes('CHAPINERO') || full.includes('ZONA G') || full.includes('CALLE 72') || full.includes('CALLE 85') || full.includes('CALLE 93') || full.includes('PARQUE 93') || full.includes('ROSALES')) {
        return '4. Corredor Chapinero / Zona T';
    }
    if (full.includes('SUBA') || full.includes('USAQUEN') || full.includes('USAQUÉN') || full.includes('SANTA BARBARA') || full.includes('CEDRITOS') || full.includes('COLINA') || full.includes('CHIA') || full.includes('CHÍA') || full.includes('AUTONORTE')) {
        return '5. Corredor Norte (Suba / Usaquén / Sabana)';
    }
    if (full.includes('KENNEDY') || full.includes('BOSA') || full.includes('AMERICAS') || full.includes('AMÉRICAS') || full.includes('TUNAL') || full.includes('SUR')) {
        return '6. Corredor Sur (Kennedy / Bosa)';
    }

    return '7. Zona Metropolitana General';
}

/**
 * Calcula canastillas y cantidad de bahías necesarias para un pedido
 */
export function calculateCratesAndSpaces(
    weightKg: number, 
    avgKgPerCrate: number = 12.5, 
    spaceCapacity: number = 36
): { crates: number; spaces: number } {
    const safeWeight = Math.max(0, weightKg);
    const crates = Math.max(1, Math.ceil(safeWeight / avgKgPerCrate));
    const spaces = Math.max(1, Math.ceil(crates / spaceCapacity));
    return { crates, spaces };
}

/**
 * Genera el label formateado de espacio: "21" o "4-5" o "1-3"
 */
/**
 * Retorna el rótulo de bahía WMS unificado (ej. "10A" para Factura/Principal y "10B" para Remisión $0 hija).
 */
export function getOrderSpaceDisplayLabel(order: any, allOrders?: any[]): string {
    if (order?.logistics_data?.assigned_space_label) {
        return String(order.logistics_data.assigned_space_label);
    }
    const baseLabel = formatSpaceLabel(order?.warehouse_spaces);
    if (baseLabel === 'S/A') return 'S/A';
    const log = order?.logistics_data;
    if (log?.is_off_agreement_split && log?.parent_order_id) {
        return `${baseLabel}B`;
    }
    const hasSplitChild = Array.isArray(allOrders) && allOrders.some(
        (c: any) => c?.id !== order?.id && c?.logistics_data?.is_off_agreement_split && c?.logistics_data?.parent_order_id === order?.id
    );
    if (hasSplitChild || log?.has_off_agreement_split) {
        return `${baseLabel}A`;
    }
    return baseLabel;
}

export function formatSpaceLabel(spaces: number[]): string {
    if (!spaces || spaces.length === 0) return 'S/A';
    if (spaces.length === 1) return `${spaces[0]}`;
    const sorted = [...spaces].sort((a, b) => a - b);
    const isContiguous = sorted.every((val, idx) => idx === 0 || val === sorted[idx - 1] + 1);
    if (isContiguous) {
        return `${sorted[0]}-${sorted[sorted.length - 1]}`;
    }
    return sorted.join(', ');
}

/**
 * Parsea y normaliza la hora de entrega a minutos del día (0..1439)
 * para contrastar la asignación de bahías con la ventana horaria (LIFO de cargue)
 */
function normalizeTimeTo24h(timeStr: string, ampm?: string): string {
    const parts = timeStr.trim().split(':');
    let h = parseInt(parts[0], 10);
    let m = parts.length > 1 ? parseInt(parts[1], 10) : 0;
    if (isNaN(m)) m = 0;
    if (ampm) {
        const isPm = ampm.toLowerCase() === 'pm';
        if (isPm && h < 12) h += 12;
        if (!isPm && h === 12) h = 0;
    }
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseDeliveryWindowMinutes(order: OrderStagingInput): { minutes: number; label: string } {
    // 1. Prioridad: Hora manual pactada en el pedido
    if (order.manual_delivery_time) {
        const parts = order.manual_delivery_time.split(':').map(Number);
        if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
            return {
                minutes: parts[0] * 60 + parts[1],
                label: order.manual_delivery_time
            };
        }
    }

    // 2. Restricción Logística estructurada del cliente (logistics_data.windows / start_time / end_time)
    const logData = order.profile_logistics_data || order.logistics_data;
    if (logData?.start_time && logData?.end_time) {
        const [sh, sm] = logData.start_time.split(':').map(Number);
        return {
            minutes: (!isNaN(sh) ? sh * 60 : 7 * 60) + (!isNaN(sm) ? sm : 0),
            label: `${logData.start_time} - ${logData.end_time}`
        };
    }
    if (Array.isArray(logData?.windows) && logData.windows.length > 0 && logData.windows[0]?.startTime && logData.windows[0]?.endTime) {
        const [sh, sm] = logData.windows[0].startTime.split(':').map(Number);
        return {
            minutes: (!isNaN(sh) ? sh * 60 : 7 * 60) + (!isNaN(sm) ? sm : 0),
            label: `${logData.windows[0].startTime} - ${logData.windows[0].endTime}`
        };
    }

    // 3. Restricción Logística en texto libre (delivery_restrictions)
    const rawRestr = order.delivery_restrictions;
    if (rawRestr && typeof rawRestr === 'string' && rawRestr.trim() !== '' && rawRestr.trim() !== '[]') {
        const matchRange = rawRestr.match(/(\d{1,2}(?::\d{2})?)\s*(am|pm)?\s*(?:-|a|hasta)\s*(\d{1,2}(?::\d{2})?)\s*(am|pm)?/i);
        if (matchRange) {
            const startStr = normalizeTimeTo24h(matchRange[1], matchRange[2]);
            const endStr = normalizeTimeTo24h(matchRange[3], matchRange[4] || matchRange[2]);
            const [sh, sm] = startStr.split(':').map(Number);
            return {
                minutes: sh * 60 + (sm || 0),
                label: `${startStr} - ${endStr}`
            };
        }
    }

    // 4. Fallback a delivery_slot del pedido si no hay restricción
    const slot = (order.delivery_slot || '').trim();
    if (!slot) {
        return { minutes: 7 * 60, label: '07:00 AM (Flexible)' };
    }

    const matchTime = slot.match(/(\d{1,2}):(\d{2})/);
    if (matchTime) {
        const h = parseInt(matchTime[1], 10);
        const m = parseInt(matchTime[2], 10);
        return { minutes: h * 60 + m, label: slot };
    }

    const upper = slot.toUpperCase();
    if (upper.includes('MADRUGADA') || upper.includes('05:') || upper.includes('06:')) {
        return { minutes: 5 * 60 + 30, label: slot || '05:30 AM' };
    }
    if (upper === 'AM' || upper.includes('MAÑANA')) {
        return { minutes: 7 * 60, label: '07:00 AM (Flexible)' };
    }
    if (upper === 'PM' || upper.includes('TARDE')) {
        return { minutes: 14 * 60, label: '02:00 PM (Flexible)' };
    }

    return { minutes: 7 * 60, label: slot };
}

/**
 * Algoritmo determinístico de asignación de bahías en suelo (1 a 150)
 * con clusterización por zona geográfica y ventanas de entrega para Modo Manual
 */
export function allocateStagingSpacesGeographically(
    orders: OrderStagingInput[],
    config: StagingAllocatorConfig = {}
): StagingAllocationResult[] {
    const avgKg = config.avg_kg_per_crate || 12.5;
    const capacity = config.space_capacity || 36;

    // 1. Enriquecer cada pedido con su zona calculada, ventana horaria y cubicaje
    const enriched = orders.map(o => {
        const zone = deduceGeographicZone(o);
        const { crates, spaces } = calculateCratesAndSpaces(o.total_weight_kg, avgKg, capacity);
        const customerName = o.company_name || o.customer_name || 'Cliente sin nombre';
        const deliveryInfo = parseDeliveryWindowMinutes(o);
        return {
            raw: o,
            zone,
            customerName,
            deliveryInfo,
            crates,
            spacesNeeded: spaces
        };
    });

    // 2. Agrupar clústeres (Padre + Hijo Remisión $0) ANTES de ordenar y ordenar por peso combinado DESC
    const enrichedIds = new Set(enriched.map(e => e.raw.id));
    const childByParentId = new Map<string, typeof enriched>();
    const splitChildIds = new Set<string>();
    enriched.forEach(item => {
        const log = item.raw.logistics_data;
        if (log?.is_off_agreement_split && log?.parent_order_id && enrichedIds.has(log.parent_order_id)) {
            splitChildIds.add(item.raw.id);
            const list = childByParentId.get(log.parent_order_id) || [];
            list.push(item);
            childByParentId.set(log.parent_order_id, list);
        }
    });

    const clusters = enriched
        .filter(item => !splitChildIds.has(item.raw.id))
        .map(parent => {
            const linkedChildren = childByParentId.get(parent.raw.id) || [];
            const combinedWeight = (Number(parent.raw.total_weight_kg) || 0) +
                linkedChildren.reduce((sum, c) => sum + (Number(c.raw.total_weight_kg) || 0), 0);
            return { parent, linkedChildren, combinedWeight };
        })
        .sort((a, b) => {
            if (b.combinedWeight !== a.combinedWeight) return b.combinedWeight - a.combinedWeight;
            return compareOrderTieBreak(a.parent.raw.id, a.parent.raw.sequence_id, b.parent.raw.id, b.parent.raw.sequence_id);
        });

    // 3. Asignación secuencial elástica de bahías contiguas (1..120 nominal, 121+ sin truncar)
    let currentSlot = 1;
    const results: StagingAllocationResult[] = [];

    for (const cluster of clusters) {
        const { parent: item, linkedChildren, combinedWeight } = cluster;
        const spacesToAssign = linkedChildren.length > 0
            ? calculateCratesAndSpaces(combinedWeight, avgKg, capacity).spaces
            : item.spacesNeeded;
        const assigned: number[] = [];
        for (let i = 0; i < spacesToAssign; i++) assigned.push(currentSlot + i);
        currentSlot += spacesToAssign;
        const baseLabel = formatSpaceLabel(assigned);
        const parentRes: StagingAllocationResult = {
            order_id: item.raw.id,
            sequence_id: item.raw.sequence_id,
            customer_name: item.customerName,
            shipping_address: item.raw.shipping_address || 'Sin dirección',
            zone_name: item.zone,
            delivery_window_label: item.deliveryInfo.label,
            total_weight_kg: item.raw.total_weight_kg,
            estimated_crates: item.crates,
            spaces_needed: spacesToAssign,
            assigned_spaces: assigned,
            space_label: linkedChildren.length > 0 ? baseLabel + 'A' : baseLabel,
            clientType: item.raw.clientType
        };
        results.push(parentRes);
        linkedChildren.forEach(child => {
            const childRes: StagingAllocationResult = {
                order_id: child.raw.id,
                sequence_id: child.raw.sequence_id,
                customer_name: child.customerName,
                shipping_address: child.raw.shipping_address || 'Sin dirección',
                zone_name: child.zone,
                delivery_window_label: child.deliveryInfo.label,
                total_weight_kg: child.raw.total_weight_kg,
                estimated_crates: child.crates,
                spaces_needed: spacesToAssign,
                assigned_spaces: assigned,
                space_label: baseLabel + 'B',
                clientType: child.raw.clientType
            };
            results.push(childRes);
        });
    }

    return results;
}

/**
 * Garantiza que cada orden en una tanda tenga asignados espacios físicos de bahía (1..150)
 * según su cubicaje real de carga (12.5 kg/canastilla, 36 canastillas/bahía) y clúster geográfico.
 * - Si una orden ya tiene bahías válidas asignadas en DB, las respeta.
 * - Para las órdenes sin bahías asignadas, busca los slots contiguos libres evitando colisiones
 *   con las bahías ya ocupadas.
 * - Si se suministra supabaseClient, persiste inmediatamente los cambios en Supabase.
 * - Muta el campo `warehouse_spaces` de los objetos rawOrders para que la vista renderice al instante.
 */
export async function ensureUniversalStagingSpaces(
    rawOrders: any[],
    supabaseClient?: any
): Promise<Record<string, number[]>> {
    if (!rawOrders || rawOrders.length === 0) return {};

    // Separar por delivery_date para aislar bahías físicas entre fechas de entrega distintas
    const distinctDates = Array.from(new Set(rawOrders.map(o => String(o?.delivery_date || "__NO_DATE__"))));
    if (distinctDates.length > 1) {
        const combinedMap: Record<string, number[]> = {};
        for (const dateKey of distinctDates) {
            const slice = rawOrders.filter(o => String(o?.delivery_date || "__NO_DATE__") === dateKey);
            const sliceMap = await ensureUniversalStagingSpaces(slice, supabaseClient);
            Object.assign(combinedMap, sliceMap);
        }
        return combinedMap;
    }

    interface StagingOrderCandidate {
        id?: string;
        sequence_id?: number | string | null;
        status?: string | null;
        delivery_date?: string | null;
        warehouse_spaces?: number[] | null;
    }

    const targetDate = distinctDates[0];
    let existingDateOrders: StagingOrderCandidate[] = [];
    if (supabaseClient && typeof supabaseClient.from === "function" && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        const baseQuery = supabaseClient
            .from("orders")
            .select("id, sequence_id, status, delivery_date, warehouse_spaces, total_weight_kg, logistics_data")
            .eq("delivery_date", targetDate);
        const res = typeof baseQuery?.neq === "function"
            ? await baseQuery.neq("status", "cancelled")
            : await baseQuery;
        if (res?.error) {
            throw new Error(`Error consultando bahías ocupadas de ${targetDate}: ${res.error.message || JSON.stringify(res.error)}`);
        }
        if (Array.isArray(res?.data)) {
            existingDateOrders = res.data;
        }
    }

    const rawIds = new Set(rawOrders.map(o => o?.id).filter(Boolean));
    const mergedById = new Map<string, any>();
    existingDateOrders.forEach(dbOrder => {
        if (dbOrder?.id) mergedById.set(dbOrder.id, dbOrder);
    });
    rawOrders.forEach(ro => {
        if (!ro?.id) return;
        const dbMatch = mergedById.get(ro.id);
        mergedById.set(ro.id, {
            ...dbMatch,
            ...ro,
            warehouse_spaces: (Array.isArray(ro.warehouse_spaces) && ro.warehouse_spaces.length > 0)
                ? ro.warehouse_spaces
                : (dbMatch?.warehouse_spaces ?? ro.warehouse_spaces),
        });
    });

    const spacesMap: Record<string, number[]> = {};
    const allAllocatedSpaceMap: Record<string, number[]> = {};
    const occupiedSlots = new Set<number>();
    const unallocatedOrders: any[] = [];
    const unallocatedIds = new Set<string>();

    // 1. Identificar bahías ya ocupadas en la fecha (priorizando no-pendientes y sequence_id ASC ante colisiones)
    const allocatedCandidates = Array.from(mergedById.values())
        .filter(o => Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0)
        .sort((a, b) => {
            const pendA = a.status === "pending_approval" ? 1 : 0;
            const pendB = b.status === "pending_approval" ? 1 : 0;
            if (pendA !== pendB) return pendA - pendB;
            const seqDiff = Number(a.sequence_id || Number.MAX_SAFE_INTEGER) - Number(b.sequence_id || Number.MAX_SAFE_INTEGER);
            if (seqDiff !== 0) return seqDiff;
            return String(a.id).localeCompare(String(b.id));
        });

    allocatedCandidates.forEach(o => {
        const parentId = o.logistics_data?.is_off_agreement_split ? o.logistics_data?.parent_order_id : null;
        const parentSpaces = parentId ? allAllocatedSpaceMap[parentId] : undefined;
        if (parentId && parentSpaces && Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0) {
            const matchesParent = o.warehouse_spaces.length === parentSpaces.length && o.warehouse_spaces.every((slot: number, i: number) => slot === parentSpaces[i]);
            if (matchesParent) {
                allAllocatedSpaceMap[o.id] = o.warehouse_spaces;
                if (rawIds.has(o.id)) spacesMap[o.id] = o.warehouse_spaces;
                return;
            }
        }
        const hasCollision = o.warehouse_spaces.some((slot: number) => occupiedSlots.has(slot));
        if (!hasCollision) {
            o.warehouse_spaces.forEach((slot: number) => occupiedSlots.add(slot));
            allAllocatedSpaceMap[o.id] = o.warehouse_spaces;
            if (rawIds.has(o.id)) {
                spacesMap[o.id] = o.warehouse_spaces;
            }
        } else if (rawIds.has(o.id)) {
            unallocatedOrders.push(o);
            unallocatedIds.add(o.id);
        }
    });

    const inheritedChildUpdates: { id: string; spaces: number[] }[] = [];
    rawOrders.forEach(ro => {
        const id = ro?.id;
        if (!id || spacesMap[id] || unallocatedIds.has(id)) return;
        const merged = mergedById.get(id) || ro;
        const parentId = merged.logistics_data?.is_off_agreement_split ? merged.logistics_data?.parent_order_id : null;
        if (parentId && allAllocatedSpaceMap[parentId]) {
            const inheritedSpaces = [...allAllocatedSpaceMap[parentId]];
            spacesMap[id] = inheritedSpaces;
            if (!Array.isArray(merged.warehouse_spaces) || merged.warehouse_spaces.length === 0) {
                inheritedChildUpdates.push({ id, spaces: inheritedSpaces });
            }
            return;
        }
        unallocatedOrders.push(merged);
        unallocatedIds.add(id);
    });

    if (unallocatedOrders.length === 0) {
        if (inheritedChildUpdates.length > 0 && supabaseClient && typeof supabaseClient.from === "function") {
            const childRes = await Promise.all(
                inheritedChildUpdates.map(u =>
                    supabaseClient.from("orders").update({ warehouse_spaces: u.spaces }).eq("id", u.id)
                )
            );
            const failedChild = childRes.find(r => r && r.error);
            if (failedChild?.error) {
                throw new Error(`Error persistiendo bahías heredadas en Supabase: ${failedChild.error.message || JSON.stringify(failedChild.error)}`);
            }
        }
        inheritedChildUpdates.forEach(u => {
            const foundOrder = rawOrders.find(o => o.id === u.id);
            if (foundOrder) foundOrder.warehouse_spaces = u.spaces;
        });
        return spacesMap;
    }

    // 2. Preparar inputs con peso real (computeLineWeightKg, sin fallback arbitrario)
    const rawInputs: OrderStagingInput[] = unallocatedOrders.map(o => {
        const totalKg = resolveOrderWeightKg(o);
        return {
            id: o.id,
            sequence_id: o.sequence_id,
            client_id: o.profile_id || o.profiles?.id,
            customer_name: o.customer_name || o.profiles?.contact_name,
            company_name: o.profiles?.company_name || o.customer_name || 'Cliente sin nombre',
            shipping_address: o.shipping_address || o.profiles?.address || '',
            neighborhood: o.profiles?.neighborhood || '',
            delivery_slot: o.delivery_slot || '',
            manual_delivery_time: o.manual_delivery_time || '',
            is_manual_delivery: o.is_manual_delivery || false,
            total_weight_kg: totalKg,
            existing_spaces: [],
            logistics_data: o.logistics_data
        };
    });

    // 3. Agrupar clústeres (Padre + Hijo Remisión $0) ANTES de ordenar por peso combinado DESC
    const unallocatedInputIds = new Set(rawInputs.map(i => i.id));
    const splitChildByParent = new Map<string, OrderStagingInput[]>();
    const splitChildOrderIds = new Set<string>();
    rawInputs.forEach(input => {
        const log = input.logistics_data;
        if (log?.is_off_agreement_split && log?.parent_order_id && unallocatedInputIds.has(log.parent_order_id)) {
            splitChildOrderIds.add(input.id);
            const list = splitChildByParent.get(log.parent_order_id) || [];
            list.push(input);
            splitChildByParent.set(log.parent_order_id, list);
        }
    });

    const clusters = rawInputs
        .filter(input => !splitChildOrderIds.has(input.id))
        .map(parent => {
            const linkedChildren = splitChildByParent.get(parent.id) || [];
            const combinedWeight = (Number(parent.total_weight_kg) || 0) +
                linkedChildren.reduce((sum, c) => sum + (Number(c.total_weight_kg) || 0), 0);
            const { spaces } = calculateCratesAndSpaces(combinedWeight, 12.5, 36);
            return { parent, linkedChildren, combinedWeight, spacesNeeded: spaces };
        })
        .sort((a, b) => {
            if (b.combinedWeight !== a.combinedWeight) return b.combinedWeight - a.combinedWeight;
            return compareOrderTieBreak(a.parent.id, a.parent.sequence_id, b.parent.id, b.parent.sequence_id);
        });

    // 4. Asignar siguientes huecos libres contiguos (Tanda 2 inmutable, crecimiento elástico 121+)
    let currentCandidate = 1;
    const updatesToPersist: { id: string; spaces: number[] }[] = [...inheritedChildUpdates];

    for (const cluster of clusters) {
        const { parent, linkedChildren, spacesNeeded } = cluster;
        const assigned: number[] = [];
        while (assigned.length < spacesNeeded) {
            let allFree = true;
            for (let offset = 0; offset < spacesNeeded; offset++) {
                if (occupiedSlots.has(currentCandidate + offset)) {
                    allFree = false;
                    currentCandidate = currentCandidate + offset + 1;
                    break;
                }
            }
            if (allFree) {
                for (let offset = 0; offset < spacesNeeded; offset++) {
                    const slot = currentCandidate + offset;
                    assigned.push(slot);
                    occupiedSlots.add(slot);
                }
                currentCandidate += spacesNeeded;
            }
        }
        spacesMap[parent.id] = assigned;
        updatesToPersist.push({ id: parent.id, spaces: assigned });
        linkedChildren.forEach(child => {
            spacesMap[child.id] = assigned;
            updatesToPersist.push({ id: child.id, spaces: assigned });
        });
    }

    // 5. Persistir atómicamente en Supabase verificando errores reales antes de confirmar mutación en memoria
    if (supabaseClient && typeof supabaseClient.from === "function" && updatesToPersist.length > 0) {
        const updateResponses = await Promise.all(
            updatesToPersist.map(u =>
                supabaseClient.from("orders").update({ warehouse_spaces: u.spaces }).eq("id", u.id)
            )
        );
        const failedResponse = updateResponses.find(r => r && r.error);
        if (failedResponse?.error) {
            throw new Error(`Error persistiendo asignación de bahías en Supabase: ${failedResponse.error.message || JSON.stringify(failedResponse.error)}`);
        }
    }

    // 6. Confirmada la escritura en BD (o ejecución offline), sincronizar objetos rawOrders en memoria
    updatesToPersist.forEach(u => {
        const foundOrder = rawOrders.find(o => o.id === u.id);
        if (foundOrder) {
            foundOrder.warehouse_spaces = u.spaces;
        }
    });

    return spacesMap;
}

/**
 * Reacomoda y compacta las bahías de suelo en cascada continua al ajustar un pedido individual.
 * - Si reduce bahías (sobra espacio): libera los slots sobrantes y desplaza hacia abajo (slot - freedCount)
 *   todas las órdenes asignadas en posiciones posteriores, erradicando huecos vacíos en el suelo.
 * - Si amplía bahías (falta espacio): desplaza hacia arriba (slot + expandCount) todas las órdenes posteriores
 *   para abrir el hueco contiguo necesario, erradicando colisiones.
 */
export interface RebalancedOrderUpdate {
    id: string;
    warehouse_spaces: number[] | null;
    logistics_data?: any;
}

/**
 * Determines whether an order's staging spaces are physically frozen/immutable:
 * - Any operational status past `pending_approval` (`para_compra`, `picking`, `shipped`, `delivered`, etc.)
 * - Any `pending_approval` order already stamped with `logistics_data.spaces_locked_at` (entered print/wizard)
 * - Any order with `logistics_data.spaces_manual_override === true`
 */
export function isOrderSpaceLocked(order: any): boolean {
    const status = String(order?.status || '').trim();
    if (status === 'cancelled' || status === 'pending_payment' || status === 'billing_only') {
        return false;
    }
    if (status && status !== 'pending_approval') {
        return true;
    }
    const log = order?.logistics_data;
    if (log && (log.spaces_locked_at || log.spaces_manual_override)) {
        return true;
    }
    return false;
}

function sameSpaceArray(a: any, b: number[] | null): boolean {
    if (b === null) return a === null || a === undefined;
    if (!Array.isArray(a)) return false;
    if (a.length !== b.length) return false;
    return a.every((v, idx) => Number(v) === Number(b[idx]));
}

/**
 * Pure deterministic rebalance for all orders on a single `delivery_date`:
 * - Cancelled orders clear `warehouse_spaces = null`.
 * - Locked orders (`isOrderSpaceLocked === true` with existing `warehouse_spaces`) keep their slots frozen.
 * - Unlocked `pending_approval` orders form a live queue sorted strictly descending by combined weight
 *   (Parent + $0 off-agreement child), taking contiguous free slots first-fit from 1 (elastic 121+).
 */
export function computeRebalancedStagingSpaces(
    ordersForDate: any[],
    config: StagingAllocatorConfig = {}
): { spacesMap: Record<string, number[]>; updates: RebalancedOrderUpdate[] } {
    const avgKgPerCrate = config.avg_kg_per_crate ?? 12.5;
    const spaceCapacity = config.space_capacity ?? 36;

    const spacesMap: Record<string, number[]> = {};
    const updates: RebalancedOrderUpdate[] = [];
    const occupiedSlots = new Set<number>();

    const byId = new Map<string, any>();
    (ordersForDate || []).forEach((o) => {
        if (o?.id) byId.set(o.id, o);
    });

    // 1. Limpiar cancelados
    (ordersForDate || []).forEach((o) => {
        if (!o?.id) return;
        if (o.status === 'cancelled' && Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0) {
            updates.push({ id: o.id, warehouse_spaces: null });
        }
    });

    // 2. Reservar bahías congeladas (inmutables)
    const lockedOrders = (ordersForDate || [])
        .filter((o) => o?.id && isOrderSpaceLocked(o) && Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0)
        .sort((a, b) => compareOrderTieBreak(a.id, a.sequence_id, b.id, b.sequence_id));

    lockedOrders.forEach((o) => {
        const cleanSlots = o.warehouse_spaces.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
        if (cleanSlots.length === 0) return;
        cleanSlots.forEach((slot: number) => occupiedSlots.add(slot));
        spacesMap[o.id] = cleanSlots;
    });

    // 3. Recolectar fila viva (`pending_approval` no bloqueados)
    const liveOrders = (ordersForDate || []).filter(
        (o) => o?.id && o.status === 'pending_approval' && !isOrderSpaceLocked(o)
    );

    const liveIds = new Set(liveOrders.map((o) => o.id));
    const splitChildByParent = new Map<string, any[]>();
    const splitChildIds = new Set<string>();
    const inheritedFromLocked: { child: any; parentSpaces: number[] }[] = [];

    liveOrders.forEach((o) => {
        const log = o.logistics_data;
        const parentId = log?.is_off_agreement_split ? log?.parent_order_id : null;
        if (!parentId) return;
        if (spacesMap[parentId]) {
            splitChildIds.add(o.id);
            inheritedFromLocked.push({ child: o, parentSpaces: spacesMap[parentId] });
            return;
        }
        if (liveIds.has(parentId)) {
            splitChildIds.add(o.id);
            const list = splitChildByParent.get(parentId) || [];
            list.push(o);
            splitChildByParent.set(parentId, list);
        }
    });

    // Hijos split cuyo padre ya está congelado heredan su mismo espacio
    inheritedFromLocked.forEach(({ child, parentSpaces }) => {
        spacesMap[child.id] = parentSpaces;
        const expectedLabel = `${formatSpaceLabel(parentSpaces)}B`;
        const prevLabel = child.logistics_data?.assigned_space_label;
        if (!sameSpaceArray(child.warehouse_spaces, parentSpaces) || prevLabel !== expectedLabel) {
            updates.push({
                id: child.id,
                warehouse_spaces: parentSpaces,
                logistics_data: { ...(child.logistics_data || {}), assigned_space_label: expectedLabel },
            });
        }
    });

    // Agrupar clústeres vivos y ordenar por peso combinado DESC
    const clusters = liveOrders
        .filter((o) => !splitChildIds.has(o.id))
        .map((parent) => {
            const linkedChildren = splitChildByParent.get(parent.id) || [];
            const combinedWeight =
                resolveOrderWeightKg(parent) +
                linkedChildren.reduce((sum, c) => sum + resolveOrderWeightKg(c), 0);
            const { spaces } = calculateCratesAndSpaces(combinedWeight, avgKgPerCrate, spaceCapacity);
            return { parent, linkedChildren, combinedWeight, spacesNeeded: spaces };
        })
        .sort((a, b) => {
            if (b.combinedWeight !== a.combinedWeight) return b.combinedWeight - a.combinedWeight;
            return compareOrderTieBreak(a.parent.id, a.parent.sequence_id, b.parent.id, b.parent.sequence_id);
        });

    let currentCandidate = 1;
    for (const cluster of clusters) {
        const { parent, linkedChildren, spacesNeeded } = cluster;
        const assigned: number[] = [];
        while (assigned.length < spacesNeeded) {
            let allFree = true;
            for (let offset = 0; offset < spacesNeeded; offset++) {
                if (occupiedSlots.has(currentCandidate + offset)) {
                    allFree = false;
                    currentCandidate = currentCandidate + offset + 1;
                    break;
                }
            }
            if (allFree) {
                for (let offset = 0; offset < spacesNeeded; offset++) {
                    const slot = currentCandidate + offset;
                    assigned.push(slot);
                    occupiedSlots.add(slot);
                }
                currentCandidate += spacesNeeded;
            }
        }

        spacesMap[parent.id] = assigned;
        const hasChildren = linkedChildren.length > 0;
        const baseLabel = formatSpaceLabel(assigned);

        if (hasChildren) {
            const parentLabel = `${baseLabel}A`;
            const prevParentLabel = parent.logistics_data?.assigned_space_label;
            if (!sameSpaceArray(parent.warehouse_spaces, assigned) || prevParentLabel !== parentLabel) {
                updates.push({
                    id: parent.id,
                    warehouse_spaces: assigned,
                    logistics_data: { ...(parent.logistics_data || {}), assigned_space_label: parentLabel },
                });
            }
            linkedChildren.forEach((child) => {
                spacesMap[child.id] = assigned;
                const childLabel = `${baseLabel}B`;
                const prevChildLabel = child.logistics_data?.assigned_space_label;
                if (!sameSpaceArray(child.warehouse_spaces, assigned) || prevChildLabel !== childLabel) {
                    updates.push({
                        id: child.id,
                        warehouse_spaces: assigned,
                        logistics_data: { ...(child.logistics_data || {}), assigned_space_label: childLabel },
                    });
                }
            });
        } else {
            const hasStaleLabel = Boolean(parent.logistics_data?.assigned_space_label);
            if (!sameSpaceArray(parent.warehouse_spaces, assigned) || hasStaleLabel) {
                let nextLogistics = parent.logistics_data;
                if (hasStaleLabel) {
                    nextLogistics = { ...(parent.logistics_data || {}) };
                    delete nextLogistics.assigned_space_label;
                }
                updates.push({
                    id: parent.id,
                    warehouse_spaces: assigned,
                    ...(hasStaleLabel ? { logistics_data: nextLogistics } : {}),
                });
            }
        }
    }

    return { spacesMap, updates };
}

/**
 * Non-blocking client trigger to rebalance live `pending_approval` staging spaces
 * (and optionally lock printed/wizard order IDs first) on the serialized server endpoint.
 */
export async function triggerStagingSpaceRebalance(
    deliveryDates: Array<string | null | undefined>,
    options?: { lockOrderIds?: string[]; lockReason?: string }
): Promise<Record<string, number[]> | null> {
    const cleanDates = Array.from(
        new Set(
            deliveryDates
                .map((d) => String(d || '').split('T')[0].trim())
                .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        )
    );
    if (cleanDates.length === 0 && (!options?.lockOrderIds || options.lockOrderIds.length === 0)) {
        return null;
    }
    try {
        const res = await fetch('/api/orders/rebalance-staging-spaces', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                deliveryDates: cleanDates,
                lockOrderIds: options?.lockOrderIds || [],
                lockReason: options?.lockReason,
            }),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return json?.spacesMap || null;
    } catch {
        return null;
    }
}

export function adjustSpacesWithCascadingShift(
    prevMap: Record<string, number[]>,
    orderId: string,
    targetSpaces: number
): Record<string, number[]> {
    const currentAssigned = [...(prevMap[orderId] || [])].sort((a, b) => a - b);
    if (currentAssigned.length === targetSpaces) return prevMap;

    const newMap: Record<string, number[]> = {};

    if (currentAssigned.length === 0) {
        // Pedido sin asignación previa (S/A): asignarlo en el siguiente slot disponible al final
        const allOccupied = Object.values(prevMap).flat();
        const maxOccupied = allOccupied.length > 0 ? Math.max(...allOccupied) : 0;
        const assigned: number[] = [];
        for (let i = 1; i <= targetSpaces; i++) {
            assigned.push(maxOccupied + i);
        }
        return { ...prevMap, [orderId]: assigned };
    }

    const diff = targetSpaces - currentAssigned.length;

    if (diff < 0) {
        // REDUCCIÓN (sobra espacio, ej: de 2 a 1, diff = -1)
        const freedCount = Math.abs(diff);
        const kept = currentAssigned.slice(0, targetSpaces);
        const freed = currentAssigned.slice(targetSpaces);
        const minFreed = Math.min(...freed);

        newMap[orderId] = kept;

        Object.entries(prevMap).forEach(([id, slots]) => {
            if (id === orderId) return;
            if (!slots || slots.length === 0) {
                newMap[id] = slots;
                return;
            }
            // Si la orden está en o después del slot liberado, se desplaza hacia abajo
            if (Math.min(...slots) >= minFreed) {
                newMap[id] = slots.map(s => Math.max(1, s - freedCount));
            } else {
                newMap[id] = slots;
            }
        });
    } else {
        // EXPANSIÓN (falta espacio, ej: de 1 a 2, diff = +1)
        const expandCount = diff;
        const maxAssigned = Math.max(...currentAssigned);

        // Desplazar órdenes posteriores hacia arriba para abrir hueco
        Object.entries(prevMap).forEach(([id, slots]) => {
            if (id === orderId) return;
            if (!slots || slots.length === 0) {
                newMap[id] = slots;
                return;
            }
            if (Math.min(...slots) > maxAssigned) {
                newMap[id] = slots.map(s => s + expandCount);
            } else {
                newMap[id] = slots;
            }
        });

        const expanded = [...currentAssigned];
        for (let i = 1; i <= expandCount; i++) {
            expanded.push(maxAssigned + i);
        }
        newMap[orderId] = expanded;
    }

    return newMap;
}
