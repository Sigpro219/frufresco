import { getFriendlyOrderId, getOrderProcurementReferences, type OrderProcurementReferences } from '@/lib/orderUtils';
import { isOrderInvoiceRequiredForPrint } from '@/lib/orders/printDocRules';
import { hasZombieUnpricedRemissionOverride, isOrderUnpricedOffAgreement } from '@/lib/commercial/billingOrderUtils';
import { resolveRemissionPaymentSeal, buildRemissionItemSpecLine, type RemissionPaymentSealResult } from '@/lib/storefront/storefrontEngine';

export interface OfficialRemissionOrderItem {
    id?: string;
    product_id?: string;
    quantity: number;
    picked_quantity?: number | null;
    unit?: string;
    unit_price?: number;
    nickname?: string;
    variant_label?: string | null;
    selected_options?: Record<string, any> | null;
    products?: {
        id?: string;
        name?: string;
        name_en?: string;
        sku?: string;
        unit_of_measure?: string;
        weight_kg?: number;
        accounting_id?: number | string | null;
        purchase_sublist?: string;
        parent_id?: string;
        min_inventory_level?: number;
        iva_rate?: number | null;
    };
}

export interface OfficialRemissionProfile {
    id?: string;
    company_name?: string;
    contact_name?: string;
    contact_phone?: string;
    phone?: string;
    address?: string;
    city?: string;
    municipality?: string;
    latitude?: number;
    longitude?: number;
    delivery_restrictions?: string | any[];
    logistics_data?: any;
    nit?: string;
    role?: string;
    parent_id?: string | null;
    is_corporate_parent?: boolean | null;
    document_type?: string;
    remission_with_prices?: boolean;
    needs_crates?: boolean;
    crate_balance?: number;
    parent?: {
        id?: string;
        company_name?: string;
        document_type?: string;
        remission_with_prices?: boolean;
        logistics_data?: any;
    } | Array<{
        id?: string;
        company_name?: string;
        document_type?: string;
        remission_with_prices?: boolean;
        logistics_data?: any;
    }> | null;
}

export interface OfficialRemissionCreditNote {
    number: string | null;
    amount: number;
    status: string;
}

export interface OfficialRemissionOrder {
    id: string;
    sequence_id?: number;
    friendly_id?: string;
    status?: string;
    type?: string;
    warehouse_spaces?: number[];
    created_at: string;
    delivery_date?: string;
    effective_date?: string;
    delivery_slot?: string;
    total: number;
    subtotal?: number;
    tax?: number;
    net_total?: number;
    credit_note_total?: number;
    credit_notes?: OfficialRemissionCreditNote[];
    invoice_number?: string | null;
    total_weight_kg?: number;
    crates_count?: number;
    is_manual_delivery?: boolean;
    manual_delivery_time?: string;
    manual_delivery_margin?: number;
    manual_delivery_note?: string;
    logistics_data?: any;
    latitude?: number;
    longitude?: number;
    shipping_address?: string;
    customer_name?: string;
    purchase_order_number?: string | null;
    admin_notes?: string;
    special_notes?: string;
    profile_id?: string;
    branch_name?: string | null;
    payment_method?: string;
    payment_status?: string;
    origin_source?: string | null;
    profiles?: OfficialRemissionProfile | OfficialRemissionProfile[] | null;
    profile?: OfficialRemissionProfile | OfficialRemissionProfile[] | null;
    order_items?: OfficialRemissionOrderItem[];
}

export interface B2CGiftDetails {
    isB2CGift: boolean;
    senderName: string;
    recipientName: string;
    recipientPhone: string;
    cleanNote: string;
}

export interface DeliverySlotResult {
    isExceptional: boolean;
    slot: string;
    windows?: string[];
    subtext?: string;
    note?: string;
}

export interface OfficialRemissionResolvedMeta {
    orderNum: string;
    invoiceNumber: string | null;
    prof: OfficialRemissionProfile | null;
    parent: {
        id?: string;
        company_name?: string;
        document_type?: string;
        remission_with_prices?: boolean;
        logistics_data?: any;
    } | null;
    b2cGift: B2CGiftDetails;
    parentName: string;
    branchName: string;
    corpGiftRecipient: string;
    isReposicion: boolean;
    isObsequio: boolean;
    isUnpricedOffAgreement: boolean;
    isOffAgreementRemission: boolean;
    isZeroCostDoc: boolean;
    isInvoiceRequired: boolean;
    withPrices: boolean;
    isB2BOrder: boolean;
    isClientInLb: boolean;
    parentSeq: string | null;
    items: OfficialRemissionOrderItem[];
    itemsCount: number;
    subtotal: number;
    discountPct: number;
    discountAmount: number;
    taxAmount: number;
    finalPrintTotal: number;
    creditNotes: OfficialRemissionCreditNote[];
    creditNoteTotal: number;
    netTotal: number;
    crateBalance: number;
    procurementRefs: OrderProcurementReferences;
    paymentSeal: RemissionPaymentSealResult;
    deliverySlotInfo: DeliverySlotResult;
}

function resolveProfileObject(
    order: OfficialRemissionOrder,
    clientProfileFallback?: OfficialRemissionProfile | null
): OfficialRemissionProfile | null {
    const raw = order.profiles ?? order.profile ?? clientProfileFallback ?? null;
    if (!raw) return null;
    return (Array.isArray(raw) ? raw[0] : raw) || null;
}

/**
 * Detecta y extrae los datos de Remitente (quien obsequia) y Destinatario (quien recibe en puerta)
 * cuando la compra se realizó por la Landing Page / Checkout Hogar B2C en modalidad "Obsequio".
 */
export function extractB2CGiftDetails(order: OfficialRemissionOrder): B2CGiftDetails {
    const notes = order.special_notes || '';
    const logData = order.logistics_data || {};
    const prof = resolveProfileObject(order);
    const recMatch = notes.match(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:\s*([^|\]\n]+)(?:\|\s*Tel:\s*([^\]\n|]+))?/i);
    const senderMatch = notes.match(/\[COMPRADOR\s*\/\s*FACTURACI[OÓ]N:\s*([^|\]\n]+)/i);
    const noteMatch = notes.match(/\[RECOMENDACI[OÓ]N\s*\/\s*NOTA\s*DE\s*ENTREGA:\s*([^\]]+)\]/i);

    const isB2CGift = Boolean(logData.is_b2c_gift || recMatch);
    if (!isB2CGift) {
        return {
            isB2CGift: false,
            senderName: '',
            recipientName: '',
            recipientPhone: '',
            cleanNote: notes,
        };
    }

    const senderName = (
        logData.sender_name ||
        (senderMatch ? senderMatch[1].trim() : '') ||
        prof?.contact_name ||
        prof?.company_name ||
        order.customer_name ||
        'Cliente FruFresco'
    ).trim();

    const recipientName = (
        logData.recipient_name ||
        (recMatch ? recMatch[1].trim() : '') ||
        'Destinatario Especial'
    ).trim();

    const recipientPhone = (
        logData.recipient_phone ||
        (recMatch && recMatch[2] ? recMatch[2].trim() : '') ||
        ''
    ).trim();

    let cleanNote = noteMatch ? noteMatch[1].trim() : '';
    if (!cleanNote && notes) {
        cleanNote = notes
            .replace(/\[COMPRADOR\s*\/\s*FACTURACI[OÓ]N:[^\]]*\]/gi, '')
            .replace(/\[CLIENTE:[^\]]*\]/gi, '')
            .replace(/\[FACTURACI[OÓ]N\s*ELECTR[OÓ]NICA:[^\]]*\]/gi, '')
            .replace(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:[^\]]*\]/gi, '')
            .replace(/\[DOMICILIO[^\]]*\]/gi, '')
            .replace(/\[EMPAQUE[^\]]*\]/gi, '')
            .replace(/\[ORIGIN:[^\]]*\]/gi, '')
            .replace(/\[RECOMENDACI[OÓ]N\s*\/\s*NOTA\s*DE\s*ENTREGA:\s*([^\]]+)\]/gi, '$1')
            .trim();
    }

    return {
        isB2CGift: true,
        senderName,
        recipientName,
        recipientPhone,
        cleanNote,
    };
}

/**
 * Extrae y normaliza ÚNICAMENTE la sucursal o sede operativa.
 */
export function extractBranchOnly(order: OfficialRemissionOrder): string {
    const profile = resolveProfileObject(order) || {};
    const company = (profile.company_name || '').trim();
    const contact = (profile.contact_name || '').trim();
    const customer = (order.customer_name || '').trim();
    const raw = company || contact || customer || 'CLIENTE';

    if (raw.toUpperCase().includes('COLSUBSIDIO')) {
        const parts = raw.split(/[-–—]/).map((p) => p.trim()).filter(Boolean);
        if (parts.length > 1) {
            const branch = parts.slice(1).join(' - ');
            const clean = branch.replace(/^RESTAURANTE\s+/i, '').replace(/^VIP\s*-\s*/i, '').trim();
            return `COLSUBSIDIO - ${clean.toUpperCase()}`;
        }
        if (contact && !contact.toUpperCase().includes('COLSUBSIDIO')) {
            return `COLSUBSIDIO - ${contact.toUpperCase()}`;
        }
        return 'COLSUBSIDIO';
    }

    if (raw.toUpperCase().includes('PENALISA') || raw.toUpperCase().includes('PEÑALISA')) {
        if (raw.toUpperCase().includes('FUNDACION') || raw.toUpperCase().includes('FUNDACIÓN')) return 'PUERTO PEÑALISA (FUNDACIÓN)';
        if (raw.toUpperCase().includes('MONJE')) return 'PUERTO PEÑALISA (MONJE)';
        if (raw.toUpperCase().includes('SEDE')) return 'PUERTO PEÑALISA (SEDE)';
        return 'PUERTO PEÑALISA';
    }

    const parts = raw.split(/[-–—]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
        const last = parts[parts.length - 1];
        const cleanLast = last.replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '').trim();
        const cleanPrev = parts.slice(0, -1).map((p) => p.replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '').trim());

        if (cleanPrev.some((p) => p.toUpperCase().includes(cleanLast.toUpperCase()) || cleanLast.toUpperCase().includes(p.toUpperCase()))) {
            return cleanLast.toUpperCase();
        }

        return last.toUpperCase().replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '');
    }

    return raw.toUpperCase().replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '');
}

/**
 * Extrae la Casa Matriz (razón social principal) y el nombre de la Sucursal/Sede operativa.
 */
export function extractParentAndBranch(
    order: OfficialRemissionOrder,
    clientProfileFallback?: OfficialRemissionProfile | null
): { parentName: string; branchName: string } {
    const b2cGift = extractB2CGiftDetails(order);
    if (b2cGift.isB2CGift) {
        return {
            parentName: b2cGift.senderName,
            branchName: `${b2cGift.recipientName} (OBSEQUIO)`,
        };
    }
    const profile = resolveProfileObject(order, clientProfileFallback) || {};
    const parentObj = Array.isArray(profile.parent) ? profile.parent[0] : profile.parent;
    const fullCompany = (profile.company_name || profile.contact_name || order.customer_name || order.branch_name || 'CLIENTE').trim();
    const normalizedOrder = { ...order, profiles: profile };

    if (parentObj?.company_name) {
        const parentName = parentObj.company_name.trim();
        const branchOnly = extractBranchOnly(normalizedOrder);
        const branchName = branchOnly && branchOnly.toUpperCase() !== parentName.toUpperCase() ? branchOnly : fullCompany;
        return { parentName, branchName };
    }

    const parts = fullCompany.split(/[-–—]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
        const parentName = parts[0];
        const branchName = extractBranchOnly(normalizedOrder) || parts.slice(1).join(' - ');
        return { parentName, branchName };
    }

    return {
        parentName: fullCompany,
        branchName: extractBranchOnly(normalizedOrder) || fullCompany,
    };
}

/**
 * Limpia la dirección eliminando colas redundantes como ", Bogotá, Cundinamarca".
 */
export function cleanAddress(rawAddress?: string): string {
    if (!rawAddress) return 'Dirección no registrada';
    let addr = rawAddress.trim();
    addr = addr.replace(/(?:,\s*(?:Bogot[aá](?:\s*D\.?C\.?)?|Cundinamarca|Colombia))+\s*$/gi, '');
    addr = addr.replace(/(?:,\s*(?:Bogot[aá](?:\s*D\.?C\.?)?|Cundinamarca|Colombia)){2,}/gi, '');
    addr = addr.replace(/,\s*$/, '').trim();
    return addr || rawAddress;
}

/**
 * Sanitiza números telefónicos descartando valores nulos o "No detectado".
 */
export function cleanPhoneNumber(rawPhone?: string | null): string {
    if (!rawPhone) return '';
    const clean = String(rawPhone).trim();
    if (!clean || ['null', 'undefined', 'n/a', 'na', 'no detectado', '0', 'none'].includes(clean.toLowerCase())) {
        return '';
    }
    return clean;
}

/**
 * Discrimina entre el horario fijo de la sucursal (por defecto) y el horario excepcional autorizado.
 */
export function resolveDeliverySlotInfo(order: OfficialRemissionOrder): DeliverySlotResult {
    const isExcep = Boolean(order.is_manual_delivery || order.manual_delivery_time);
    if (isExcep) {
        const time = order.manual_delivery_time || '08:00';
        const margin = order.manual_delivery_margin ? ` (±${order.manual_delivery_margin}m)` : '';
        return {
            isExceptional: true,
            slot: `${time}${margin}`,
            note: order.manual_delivery_note || undefined,
        };
    }

    const prof = resolveProfileObject(order);
    const logData = prof?.logistics_data || order.logistics_data;
    if (logData && typeof logData === 'object') {
        if (Array.isArray(logData.windows) && logData.windows.length > 0) {
            const validWindows = logData.windows
                .filter((w: any) => w && w.startTime && w.endTime)
                .map((w: any) => `${w.startTime} - ${w.endTime}`);
            if (validWindows.length > 0) {
                return {
                    isExceptional: false,
                    slot: validWindows.join(' / '),
                    windows: validWindows,
                };
            }
        }
        if (logData.start_time && logData.end_time) {
            return {
                isExceptional: false,
                slot: `${logData.start_time} - ${logData.end_time}`,
                windows: [`${logData.start_time} - ${logData.end_time}`],
            };
        }
    }

    const restrictions = prof?.delivery_restrictions;
    if (typeof restrictions === 'string' && restrictions.trim().length > 0) {
        const match = restrictions.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.\s*m\.|p\.\s*m\.)?\s*(?:-|a|hasta)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.\s*m\.|p\.\s*m\.)?)/i);
        if (match) {
            return {
                isExceptional: false,
                slot: match[1].trim(),
                windows: [match[1].trim()],
            };
        }
        if (restrictions.length < 35 && !restrictions.toLowerCase().includes('ningun')) {
            return {
                isExceptional: false,
                slot: restrictions.trim(),
                windows: [restrictions.trim()],
            };
        }
    }

    return {
        isExceptional: false,
        slot: '06:30 - 11:00',
        windows: ['06:30 - 11:00'],
    };
}

/**
 * Paginador inteligente para Remisiones Físicas estrictamente en tamaño CARTA (Letter Portrait).
 */
export function paginateRemissionItems<T extends OfficialRemissionOrderItem>(items: T[]): T[][] {
    const SINGLE_PAGE_MAX_WEIGHT = 36;
    const FIRST_PAGE_MAX_WEIGHT = 50;
    const INTERMEDIATE_PAGE_MAX_WEIGHT = 50;
    const LAST_PAGE_MAX_WEIGHT = 36;
    const MIN_RESIDUAL_ITEMS = 4;

    if (!items || items.length === 0) return [[]];

    const getItemWeight = (itm: OfficialRemissionOrderItem) => {
        const nameLen = (itm.products?.name || itm.nickname || '').length;
        const baseWeight = nameLen > 34 ? 1.4 : 1.0;
        const specLine = buildRemissionItemSpecLine(itm);
        if (!specLine) return baseWeight;
        return baseWeight + (specLine.length > 45 ? 1.25 : 0.75);
    };

    const totalWeight = items.reduce((acc, itm) => acc + getItemWeight(itm), 0);
    if (totalWeight <= SINGLE_PAGE_MAX_WEIGHT && items.length <= SINGLE_PAGE_MAX_WEIGHT) {
        return [items];
    }

    const pages: T[][] = [];
    let remaining = [...items];

    while (remaining.length > 0) {
        const isFirstPage = pages.length === 0;
        const maxCapacity = isFirstPage ? FIRST_PAGE_MAX_WEIGHT : INTERMEDIATE_PAGE_MAX_WEIGHT;

        const remainingWeight = remaining.reduce((acc, itm) => acc + getItemWeight(itm), 0);
        if (remainingWeight <= LAST_PAGE_MAX_WEIGHT && remaining.length <= LAST_PAGE_MAX_WEIGHT) {
            pages.push(remaining);
            break;
        }

        let currentWeight = 0;
        let count = 0;

        for (let i = 0; i < remaining.length; i++) {
            const w = getItemWeight(remaining[i]);
            const itemsLeftIfTakeThis = remaining.length - (count + 1);

            if (currentWeight + w > maxCapacity && count >= 20) {
                break;
            }

            if (itemsLeftIfTakeThis > 0 && itemsLeftIfTakeThis < MIN_RESIDUAL_ITEMS) {
                break;
            }

            currentWeight += w;
            count++;
        }

        count = Math.max(1, count);
        pages.push(remaining.slice(0, count));
        remaining = remaining.slice(count);
    }

    return pages.length > 0 ? pages : [[]];
}

export function normalizeRemissionUnit(rawUom?: string | null): string {
    const raw = (rawUom || 'Kg').trim();
    const u = raw.toLowerCase();
    if (u === 'kg' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') return 'Kg';
    if (u === 'unidad' || u === 'un' || u === 'und' || u === 'unidades') return 'Und';
    if (u === 'atado' || u === 'atados') return 'Atado';
    if (u === 'bandeja' || u === 'bandejas') return 'Bandeja';
    if (u === 'docena' || u === 'docenas' || u === 'doc') return 'Docena';
    if (u === 'bulto' || u === 'bultos') return 'Bulto';
    if (u === 'caja' || u === 'cajas' || u === 'cj') return 'Caja';
    if (u === 'bolsa' || u === 'bolsas') return 'Bolsa';
    return raw || 'Kg';
}

/**
 * Ordenamiento canónico Escenario 299: productos con quantity > 0, precio > 0 arriba (A-Z), $0 COP abajo (A-Z).
 */
export function sortOfficialRemissionItems<T extends OfficialRemissionOrderItem>(items: T[]): T[] {
    return [...(items || [])]
        .filter((it) => Number(it.quantity || 0) > 0)
        .sort((a, b) => {
            const priceA = Number(a.unit_price || 0);
            const priceB = Number(b.unit_price || 0);
            const priceDiff = (priceB > 0 ? 1 : 0) - (priceA > 0 ? 1 : 0);
            if (priceDiff !== 0) return priceDiff;
            const nameA = (a.products?.name || a.nickname || '').trim();
            const nameB = (b.products?.name || b.nickname || '').trim();
            return nameA.localeCompare(nameB, 'es', { sensitivity: 'base' });
        });
}

export function formatRemissionMoney(amount: number): string {
    return new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0,
    }).format(amount || 0);
}

/**
 * Resuelve de manera única todos los flags normativos, etiquetas, totales y reglas comerciales
 * para la Remisión Oficial (compartido entre contingency-print y Portal B2B).
 */
export function resolveOfficialRemissionMeta(
    order: OfficialRemissionOrder,
    clientProfileFallback?: OfficialRemissionProfile | null
): OfficialRemissionResolvedMeta {
    const prof = resolveProfileObject(order, clientProfileFallback);
    const parent = prof?.parent ? (Array.isArray(prof.parent) ? prof.parent[0] : prof.parent) || null : null;
    const normalizedOrder: OfficialRemissionOrder = {
        ...order,
        profiles: prof,
    };

    const isUnpricedOffAgreement = isOrderUnpricedOffAgreement(normalizedOrder as any);
    const ignoreZombieOverride = hasZombieUnpricedRemissionOverride(normalizedOrder as any, isUnpricedOffAgreement);
    const effectiveDocOverride = ignoreZombieOverride ? null : (normalizedOrder.logistics_data as any)?.document_type_override;
    const rawDocType = effectiveDocOverride || prof?.document_type || parent?.document_type || '';
    const isInvoiceRequired = isOrderInvoiceRequiredForPrint(normalizedOrder as any);

    const b2cGift = extractB2CGiftDetails(normalizedOrder);
    const { parentName, branchName } = extractParentAndBranch(normalizedOrder, clientProfileFallback);
    const orderNum = normalizedOrder.friendly_id || getFriendlyOrderId(normalizedOrder);
    const invoiceNumber = normalizedOrder.invoice_number ? String(normalizedOrder.invoice_number).trim() : null;

    const isReposicion =
        (normalizedOrder.admin_notes || '').toLowerCase().includes('reposici') ||
        (normalizedOrder.special_notes || '').toLowerCase().includes('reposici') ||
        Boolean(normalizedOrder.logistics_data?.is_replacement);

    const isObsequio =
        !isReposicion &&
        (b2cGift.isB2CGift ||
            rawDocType === 'gift_remission' ||
            Boolean(normalizedOrder.logistics_data?.is_gift_remission) ||
            (normalizedOrder.admin_notes || '').toUpperCase().includes('REMISIÓN DE OBSEQUIO'));

    const rawGiftContact = (prof?.contact_name || '').trim();
    const normGiftContact = rawGiftContact
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const corpGiftRecipient =
        rawGiftContact && normGiftContact !== 'n/a' && normGiftContact !== 'na' && normGiftContact !== 'administracion obsequios'
            ? rawGiftContact
            : branchName;

    const isOffAgreementRemission =
        !isReposicion &&
        !isObsequio &&
        (Boolean(normalizedOrder.logistics_data?.is_off_agreement_split) || isUnpricedOffAgreement);
    const isZeroCostDoc = isReposicion || isObsequio || isUnpricedOffAgreement;

    const effectivePricesOverride = ignoreZombieOverride
        ? undefined
        : normalizedOrder.logistics_data?.remission_with_prices_override;
    const withPrices =
        !isZeroCostDoc &&
        (effectivePricesOverride !== undefined
            ? Boolean(effectivePricesOverride)
            : prof?.remission_with_prices !== false && parent?.remission_with_prices !== false);

    const parentSeq =
        normalizedOrder.logistics_data?.parent_order_sequence ||
        (() => {
            const notes = `${normalizedOrder.admin_notes || ''} ${normalizedOrder.special_notes || ''}`;
            const m = notes.match(/pedido\s*(?:#|no\.?|num\.?)?\s*(\d{3,})/i) || notes.match(/#ped-(\d{3,})/i);
            return m ? m[1] : null;
        })();

    const items = sortOfficialRemissionItems(normalizedOrder.order_items || []);
    const itemsCalculatedSubtotal = items.reduce(
        (sum, itm) => sum + Math.round(Number(itm.quantity || 0) * Number(itm.unit_price || 0)),
        0
    );
    const subtotal = itemsCalculatedSubtotal > 0 ? itemsCalculatedSubtotal : Number(normalizedOrder.subtotal || normalizedOrder.total || 0);
    const discountPct = Number(
        normalizedOrder.logistics_data?.agreement_discount_pct ||
            prof?.logistics_data?.agreement_discount_pct ||
            parent?.logistics_data?.agreement_discount_pct ||
            0
    );
    const discountAmount = !isZeroCostDoc && discountPct > 0 ? Math.round(subtotal * (discountPct / 100)) : 0;
    const taxAmount = isZeroCostDoc ? 0 : Math.max(0, Number(normalizedOrder.tax || 0));
    const finalPrintTotal = isZeroCostDoc ? 0 : Math.max(0, subtotal - discountAmount + taxAmount);

    const creditNotes = Array.isArray(normalizedOrder.credit_notes) ? normalizedOrder.credit_notes : [];
    const creditNoteTotal = Math.max(0, Number(normalizedOrder.credit_note_total || 0));
    const netTotal =
        normalizedOrder.net_total != null && creditNoteTotal === 0
            ? Math.max(0, Number(normalizedOrder.net_total))
            : Math.max(0, finalPrintTotal - creditNoteTotal);

    const crateBalance = typeof prof?.crate_balance === 'number' ? prof.crate_balance : 0;
    const isClientInLb =
        prof?.logistics_data?.billing_weight_unit === 'lb' ||
        normalizedOrder.logistics_data?.billing_weight_unit === 'lb' ||
        parent?.logistics_data?.billing_weight_unit === 'lb';

    const isB2BOrder = Boolean(
        (normalizedOrder.type || '').toLowerCase().startsWith('b2b') ||
            prof?.role === 'b2b_client' ||
            prof?.role === 'b2b' ||
            prof?.parent_id ||
            normalizedOrder.origin_source === 'web_b2b' ||
            normalizedOrder.origin_source === 'b2b_portal'
    );

    const paymentSeal = resolveRemissionPaymentSeal({
        paymentMethod: normalizedOrder.payment_method,
        paymentStatus: normalizedOrder.payment_status,
        originSource: normalizedOrder.origin_source,
        isObsequio: isObsequio || isReposicion,
        isB2B: isB2BOrder,
    });

    return {
        orderNum,
        invoiceNumber,
        prof,
        parent,
        b2cGift,
        parentName,
        branchName,
        corpGiftRecipient,
        isReposicion,
        isObsequio,
        isUnpricedOffAgreement,
        isOffAgreementRemission,
        isZeroCostDoc,
        isInvoiceRequired,
        withPrices,
        isB2BOrder,
        isClientInLb,
        parentSeq,
        items,
        itemsCount: items.length,
        subtotal,
        discountPct,
        discountAmount,
        taxAmount,
        finalPrintTotal,
        creditNotes,
        creditNoteTotal,
        netTotal,
        crateBalance,
        procurementRefs: getOrderProcurementReferences(normalizedOrder),
        paymentSeal,
        deliverySlotInfo: resolveDeliverySlotInfo(normalizedOrder),
    };
}
