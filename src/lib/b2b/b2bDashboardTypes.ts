export interface B2BOrderItem {
    id: string;
    product_id: string;
    product_name: string;
    product_name_en?: string;
    product_image: string;
    quantity: number;
    unit: string;
    unit_price?: number;
    variant_label?: string;
    selected_options?: Record<string, string> | null;
    added_at?: number;
}

export interface B2BCratesInfo {
    crateBalance: number;
    needsCrates: boolean;
}

export type B2BConsumptionTimeRange = '30days' | '3months' | '1year' | 'all';
export type B2BConsumptionDocScope = 'remissioned' | 'invoiced';
export type B2BConsumptionGranularity = 'day' | 'week' | 'month';

export interface B2BConsumptionKpis {
    totalCop: number;
    grossCop: number;
    creditNotesCop: number;
    totalKg: number;
    totalOrders: number;
    invoicedOrdersCount: number;
    invoicedCop: number;
    totalSkus: number;
    classACount: number;
    classBCount: number;
    classCCount: number;
    avgPrice: number;
    avgTicket: number;
    avgDaysBetweenOrders: number | null;
    lastOrderDate: string | null;
    agreementCoveragePct: number;
    totalSavingsCop: number;
    excludedBulkCount: number;
    excludedBulkCop: number;
}

export const DEFAULT_B2B_CONSUMPTION_KPIS: B2BConsumptionKpis = {
    totalCop: 0,
    grossCop: 0,
    creditNotesCop: 0,
    totalKg: 0,
    totalOrders: 0,
    invoicedOrdersCount: 0,
    invoicedCop: 0,
    totalSkus: 0,
    classACount: 0,
    classBCount: 0,
    classCCount: 0,
    avgPrice: 0,
    avgTicket: 0,
    avgDaysBetweenOrders: null,
    lastOrderDate: null,
    agreementCoveragePct: 100,
    totalSavingsCop: 0,
    excludedBulkCount: 0,
    excludedBulkCop: 0,
};

export interface B2BConsumptionHistoryPoint {
    key: string;
    date: string;
    rawDate: string;
    cop: number;
    kg: number;
    ordersCount: number;
    avgPricePerKg: number;
    isOutlier: boolean;
    hasBulkImport: boolean;
}

export interface B2BConsumptionParetoItem {
    id: string;
    accounting_id: number | string | null;
    name: string;
    image: string;
    unit: string;
    categoryCode: string;
    category: string;
    totalQuantity: number;
    totalKg: number;
    totalRevenue: number;
    avgUnitPrice: number;
    ordersCount: number;
    shareRevenuePct: number;
    cumulativeRevenuePct: number;
    shareKgPct: number;
    cumulativeKgPct: number;
    shareQtyPct: number;
    cumulativeQtyPct: number;
    paretoClass: 'A' | 'B' | 'C';
    product: {
        id: string;
        accounting_id: number | string | null;
        name: string;
        name_en?: string | null;
        unit_of_measure: string;
        image_url?: string | null;
        category?: string | null;
    };
}

export interface B2BConsumptionCategorySummary {
    categoryCode: string;
    category: string;
    totalCop: number;
    totalKg: number;
    sharePct: number;
    productsCount: number;
}

export interface B2BConsumptionBranchSummary {
    profileId: string;
    branchName: string;
    totalCop: number;
    totalKg: number;
    ordersCount: number;
    avgPricePerKg: number;
    sharePct: number;
}

export function formatB2BPrice(val: number | string | null | undefined): string {
    const num = Math.round(Number(val) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatB2BQuantity(val: number | string | null | undefined): string {
    const num = Number(val) || 0;
    return num.toString().replace('.', ',');
}
