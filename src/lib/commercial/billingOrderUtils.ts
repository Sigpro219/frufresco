import { getOrderReplacementInfo } from '@/lib/orderUtils';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import {
    allocateReturnsAcrossOrderItems,
    extractAgreementDiscountPct,
    type OrderItemLike,
    type BillingReturnLike,
} from '@/lib/commercial/pqrAdjustmentEngine';

export interface BillingParentProfileInfo {
    id?: string;
    role?: string | null;
    company_name?: string | null;
    razon_social?: string | null;
    document_type?: string | null;
    pricing_model_id?: string | null;
    print_invoice?: boolean | null;
    remission_with_prices?: boolean | null;
    logistics_data?: {
        is_gift_remission?: boolean | null;
    } | null;
}

export interface BillingOrderProfileInfo extends BillingParentProfileInfo {
    parent_id?: string | null;
    is_corporate_parent?: boolean | null;
}

export interface BillingOrderRecordLike {
    id: string;
    sequence_id?: number | string | null;
    status?: string | null;
    type?: string | null;
    origin_source?: string | null;
    admin_notes?: string | null;
    total?: number | null;
    total_amount?: number | null;
    invoice_number?: string | null;
    billing_invoices?: { invoice_number?: string | null; is_credit_note?: boolean | null } | Array<{ invoice_number?: string | null; is_credit_note?: boolean | null }> | null;
    logistics_data?: {
        is_batch_accumulated?: boolean | null;
        is_gift_remission?: boolean | null;
        is_off_agreement_split?: boolean | null;
        off_agreement_priced?: boolean | null;
        document_type_override?: string | null;
        remission_with_prices_override?: boolean | null;
        is_replacement?: boolean | null;
        is_open_consumption?: boolean | null;
        unpriced_reason?: string | null;
        parent_order_id?: string | null;
        parent_sequence_id?: number | string | null;
    } | null;
    order_items?: Array<{
        id?: string;
        unit_price?: number | null;
        count?: number;
    }> | null;
    profiles?: BillingOrderProfileInfo | BillingOrderProfileInfo[] | null;
}

export interface ProjectedInvoiceEntry {
    number: string;
    index: number;
    docPriority: number;
}

const B2B_NAME_REGEX =
    /(SAS|S\.A|LTDA|BIC|E\.U\.|CORP|COLSUBSIDIO|ALDIMARK|MONSERRATE|TEQUENDAMA|IRCC|COLEGIO|HOTEL|CLINICA|CAJA DE COMPENSACION|FONDO|WOK)/i;

export function extractExistingInvoiceNumber(order: BillingOrderRecordLike | null | undefined): string | null {
    if (!order) return null;
    const list = Array.isArray(order.billing_invoices)
        ? order.billing_invoices
        : order.billing_invoices
            ? [order.billing_invoices]
            : [];
    const fvOnly = list.filter((inv) => inv && inv.is_credit_note !== true);
    const bi = fvOnly.find((inv) => inv.invoice_number && String(inv.invoice_number).trim().length > 0) || fvOnly[0];
    const num = bi?.invoice_number || order.invoice_number;
    return num && String(num).trim().length > 0 ? String(num).trim() : null;
}

export function isOrderOpenConsumption(order: BillingOrderRecordLike | null | undefined): boolean {
    if (!order) return false;
    const notes = String(order.admin_notes || '').toUpperCase();
    return notes.includes('CONSUMO ABIERTO') || Boolean(order.logistics_data?.is_open_consumption);
}

/**
 * Determina si un pedido esta realmente despachado sin precio ($0) basandose en evidencia de order_items.
 * Ignora filas de solo conteo ({ count }) y evita falsos positivos cuando todos los items ya tienen unit_price > 0.
 * Defensa en profundidad (Escenario 521 F5): tambien atrapa pedidos B2B (!isGift, !isReplacement, !isOpenConsumption)
 * que lleguen con items en unit_price <= 0 aun sin marcadores de texto.
 */
export function isOrderUnpricedOffAgreement(
    order: BillingOrderRecordLike | null | undefined,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): boolean {
    if (!order) return false;
    const rawProf = order.profiles;
    const prof: BillingOrderProfileInfo = (Array.isArray(rawProf) ? rawProf[0] : rawProf) || {};
    const parent = prof.parent_id ? parentsMap.get(prof.parent_id) || null : null;

    const isB2B =
        prof.role === 'b2b_client' ||
        order.type === 'b2b' ||
        Boolean(prof.parent_id) ||
        Boolean(prof.is_corporate_parent) ||
        Boolean(prof.company_name && B2B_NAME_REGEX.test(prof.company_name));

    const isGift = Boolean(
        order.logistics_data?.is_gift_remission ||
        order.logistics_data?.document_type_override === 'gift_remission' ||
        isGiftRemissionProfile(prof, parent)
    );
    const isReplacement = Boolean(
        getOrderReplacementInfo(order as any).isReplacement ||
        order.origin_source === 'customer_service' ||
        String(order.admin_notes || '').toUpperCase().includes('REPOSICIÓN DE GARANTÍA')
    );
    const isOpenConsumption = isOrderOpenConsumption(order);

    const detailedItems = Array.isArray(order.order_items)
        ? order.order_items.filter(it => it && (it.unit_price === null || typeof it.unit_price === 'number'))
        : [];
    const hasZeroOrNullItem = detailedItems.some(it => Number(it.unit_price ?? 0) <= 0);

    if (order.logistics_data?.off_agreement_priced && detailedItems.length > 0 && !hasZeroOrNullItem) {
        return false;
    }

    const notes = String(order.admin_notes || '').toUpperCase();
    const hasTextMarker =
        notes.includes('DESPACHADO SIN PRECIO') ||
        notes.includes('SE DESPACHÓ SIN PRECIO') ||
        notes.includes('SIN ACUERDO');
    const hasSplitMarker = Boolean(
        order.logistics_data?.is_off_agreement_split && !order.logistics_data?.off_agreement_priced
    );

    if (hasTextMarker || hasSplitMarker) {
        if (detailedItems.length > 0) {
            return hasZeroOrNullItem;
        }
        return !order.logistics_data?.off_agreement_priced && Number(order.total ?? order.total_amount ?? 0) === 0;
    }

    // Defensa en profundidad F5: B2B no obsequio, no reposición, no consumo abierto con algún ítem en $0
    if (isB2B && !isGift && !isReplacement && !isOpenConsumption && detailedItems.length > 0 && hasZeroOrNullItem) {
        return true;
    }

    return false;
}

export function hasZombieUnpricedRemissionOverride(
    order: BillingOrderRecordLike | null | undefined,
    isUnpriced: boolean
): boolean {
    if (!order || isUnpriced) return false;
    const notes = String(order.admin_notes || '');
    return Boolean(
        order.logistics_data?.document_type_override === 'remission' &&
        order.logistics_data?.remission_with_prices_override === false &&
        (notes.includes('DESPACHADO SIN PRECIO') ||
            notes.includes('SE DESPACHÓ SIN PRECIO') ||
            order.logistics_data?.is_off_agreement_split)
    );
}

export function resolveCanonicalDocType(
    order: BillingOrderRecordLike | null | undefined,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): {
    rawDocType: string;
    isB2B: boolean;
    isUnpricedOffAgreement: boolean;
    isExplicitGift: boolean;
    prof: BillingOrderProfileInfo;
    parent: BillingParentProfileInfo | null;
} {
    const rawProf = order?.profiles;
    const prof: BillingOrderProfileInfo = (Array.isArray(rawProf) ? rawProf[0] : rawProf) || {};
    const parent = prof.parent_id ? parentsMap.get(prof.parent_id) || null : null;

    const isB2B =
        prof.role === 'b2b_client' ||
        order?.type === 'b2b' ||
        Boolean(prof.parent_id) ||
        Boolean(prof.is_corporate_parent) ||
        Boolean(prof.company_name && B2B_NAME_REGEX.test(prof.company_name));

    const isUnpricedOffAgreement = isOrderUnpricedOffAgreement(order, parentsMap);
    const ignoreZombieRemissionOverride = hasZombieUnpricedRemissionOverride(order, isUnpricedOffAgreement);

    // Hogar (!isB2B) siempre liquida como remision comercial con valor (REM-VALOR), nunca FAC-IMP/factura directa
    const clientFiscalDocType = !isB2B
        ? 'remission'
        : (prof.document_type || parent?.document_type || 'remission');

    const isExplicitGift = Boolean(
        order?.logistics_data?.is_gift_remission ||
        order?.logistics_data?.document_type_override === 'gift_remission' ||
        isGiftRemissionProfile(prof, parent)
    );

    const effectiveDocOverride = ignoreZombieRemissionOverride
        ? null
        : order?.logistics_data?.document_type_override;

    const rawDocType = isExplicitGift
        ? 'gift_remission'
        : !isB2B
            ? 'remission'
            : isUnpricedOffAgreement
                ? 'remission'
                : ((effectiveDocOverride && !order?.logistics_data?.off_agreement_priced)
                    ? effectiveDocOverride
                    : clientFiscalDocType);

    return {
        rawDocType: String(rawDocType),
        isB2B,
        isUnpricedOffAgreement,
        isExplicitGift,
        prof,
        parent,
    };
}

/**
 * Prioridad documental canonica de facturacion:
 * 1: Facturas (FAC-IMP / 1er Corte)
 * 2: Remisiones facturables (REM / 2do Corte)
 * 3: Reposiciones (REP) y Obsequios (REM-OBSEQUIO)
 */
export function getCanonicalBillingDocPriority(
    order: BillingOrderRecordLike | null | undefined,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): number {
    if (!order) return 3;
    const rep = getOrderReplacementInfo(order as Parameters<typeof getOrderReplacementInfo>[0]);
    if (rep.isReplacement || order.origin_source === 'customer_service') {
        return 3;
    }
    const { rawDocType } = resolveCanonicalDocType(order, parentsMap);
    if (rawDocType === 'invoice') return 1;
    if (rawDocType === 'gift_remission') return 3;
    return 2;
}

/**
 * Determina si un pedido es elegible para emitir consecutivo fiscal FV-XXXXX.
 * Excluye reposiciones de garantia, obsequios, acumulados por lote y splits $0 sin tarificar.
 */
export function isOrderEligibleForCanonicalBilling(
    order: BillingOrderRecordLike | null | undefined,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): boolean {
    if (!order) return false;
    const rep = getOrderReplacementInfo(order as Parameters<typeof getOrderReplacementInfo>[0]);
    if (rep.isReplacement || order.origin_source === 'customer_service') {
        return false;
    }
    const { rawDocType, isUnpricedOffAgreement, prof } = resolveCanonicalDocType(order, parentsMap);
    const isBatchAccumulated =
        order.logistics_data?.is_batch_accumulated === false
            ? false
            : (Boolean(order.logistics_data?.is_batch_accumulated) || prof.document_type === 'batch_remission');
    if (isBatchAccumulated) {
        return false;
    }
    if (rawDocType === 'gift_remission' || isUnpricedOffAgreement) {
        return false;
    }
    return true;
}

/**
 * Comparador canonico unico para Facturacion, Cortes (PM/AM), Proyeccion FV y Planillas World Office:
 * Prioridad documental (1 -> 2 -> 3) y desempate estricto por sequence_id ASC (cronologico ascendente).
 */
export function compareCanonicalBillingOrder(
    a: BillingOrderRecordLike,
    b: BillingOrderRecordLike,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): number {
    const prioA = getCanonicalBillingDocPriority(a, parentsMap);
    const prioB = getCanonicalBillingDocPriority(b, parentsMap);
    if (prioA !== prioB) {
        return prioA - prioB;
    }
    const seqDiff = Number(a?.sequence_id || 0) - Number(b?.sequence_id || 0);
    if (seqDiff !== 0) {
        return seqDiff;
    }
    return String(a?.id || '').localeCompare(String(b?.id || ''));
}

/**
 * Proyecta consecutivos FV continuos (FAC-IMP primero, luego REM facturables) bajo el orden canonico unico.
 */
export function buildCanonicalProjectedInvoiceMap(
    orders: BillingOrderRecordLike[],
    invoicePrefix: string,
    invoiceNextNumber: number,
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): Map<string, ProjectedInvoiceEntry> {
    const map = new Map<string, ProjectedInvoiceEntry>();
    if (!Array.isArray(orders) || orders.length === 0) return map;

    const sortedOrders = [...orders].sort((a, b) => compareCanonicalBillingOrder(a, b, parentsMap));
    const pendingToProject: BillingOrderRecordLike[] = [];

    sortedOrders.forEach(o => {
        const existingInv = extractExistingInvoiceNumber(o);
        if (existingInv) {
            map.set(o.id, {
                number: existingInv,
                index: 0,
                docPriority: getCanonicalBillingDocPriority(o, parentsMap),
            });
        } else if (isOrderEligibleForCanonicalBilling(o, parentsMap)) {
            pendingToProject.push(o);
        }
    });

    pendingToProject.forEach((o, idx) => {
        map.set(o.id, {
            number: `${invoicePrefix}-${invoiceNextNumber + idx}`,
            index: idx + 1,
            docPriority: getCanonicalBillingDocPriority(o, parentsMap),
        });
    });

    return map;
}

export interface UnifiedInvoiceConsolidatedLine {
    key: string;
    productId: string;
    accountingId: number | string;
    productName: string;
    unit: string;
    unitPriceGross: number;
    ivaRatePct: number;
    discountPct: number;
    quantity: number;
    subtotal: number;
    tax: number;
    total: number;
    sourceOrderSeqs: number[];
}

export interface ConsolidatableOrderLike {
    id: string;
    sequence_id?: number | null;
    logistics_data?: Record<string, any> | null;
    profiles?: any;
    order_items?: Array<any> | null;
    billing_returns?: Array<any> | null;
}

function round2Billing(n: number): number {
    return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Consolida productos y cantidades netas (incluyendo _charge_overweight, billing_returns y descuento comercial)
 * al unificar múltiples remisiones en 1 sola factura.
 */
export function consolidateUnifiedInvoiceItems(
    orders: ConsolidatableOrderLike[],
    parentsMap: Map<string, BillingParentProfileInfo> = new Map()
): UnifiedInvoiceConsolidatedLine[] {
    if (!Array.isArray(orders) || orders.length === 0) return [];
    const grouped = new Map<string, UnifiedInvoiceConsolidatedLine>();

    orders.forEach((order) => {
        const prof = Array.isArray(order.profiles) ? order.profiles[0] : order.profiles;
        const parentProf = prof?.parent_id ? (parentsMap.get(prof.parent_id) || prof?.parent) : prof?.parent;
        const discountPct = extractAgreementDiscountPct(order, prof, parentProf);
        const mappedItems: OrderItemLike[] = (order.order_items || []).map((it: any) => ({
            ...it,
            products: it.products,
        }));
        const mappedReturns: BillingReturnLike[] = (order.billing_returns || []).map((r: any) => ({
            ...r,
            quantity: r.quantity_returned ?? r.quantity ?? 0,
            products: r.products,
        }));

        const allocatedLines = allocateReturnsAcrossOrderItems(mappedItems, mappedReturns, {
            isOffAgreementSplit: Boolean(order?.logistics_data?.is_off_agreement_split),
        });

        allocatedLines.forEach((line) => {
            if (line.netQuantity <= 0) return;
            const item: any = line.item;
            const productId = String(item.product_id || item.products?.id || item.id || '');
            const rawUnit = String(item.products?.unit_of_measure || item.unit || 'Kg').trim();
            const normalizedUnit = rawUnit.toLowerCase();
            const unitPriceGross = Number(line.unitPriceGross || 0);
            const ivaRatePct = Number(line.ivaRatePct || 0);
            const key = `${productId}::${unitPriceGross}::${normalizedUnit}::${ivaRatePct}::${discountPct}`;

            const grossTotal = round2Billing(line.netQuantity * unitPriceGross);
            const discountedTotal = discountPct > 0
                ? round2Billing(grossTotal * (1 - discountPct / 100))
                : grossTotal;
            const baseVal = ivaRatePct > 0
                ? round2Billing(discountedTotal / (1 + ivaRatePct / 100))
                : discountedTotal;
            const taxVal = round2Billing(discountedTotal - baseVal);
            const seq = Number(order.sequence_id || 0);

            const existing = grouped.get(key);
            if (existing) {
                existing.quantity = round2Billing(existing.quantity + line.netQuantity);
                existing.subtotal = round2Billing(existing.subtotal + baseVal);
                existing.tax = round2Billing(existing.tax + taxVal);
                existing.total = round2Billing(existing.total + discountedTotal);
                if (seq > 0 && !existing.sourceOrderSeqs.includes(seq)) {
                    existing.sourceOrderSeqs.push(seq);
                }
            } else {
                grouped.set(key, {
                    key,
                    productId,
                    accountingId: item.products?.accounting_id ?? 'S/N',
                    productName: item.nickname || item.products?.name || 'Producto FruFresco',
                    unit: rawUnit,
                    unitPriceGross,
                    ivaRatePct,
                    discountPct,
                    quantity: round2Billing(line.netQuantity),
                    subtotal: baseVal,
                    tax: taxVal,
                    total: discountedTotal,
                    sourceOrderSeqs: seq > 0 ? [seq] : [],
                });
            }
        });
    });

    return Array.from(grouped.values()).sort((a, b) =>
        a.productName.localeCompare(b.productName, 'es', { sensitivity: 'base' })
    );
}

/**
 * Agrupa filas de exportación World Office FV cuando múltiples remisiones comparten el mismo número de factura (invNum),
 * consolidando productos iguales en una sola fila con la cantidad y valores sumados.
 */
export function consolidateWorldOfficeFvRows<T extends Record<string, any>>(rows: T[]): T[] {
    if (!Array.isArray(rows) || rows.length <= 1) return rows;
    const grouped = new Map<string, T>();
    const orderKeys: string[] = [];

    rows.forEach((row) => {
        if (row.tipoDocumento !== 'FV') {
            const uniqueKey = `NC::${orderKeys.length}`;
            orderKeys.push(uniqueKey);
            grouped.set(uniqueKey, row);
            return;
        }
        const key = [
            String(row.numero ?? ''),
            String(row.codigoProducto ?? ''),
            String(row.valorUnitario ?? 0),
            String(row.unidadMedida ?? '').trim().toLowerCase(),
            String(row.tarifaIva ?? 0),
            String(row.descuento ?? 0),
        ].join('::');

        const existing = grouped.get(key) as Record<string, any> | undefined;
        if (existing) {
            existing.cantidad = round2Billing(Number(existing.cantidad || 0) + Number(row.cantidad || 0));
            existing.valorBase = round2Billing(Number(existing.valorBase || 0) + Number(row.valorBase || 0));
            existing.valorIva = round2Billing(Number(existing.valorIva || 0) + Number(row.valorIva || 0));
            existing.totalLinea = round2Billing(Number(existing.totalLinea || 0) + Number(row.totalLinea || 0));
        } else {
            orderKeys.push(key);
            grouped.set(key, { ...row });
        }
    });

    return orderKeys.map((k) => grouped.get(k)!);
}
