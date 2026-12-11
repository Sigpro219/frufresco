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
    added_at?: number;
}

export interface B2BCratesInfo {
    crateBalance: number;
    needsCrates: boolean;
}

export interface B2BConsumptionKpis {
    totalCop: number;
    totalKg: number;
    totalSavingsCop: number;
    avgPrice: number;
}

export function formatB2BPrice(val: number | string | null | undefined): string {
    const num = Math.round(Number(val) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatB2BQuantity(val: number | string | null | undefined): string {
    const num = Number(val) || 0;
    return num.toString().replace('.', ',');
}
