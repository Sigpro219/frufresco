import { getFriendlyOrderId } from '@/lib/orderUtils';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';

export interface DuplicateCollision {
    isDuplicate: boolean;
    groupKey: string;
    collisionCount: number;
    otherOrderIds: string[];
    otherFriendlyIds: string[];
    otherOrders: any[];
    matchingCriteria: {
        client: string;
        deliveryDate: string;
        address: string;
    };
    hasExactSameTotal: boolean;
    hasExactSameWeight: boolean;
    hasExactSameItems: boolean;
    hasExactSameDocument?: boolean;
    alertMessage: string;
}

/**
 * Normaliza cadenas de texto para comparaciones insensibles a mayúsculas, tildes y caracteres especiales.
 */
export function normalizeText(str?: string | null): string {
    if (!str) return '';
    return str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();
}

/**
 * Normaliza direcciones eliminando abreviaciones comunes, signos, espacios y tildes.
 * Remueve sufijos y repeticiones de ciudad/departamento/país para evitar falsas diferencias de sede.
 */
export function normalizeAddress(addr?: string | null): string {
    if (!addr) return '';
    return addr
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(bogota|cundinamarca|colombia|d\.?c\.?)\b/gi, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();
}

/**
 * Obtiene la clave única del cliente (profile_id, nit o nombre de empresa).
 */
export function getOrderClientKey(order: any): string {
    if (order.profile_id) {
        return 'pid_' + order.profile_id;
    }
    if (order.profiles?.id) {
        return 'pid_' + order.profiles.id;
    }
    if (order.profile?.id) {
        return 'pid_' + order.profile.id;
    }
    const nit = normalizeText(order.customer_nit || order.profiles?.nit || order.profile?.nit);
    if (nit) {
        return 'nit_' + nit;
    }
    const name = normalizeText(order.customer_name || order.profiles?.company_name || order.profile?.company_name || order.profiles?.contact_name);
    return name ? 'name_' + name : 'order_' + order.id;
}

/**
 * Valida que un código de Orden de Compra (OC / SOLPED / PO) sea real y contenga al menos un dígito,
 * evitando falsos positivos por palabras de texto ("para", "contrato") o fechas/años aislados ("28-11", "2026").
 */
export function isValidPurchaseOrderCode(raw?: string | null): boolean {
    if (!raw) return false;
    const trimmed = String(raw).trim();
    if (trimmed.length < 4) return false;
    if (/^(0+|n\/a|null|none|s\/n|na|sin\s*oc)$/i.test(trimmed)) return false;
    if (!/\d/.test(trimmed)) return false;
    if (/^20\d{2}$/.test(trimmed)) return false;
    if (/^\d{1,2}[-/.]\d{1,2}([-/.]\d{2,4})?$/.test(trimmed)) return false;
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed)) return false;
    return true;
}

/**
 * Extrae la firma del documento o número de orden de compra (OC) de un pedido.
 */
export function getOrderDocumentSignature(order: any): { filename: string | null; ocNumber: string | null } {
    let filename: string | null = null;
    let ocNumber: string | null = null;

    // 0. Prioridad Absoluta: Lectura directa de purchase_order_number nativo de BD (Escenario 436 SDD)
    const rawDirectOc = String(order.purchase_order_number || order.logistics_data?.purchase_order_number || '').trim();
    if (isValidPurchaseOrderCode(rawDirectOc)) {
        ocNumber = rawDirectOc;
    }

    // 1. A partir de document_url o evidence_url
    const docUrl = order.document_url || order.evidence_url || '';
    if (docUrl && typeof docUrl === 'string') {
        try {
            const urlPath = docUrl.split('?')[0];
            const rawFilename = urlPath.substring(urlPath.lastIndexOf('/') + 1);
            if (rawFilename) {
                // Eliminar prefijos de storage como UUIDs o timestamps si están presentes
                // ej: "5637e737-bae3-449e-b783-53fe34d08143_0_1_010OCC17309_.pdf" -> "1_010occ17309_.pdf"
                const clean = decodeURIComponent(rawFilename)
                    .toLowerCase()
                    .replace(/^[0-9a-f-]{36}_\d+_\d+_/i, '')
                    .replace(/^commercial_\d+_\d+_/i, '')
                    .trim();
                filename = clean || rawFilename.toLowerCase().trim();
            }
        } catch (_) {
            filename = docUrl.toLowerCase().trim();
        }
    }

    // 2. A partir de admin_notes o special_notes (donde el webhook registra los adjuntos)
    const notes = `${order.admin_notes || ''} ${order.special_notes || ''}`;
    if (!filename && notes) {
        const attMatch = notes.match(/Attachments info:\s*\[(.*?)\]/i) || notes.match(/"name":\s*"([^"]+\.pdf)"/i);
        if (attMatch) {
            const nameMatch = attMatch[0].match(/"name":\s*"([^"]+)"/i);
            if (nameMatch) {
                filename = nameMatch[1].toLowerCase().trim();
            }
        }
    }

    // 3. Extracción de número de Orden de Compra (OC / OCC / SC / ORDEN DE COMPRA / PO) si no venía en columna nativa
    if (!ocNumber) {
        const searchCorpus = `${filename || ''} ${notes}`;
        const ocMatch = searchCorpus.match(/(?:OC|OCC|SC|SOLPED|ORDEN\s+DE\s+COMPRA|PO)[:#\s_-]*([0-9]{4,12})/i);
        if (ocMatch) {
            const candidate = ocMatch[1]?.trim();
            if (isValidPurchaseOrderCode(candidate)) {
                ocNumber = candidate;
            }
        }
    }

    return { filename, ocNumber };
}

/**
 * Determina si dos pedidos de la misma sede y fecha son duplicados reales entre sí.
 */
export function areOrdersDuplicate(orderA: any, orderB: any): boolean {
    // Inmunidad Canónica SDD: Si uno es hijo del otro o provienen de una relación split de fuera de acuerdo, jamás son duplicados
    const parentA = getSplitParentOrderId(orderA.logistics_data);
    const parentB = getSplitParentOrderId(orderB.logistics_data);
    if (
        orderA.id === orderB.logistics_data?.parent_order_id ||
        orderB.id === orderA.logistics_data?.parent_order_id ||
        orderA.logistics_data?.parent_order_id === orderB.id ||
        orderB.logistics_data?.parent_order_id === orderA.id ||
        (parentA && parentA === orderB.id) ||
        (parentB && parentB === orderA.id)
    ) {
        return false;
    }

    const docA = getOrderDocumentSignature(orderA);
    const docB = getOrderDocumentSignature(orderB);

    // 1. Identificación documental estricta (Misma OC o Mismo Archivo PDF adjunto)
    if (docA.ocNumber && docB.ocNumber && docA.ocNumber === docB.ocNumber) {
        return true;
    }
    if (docA.filename && docB.filename && docA.filename === docB.filename) {
        return true;
    }

    // 2. Blindaje Omnicanal Poka-Yoke (Misma Sede + Misma Fecha):
    // Si provienen de canales diferentes (ej. Correo vs WhatsApp vs Teléfono) o documentos distintos,
    // el cruce de mismo valor total, mismo peso o idénticos productos CONSTITUYE ALERTA DE DUPLICIDAD INMEDIATA.
    const totalA = parseFloat(orderA.total || orderA.total_amount || 0);
    const totalB = parseFloat(orderB.total || orderB.total_amount || 0);
    const weightA = parseFloat(orderA.total_weight_kg || 0);
    const weightB = parseFloat(orderB.total_weight_kg || 0);

    const sameTotal = totalA > 0 && totalB > 0 && Math.abs(totalA - totalB) < 1;
    const sameWeight = weightA > 0 && weightB > 0 && Math.abs(weightA - weightB) < 0.1;

    // Comparación profunda de ítems y cantidades si están presentes
    let sameItems = false;
    if (Array.isArray(orderA.order_items) && Array.isArray(orderB.order_items) && orderA.order_items.length > 0 && orderB.order_items.length > 0) {
        const getItemsSig = (items: any[]) => items
            .map((i: any) => (i.product_id || i.products?.id || i.nickname || '') + '_' + (parseFloat(i.quantity) || 0))
            .sort()
            .join(';');
        const sigA = getItemsSig(orderA.order_items);
        const sigB = getItemsSig(orderB.order_items);
        sameItems = sigA === sigB;
    }

    if (sameItems) {
        return true;
    }

    if (sameTotal && (sameWeight || weightA === 0 || weightB === 0)) {
        return true;
    }

    return false;
}

/**
 * Detecta colisiones de pedidos duplicados:
 * 1. Mismo cliente (profile_id, NIT o razón social)
 * 2. Mismo día de entrega (delivery_date)
 * 3. Misma sede / dirección (shipping_address normalizada)
 * 4. MISMO documento PDF, MISMA OC, o idénticos productos/montos.
 *
 * Si provienen de diferentes PDFs/OCs, NO se marcan como duplicados.
 * Excluye pedidos cancelados (status === 'cancelled').
 */
export function detectDuplicateOrders(orders: any[]): Map<string, DuplicateCollision> {
    const resultMap = new Map<string, DuplicateCollision>();
    if (!orders || orders.length === 0) return resultMap;

    const activeOrders = orders.filter(o => o.status !== 'cancelled');

    // 0. FASE DE SOBERANÍA GLOBAL DE LA OC (Escenario 436 SDD & Guardrail 1 Goldfish)
    // Pedidos activos que compartan el mismo número de Orden de Compra válido (>= 4 dígitos)
    // para la misma fecha de entrega constituyen colisión global inmediata, sin importar
    // discrepancias de OCR en direcciones o perfiles de cliente no homologados.
    const globalOcGroups = new Map<string, any[]>();
    for (const order of activeOrders) {
        const dateKey = order.delivery_date ? String(order.delivery_date).split('T')[0] : 'nodate';
        if (dateKey === 'nodate') continue;

        const docSig = getOrderDocumentSignature(order);
        if (isValidPurchaseOrderCode(docSig.ocNumber)) {
            const ocKey = docSig.ocNumber!.toLowerCase() + '___' + dateKey;
            if (!globalOcGroups.has(ocKey)) {
                globalOcGroups.set(ocKey, []);
            }
            globalOcGroups.get(ocKey)!.push(order);
        }
    }

    for (const [ocKey, ocOrders] of globalOcGroups.entries()) {
        if (ocOrders.length <= 1) continue;
        const ocVal = ocKey.split('___')[0].toUpperCase();

        for (const order of ocOrders) {
            const siblings = ocOrders.filter(s => s.id !== order.id);
            const otherOrderIds = siblings.map(s => s.id);
            const otherFriendlyIds = siblings.map(s => getFriendlyOrderId(s));
            const friendlySiblingsStr = otherFriendlyIds.map(f => `#${f}`).join(', ');

            const orderTotal = parseFloat(order.total || order.total_amount || 0);
            const orderWeight = parseFloat(order.total_weight_kg || 0);

            const hasExactSameTotal = siblings.every(s => Math.abs(orderTotal - parseFloat(s.total || s.total_amount || 0)) < 1);
            const hasExactSameWeight = siblings.every(s => Math.abs(orderWeight - parseFloat(s.total_weight_kg || 0)) < 0.1);

            let hasExactSameItems = false;
            if (order.order_items && siblings.every(s => Array.isArray(s.order_items))) {
                const getItemsSig = (items: any[]) => items
                    .map((i: any) => (i.product_id || i.products?.id || i.nickname || '') + '_' + (parseFloat(i.quantity) || 0))
                    .sort()
                    .join(';');
                const mySig = getItemsSig(order.order_items);
                hasExactSameItems = siblings.every(s => getItemsSig(s.order_items) === mySig);
            }

            const clientDisplayName = order.customer_name || order.profiles?.company_name || order.profile?.company_name || 'Cliente';

            resultMap.set(order.id, {
                isDuplicate: true,
                groupKey: `oc_${ocVal}_${order.delivery_date || 'nodate'}`,
                collisionCount: siblings.length + 1,
                otherOrderIds,
                otherFriendlyIds,
                otherOrders: siblings,
                matchingCriteria: {
                    client: clientDisplayName,
                    deliveryDate: order.delivery_date,
                    address: order.shipping_address || order.profiles?.address || ''
                },
                hasExactSameTotal,
                hasExactSameWeight,
                hasExactSameItems,
                hasExactSameDocument: true,
                alertMessage: `Colisión Global por Orden de Compra: Misma OC (${ocVal}) coincide con ${friendlySiblingsStr} para la misma fecha de entrega.`
            });
        }
    }

    // 1. Agrupar órdenes activas por cliente + fecha + sede (Cubetas locales para órdenes sin OC)
    const groups = new Map<string, any[]>();

    for (const order of activeOrders) {
        const clientKey = getOrderClientKey(order);
        const dateKey = order.delivery_date ? String(order.delivery_date).split('T')[0] : 'nodate';
        const rawAddress = order.shipping_address || order.profiles?.address || order.profile?.address || '';
        const addressKey = normalizeAddress(rawAddress);

        // Si no tiene fecha, no se puede asegurar colisión de día
        if (dateKey === 'nodate') continue;

        const groupKey = clientKey + '___' + dateKey + '___' + addressKey;
        if (!groups.has(groupKey)) {
            groups.set(groupKey, []);
        }
        groups.get(groupKey).push(order);
    }

    // 2. Para cada grupo con más de 1 orden, evaluar colisiones reales
    for (const [groupKey, groupOrders] of groups.entries()) {
        if (groupOrders.length <= 1) continue;

        for (const order of groupOrders) {
            // Filtrar únicamente los hermanos que son duplicados REALES de esta orden
            const trueDuplicateSiblings = groupOrders.filter(sibling => {
                if (sibling.id === order.id) return false;
                return areOrdersDuplicate(order, sibling);
            });

            // Si no tiene colisiones de duplicado real con ningún hermano, no se marca como duplicado
            if (trueDuplicateSiblings.length === 0) {
                continue;
            }

            if (resultMap.has(order.id)) {
                // Ya detectado por Colisión Global de OC (Escenario 436 SDD): enriquecer datos sin perder alerta
                const existing = resultMap.get(order.id)!;
                const otherOrderIds = trueDuplicateSiblings.map(s => s.id);
                const otherFriendlyIds = trueDuplicateSiblings.map(s => getFriendlyOrderId(s));
                existing.otherOrderIds = Array.from(new Set([...existing.otherOrderIds, ...otherOrderIds]));
                existing.otherFriendlyIds = Array.from(new Set([...existing.otherFriendlyIds, ...otherFriendlyIds]));
                continue;
            }

            const otherOrderIds = trueDuplicateSiblings.map(s => s.id);
            const otherFriendlyIds = trueDuplicateSiblings.map(s => getFriendlyOrderId(s));

            // Comparación de total y peso con sus duplicados reales
            const orderTotal = parseFloat(order.total || order.total_amount || 0);
            const orderWeight = parseFloat(order.total_weight_kg || 0);

            const hasExactSameTotal = trueDuplicateSiblings.every(s => {
                const sTotal = parseFloat(s.total || s.total_amount || 0);
                return Math.abs(orderTotal - sTotal) < 1;
            });

            const hasExactSameWeight = trueDuplicateSiblings.every(s => {
                const sWeight = parseFloat(s.total_weight_kg || 0);
                return Math.abs(orderWeight - sWeight) < 0.1;
            });

            let hasExactSameItems = false;
            if (order.order_items && trueDuplicateSiblings.every(s => Array.isArray(s.order_items))) {
                const getItemsSig = (items: any[]) => items
                    .map(i => (i.product_id || i.products?.id || i.nickname || '') + '_' + (parseFloat(i.quantity) || 0))
                    .sort()
                    .join(';');
                const mySig = getItemsSig(order.order_items);
                hasExactSameItems = trueDuplicateSiblings.every(s => getItemsSig(s.order_items) === mySig);
            }

            const docSig = getOrderDocumentSignature(order);
            const hasExactSameDocument = trueDuplicateSiblings.every(s => {
                const sDoc = getOrderDocumentSignature(s);
                return (docSig.ocNumber && sDoc.ocNumber === docSig.ocNumber) || (docSig.filename && sDoc.filename === docSig.filename);
            });

            const clientDisplayName = order.customer_name || order.profiles?.company_name || order.profile?.company_name || 'Cliente';
            const friendlySiblingsStr = otherFriendlyIds.map(f => '#' + f).join(', ');

            let alertMessage = 'Pedido duplicado: Coincide en cliente, fecha, sede y documento con ' + friendlySiblingsStr;
            if (hasExactSameTotal && hasExactSameWeight) {
                alertMessage = 'Pedido idéntico: Coincide en cliente, fecha, sede, valor ($' + Math.round(orderTotal).toLocaleString('es-CO') + ') y peso con ' + friendlySiblingsStr;
            }

            resultMap.set(order.id, {
                isDuplicate: true,
                groupKey,
                collisionCount: trueDuplicateSiblings.length + 1,
                otherOrderIds,
                otherFriendlyIds,
                otherOrders: trueDuplicateSiblings,
                matchingCriteria: {
                    client: clientDisplayName,
                    deliveryDate: order.delivery_date,
                    address: order.shipping_address || order.profiles?.address || ''
                },
                hasExactSameTotal,
                hasExactSameWeight,
                hasExactSameItems,
                hasExactSameDocument,
                alertMessage
            });
        }
    }

    return resultMap;
}

export interface SameDayProductCollision {
    orderId: string;
    sequenceId: number | null;
    status: string;
    purchaseOrderNumber: string | null;
    productId: string;
    quantity: number;
    unit: string | null;
    productName: string | null;
    createdAt: string | null;
}

/**
 * Escenario 669: Detector no bloqueante de colisiones parciales por producto
 * (mismo profile_id + misma delivery_date + al menos un product_id en común).
 * Excluye cancelados, rechazados, reposiciones y relaciones split padre/hijo.
 */
export function findSameDayProductCollisions(params: {
    orders: Array<{
        id: string;
        sequence_id?: number | null;
        profile_id?: string | null;
        delivery_date?: string | null;
        status?: string | null;
        purchase_order_number?: string | null;
        created_at?: string | null;
        logistics_data?: Record<string, any> | null;
        order_items?: Array<{
            product_id?: string | null;
            quantity?: number | string | null;
            unit?: string | null;
            nickname?: string | null;
            products?: { name?: string | null } | Array<{ name?: string | null }> | null;
        }> | null;
    }>;
    profileId: string | null | undefined;
    deliveryDate: string | null | undefined;
    productIds: string[];
    excludeOrderId?: string | null;
}): SameDayProductCollision[] {
    const profileId = String(params.profileId || '').trim();
    const deliveryDate = String(params.deliveryDate || '').trim().split('T')[0];
    if (!profileId || !deliveryDate || !Array.isArray(params.productIds) || params.productIds.length === 0) {
        return [];
    }

    const targetProducts = new Set(params.productIds.map(id => String(id || '').trim()).filter(Boolean));
    if (targetProducts.size === 0) return [];

    const collisions: SameDayProductCollision[] = [];
    const excludeId = params.excludeOrderId ? String(params.excludeOrderId) : null;
    const excludedOrderObj = excludeId
        ? (params.orders || []).find(o => o?.id === excludeId)
        : undefined;
    const excludedParentId = excludedOrderObj ? getSplitParentOrderId(excludedOrderObj.logistics_data) : null;

    for (const order of params.orders || []) {
        if (!order?.id) continue;
        if (excludeId && order.id === excludeId) continue;

        const status = String(order.status || '').trim().toLowerCase();
        if (status === 'cancelled' || status === 'rejected') continue;
        if (order.logistics_data?.is_replacement === true) continue;

        if (excludeId) {
            const parentId = getSplitParentOrderId(order.logistics_data);
            if (parentId && parentId === excludeId) continue;
            if (excludedParentId && order.id === excludedParentId) continue;
            if (excludedParentId && parentId && parentId === excludedParentId) continue;
        }

        const orderProfileId = String(order.profile_id || '').trim();
        const orderDate = String(order.delivery_date || '').trim().split('T')[0];
        if (orderProfileId !== profileId || orderDate !== deliveryDate) continue;

        const items = Array.isArray(order.order_items) ? order.order_items : [];
        for (const it of items) {
            const pid = String(it?.product_id || '').trim();
            if (!pid || !targetProducts.has(pid)) continue;
            const prod = Array.isArray(it?.products) ? it.products[0] : it?.products;
            collisions.push({
                orderId: order.id,
                sequenceId: order.sequence_id ?? null,
                status: order.status || 'active',
                purchaseOrderNumber: order.purchase_order_number ?? null,
                productId: pid,
                quantity: Number(it?.quantity) || 0,
                unit: it?.unit ?? null,
                productName: prod?.name || it?.nickname || null,
                createdAt: order.created_at ?? null,
            });
        }
    }

    return collisions;
}
