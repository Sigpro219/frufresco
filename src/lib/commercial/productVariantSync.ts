export interface VariantOptionGroup {
    name: string;
    values: string[];
}

export interface ProductVariantLike {
    id: string;
    sku: string;
    options: Record<string, string>;
    price_adj_pct?: number;
    price_adjustment_percent?: number;
    image_url?: string | null;
    show_on_web?: boolean;
}

function getAttributeCode(rawVal: unknown): string {
    if (!rawVal) return 'VAL';
    const str = rawVal.toString().trim();
    if (str.includes('|')) {
        const [label, code] = str.split('|');
        const cleanCode = code ? code.replace(/[^a-zA-Z0-9]/g, '') : '';
        const initial = label.substring(0, 1).toUpperCase();
        return cleanCode ? `${initial}${cleanCode}` : initial;
    }
    const clean = str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase();
    if (clean.length <= 4) return clean;
    return clean.substring(0, 4);
}

/**
 * Pure Cartesian variant generator executed automatically on save (Escenario 593).
 * Preserves id, price_adj_pct, image_url, and show_on_web from matching existing variants.
 */
export function buildSyncedVariants(
    optsToUse: VariantOptionGroup[],
    existingVariants: ProductVariantLike[] = [],
    baseSkuInput?: string | null
): ProductVariantLike[] {
    const activeOptions = (optsToUse || []).filter(
        (opt) => opt.name && Array.isArray(opt.values) && opt.values.length > 0
    );

    if (activeOptions.length === 0) {
        return [];
    }

    let results: Array<Record<string, string>> = [{}];
    for (const opt of activeOptions) {
        const temp: Array<Record<string, string>> = [];
        for (const res of results) {
            for (const val of opt.values) {
                temp.push({ ...res, [opt.name]: val });
            }
        }
        results = temp;
    }

    const safeExisting = Array.isArray(existingVariants) ? existingVariants : [];
    const usedIds = new Set<string>();
    const usedSkus = new Set<string>();
    const skuPrefix = baseSkuInput || 'SKU';

    return results.map((combination, idx) => {
        const attrCode = Object.values(combination).map(getAttributeCode).join('.');
        const baseSku = `${skuPrefix}.${attrCode}`;
        let variantSku = baseSku;
        let counter = 1;
        while (usedSkus.has(variantSku)) {
            counter++;
            variantSku = `${baseSku}-${counter}`;
        }
        usedSkus.add(variantSku);

        const existing =
            safeExisting.find((v) => v.sku === variantSku && !usedIds.has(v.id)) ||
            safeExisting.find(
                (v) =>
                    v.options &&
                    Object.keys(combination).every((k) => v.options[k] === combination[k]) &&
                    !usedIds.has(v.id)
            );

        let id = existing?.id;
        if (!id || usedIds.has(id)) {
            id = `v-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 7)}`;
        }
        usedIds.add(id);

        return {
            id,
            sku: variantSku,
            options: combination,
            price_adj_pct: existing?.price_adj_pct ?? existing?.price_adjustment_percent ?? 0,
            image_url: existing?.image_url || null,
            show_on_web: existing?.show_on_web !== false,
        };
    });
}
