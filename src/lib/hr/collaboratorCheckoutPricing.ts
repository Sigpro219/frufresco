import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';

export interface CollaboratorCheckoutLineInput {
    productId: string;
    quantity: number;
    unitPrice: number;
    ivaRate?: number | null;
}

export interface CollaboratorCheckoutPricingInput {
    items: CollaboratorCheckoutLineInput[];
    fulfillmentMode: 'delivery' | 'warehouse_pickup';
    employeeFreeShippingMin: number;
    employeeDeliveryFee: number;
    discountPct?: number;
}

export interface CollaboratorCheckoutLineResult {
    productId: string;
    quantity: number;
    grossUnitPrice: number;
    discountedUnitPrice: number;
    grossLineTotal: number;
    netLineTotal: number;
    informativeTax: number;
    isCrate: boolean;
}

export interface CollaboratorCheckoutPricingResult {
    grossFoodTotal: number;
    netFoodTotal: number;
    roundedNetFoodTotal: number;
    discountAmount: number;
    cratesDepositTotal: number;
    deliveryFee: number;
    freeShippingApplied: boolean;
    subtotal: number;
    total: number;
    informativeTaxTotal: number;
    lines: CollaboratorCheckoutLineResult[];
}

/**
 * Fórmula determinística única (UI + API) para Checkout de Colaboradores (Escenario 695 Bloque 1):
 * 1. Excluye canastillas (STOREFRONT_CRATE_PRODUCT_ID) del bruto alimentario y del 5%.
 * 2. Evalúa envío gratis sobre grossFoodTotal ANTES del 5% (>= employeeFreeShippingMin).
 * 3. Aplica 5% por ítem alimentario: discountedUnitPrice = Math.round(unitPrice * 0.95).
 * 4. Redondea netFoodTotal hacia abajo a múltiplo de 50: Math.floor(netFoodTotal / 50) * 50.
 * 5. Preserva order.subtotal = roundedNetFoodTotal + cratesDepositTotal y subtotal + deliveryFee === total.
 * 6. Calcula IVA informativo desde products.iva_rate sin sumarlo sobre roundedNetFoodTotal.
 */
export function calculateCollaboratorCheckoutPricing(
    input: CollaboratorCheckoutPricingInput
): CollaboratorCheckoutPricingResult {
    const discountPct = Number.isFinite(input.discountPct) ? Number(input.discountPct) : 5;
    const discountMultiplier = Math.max(0, 1 - discountPct / 100);
    const freeMin = Math.max(0, Math.round(Number(input.employeeFreeShippingMin) || 0));
    const baseDeliveryFee = Math.max(0, Math.round(Number(input.employeeDeliveryFee) || 0));

    let grossFoodTotal = 0;
    let netFoodTotal = 0;
    let cratesDepositTotal = 0;
    let informativeTaxTotal = 0;
    const lines: CollaboratorCheckoutLineResult[] = [];

    for (const item of input.items) {
        const qty = Number(item.quantity) || 0;
        const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
        const isCrate = item.productId === STOREFRONT_CRATE_PRODUCT_ID;

        if (isCrate) {
            const crateLine = Math.round(qty * unitPrice);
            cratesDepositTotal += crateLine;
            lines.push({
                productId: item.productId,
                quantity: qty,
                grossUnitPrice: unitPrice,
                discountedUnitPrice: unitPrice,
                grossLineTotal: crateLine,
                netLineTotal: crateLine,
                informativeTax: 0,
                isCrate: true,
            });
            continue;
        }

        const grossLine = Math.round(qty * unitPrice);
        const discountedUnitPrice = Math.round(unitPrice * discountMultiplier);
        const netLine = Math.round(qty * discountedUnitPrice);
        const ivaRate = Number(item.ivaRate) || 0;
        const lineTax = ivaRate > 0 ? Math.round(netLine - netLine / (1 + ivaRate / 100)) : 0;

        grossFoodTotal += grossLine;
        netFoodTotal += netLine;
        informativeTaxTotal += lineTax;

        lines.push({
            productId: item.productId,
            quantity: qty,
            grossUnitPrice: unitPrice,
            discountedUnitPrice,
            grossLineTotal: grossLine,
            netLineTotal: netLine,
            informativeTax: lineTax,
            isCrate: false,
        });
    }

    const freeShippingApplied =
        input.fulfillmentMode === 'warehouse_pickup' || grossFoodTotal >= freeMin;
    const deliveryFee = freeShippingApplied ? 0 : baseDeliveryFee;
    const roundedNetFoodTotal = Math.floor(netFoodTotal / 50) * 50;
    const discountAmount = Math.max(0, grossFoodTotal - roundedNetFoodTotal);
    const subtotal = roundedNetFoodTotal + cratesDepositTotal;
    const total = subtotal + deliveryFee;

    return {
        grossFoodTotal,
        netFoodTotal,
        roundedNetFoodTotal,
        discountAmount,
        cratesDepositTotal,
        deliveryFee,
        freeShippingApplied,
        subtotal,
        total,
        informativeTaxTotal,
        lines,
    };
}
