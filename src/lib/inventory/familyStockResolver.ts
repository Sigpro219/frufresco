/**
 * Escenario 496 + Escenario 612: Visibilidad No-Invasiva de Stock Familiar en Alistamiento.
 * Consolida stock por familia usando productFamilyHierarchy (resolución multi-nivel,
 * inmunidad self-parent y conversión UOM determinística sin sumar Lb como Kg 1:1).
 */

import {
    normalizeFamilyUom,
    resolveFamilyRoot,
    resolveToRootUnitFactor,
    convertQtyToFamilyRoot,
    type FamilyUomBucket,
    type FamilyHierarchyProduct,
    type ResolvedFamilyRoot,
    type RootUnitFactorResult,
    type ConvertToRootResult,
} from './productFamilyHierarchy';

export {
    normalizeFamilyUom,
    resolveFamilyRoot,
    resolveToRootUnitFactor,
    convertQtyToFamilyRoot,
    type FamilyUomBucket,
    type FamilyHierarchyProduct,
    type ResolvedFamilyRoot,
    type RootUnitFactorResult,
    type ConvertToRootResult,
};

export interface FamilyCatalogProduct {
    id: string;
    name: string;
    accounting_id?: number | string | null;
    parent_id?: string | null;
    unit_of_measure?: string | null;
    weight_kg?: number | null;
    web_conversion_factor?: number | null;
}

export interface FamilySiblingStock {
    productId: string;
    name: string;
    accountingId: number | string | null;
    unit: string;
    stock: number;
}

export interface FamilyStockSummary {
    familyRootId: string;
    ownStock: number;
    familyStock: number;
    unit: string;
    topSibling: FamilySiblingStock | null;
    extraSiblingsCount: number;
    siblingsWithStock: FamilySiblingStock[];
}

export function normalizeFamilyBaseUnit(rawUnit?: string | null): 'KG' | 'CJ' | 'DOC' | 'UN' {
    const u = (rawUnit || '').trim().toLowerCase();
    if (
        u === 'kg' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos' ||
        u === 'lb' || u === 'libra' || u === 'libras' || u === 'g' || u === 'gr' || u === 'gramo' || u === 'gramos'
    ) {
        return 'KG';
    }
    if (u === 'cj' || u === 'caja' || u === 'cajas' || u === 'canastilla' || u === 'canastillas' || u === 'bulto' || u === 'bultos') {
        return 'CJ';
    }
    if (u === 'doc' || u === 'docena' || u === 'docenas') {
        return 'DOC';
    }
    return 'UN';
}

export function getFamilyRootId(product: { id: string; parent_id?: string | null }): string {
    return (product.parent_id && product.parent_id !== product.id) ? product.parent_id : product.id;
}

export function resolveFamilyStockSummary(params: {
    product: FamilyCatalogProduct;
    allFamilyProducts: FamilyCatalogProduct[];
    stockMap: Record<string, number>;
}): FamilyStockSummary {
    const { product, allFamilyProducts, stockMap } = params;
    const catalogMap = new Map<string, FamilyCatalogProduct>();
    for (const member of allFamilyProducts || []) {
        if (member?.id) catalogMap.set(member.id, member);
    }
    if (product?.id && !catalogMap.has(product.id)) {
        catalogMap.set(product.id, product);
    }

    const resolvedTarget = resolveFamilyRoot(product.id, catalogMap);
    const familyRootId = resolvedTarget.rootId;
    const rootProduct = resolvedTarget.rootProduct || product;
    const targetUnit = normalizeFamilyBaseUnit(product.unit_of_measure);
    const ownStock = Number(stockMap[product.id] || 0);

    const seenIds = new Set<string>();
    const siblingsWithStock: FamilySiblingStock[] = [];
    let familyStockRaw = 0;

    for (const member of allFamilyProducts || []) {
        if (!member?.id || seenIds.has(member.id)) continue;
        seenIds.add(member.id);

        if (resolveFamilyRoot(member.id, catalogMap).rootId !== familyRootId) continue;

        const factorToTarget = resolveToRootUnitFactor(member, product);
        if (factorToTarget.blocked || factorToTarget.factor === null) {
            const factorToRoot = resolveToRootUnitFactor(member, rootProduct);
            if (factorToRoot.blocked || factorToRoot.factor === null) continue;
            if (normalizeFamilyBaseUnit(member.unit_of_measure) !== targetUnit) continue;
        }

        const effectiveFactor = !factorToTarget.blocked && factorToTarget.factor !== null ? factorToTarget.factor : 1;
        const memberStock = Number(stockMap[member.id] || 0) * effectiveFactor;
        if (memberStock > 0) {
            familyStockRaw += memberStock;
            if (member.id !== product.id) {
                siblingsWithStock.push({
                    productId: member.id,
                    name: member.name,
                    accountingId: member.accounting_id ?? null,
                    unit: targetUnit,
                    stock: Number(memberStock.toFixed(2))
                });
            }
        }
    }

    siblingsWithStock.sort((a, b) => b.stock - a.stock);

    return {
        familyRootId,
        ownStock: Number(ownStock.toFixed(2)),
        familyStock: Number(familyStockRaw.toFixed(2)),
        unit: targetUnit,
        topSibling: siblingsWithStock[0] || null,
        extraSiblingsCount: Math.max(0, siblingsWithStock.length - 1),
        siblingsWithStock
    };
}

export function formatFamilyStockBadgeText(summary: FamilyStockSummary): string | null {
    if (summary.ownStock > 0 || summary.familyStock <= 0 || !summary.topSibling) return null;
    const stockStr = summary.familyStock % 1 === 0 ? String(summary.familyStock) : summary.familyStock.toFixed(1);
    const idStr = summary.topSibling.accountingId !== null && summary.topSibling.accountingId !== undefined
        ? `#${summary.topSibling.accountingId}`
        : summary.topSibling.name;
    const extraStr = summary.extraSiblingsCount > 0 ? ` +${summary.extraSiblingsCount}` : '';
    return `Fam: ${stockStr} ${summary.unit} (${idStr}${extraStr})`;
}
