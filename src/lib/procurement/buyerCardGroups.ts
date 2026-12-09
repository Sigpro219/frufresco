import {
    buildHierarchicalPurchaseRows,
    type CatalogFamilyMember,
    type HierarchicalPurchaseRow,
    type PurchaseRowInput,
} from './buildHierarchicalPurchaseRows';
import { sortBuyerGroups, type BuyerGroupSortMode } from './buyerRouteLearning';

export interface BuyerCardGroup<T extends PurchaseRowInput = PurchaseRowInput> {
    product_id: string;
    accounting_id?: number | string | null;
    product_name_base: string;
    category: string;
    delivery_date: string;
    total_requested: number;
    total_purchased: number;
    unit: string;
    status: 'pending' | 'partial' | 'completed';
    items: T[];
    childRows: HierarchicalPurchaseRow<T>[];
    familyRow?: HierarchicalPurchaseRow<T>;
    familyTotalDemand: number;
    familyTotalStock: number;
    safetyStock: number;
    netToBuy: number;
    familyRemaining: number;
    isCoveredByStock: boolean;
    hasRejection: boolean;
    hasDeficit: boolean;
    hasWarning: boolean;
    isShortage?: boolean;
    shortageQty?: number;
    shortageReason?: string;
}

export interface BuildBuyerCardGroupsParams<T extends PurchaseRowInput> {
    tasks: T[];
    catalogMembersByFamily: Record<string, CatalogFamilyMember[]>;
    stockMap: Record<string, number>;
    catalogById: Record<string, CatalogFamilyMember>;
    sortMode: BuyerGroupSortMode;
    routeRankMap: Record<string, number>;
    providerBodegaMap?: Record<string, number>;
}

/**
 * Helper puro (Poka-Yoke V5): el stock de seguridad solo vive en SKU Padre / Independiente.
 * Para cualquier SKU hijo (`isChild === true`), fuerza `0`.
 */
export function resolveSafeMinInventoryLevel(
    isChild: boolean,
    value: number | string | null | undefined
): number {
    if (isChild) return 0;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return parsed;
}

/**
 * Helper puro (V3): determina si un hijo con `total_purchased === 0`
 * quedó cubierto por la compra agregada de otro hermano en la familia.
 */
export function isChildCoveredByFamily(params: {
    groupDone: boolean;
    groupCoveredByStock: boolean;
    itemDone: boolean;
    itemTotalPurchased: number | null | undefined;
}): boolean {
    return (
        params.groupDone &&
        !params.groupCoveredByStock &&
        !params.itemDone &&
        Number(params.itemTotalPurchased || 0) === 0
    );
}

/**
 * Motor puro de agrupación de tarjetas para `/ops/compras` (Escenario 518):
 * - Deduplica `familyTotalStock` por `product_id` en standalone multi-tarea (V1).
 * - Filtra filas `0/0` y exige `familyTotalStock > 0` para `isCoveredByStock` (V4).
 * - Cierra por cumplimiento agregado del Padre y calcula `familyRemaining` único (V6).
 */
export function buildBuyerCardGroups<T extends PurchaseRowInput>(
    params: BuildBuyerCardGroupsParams<T>
): BuyerCardGroup<T>[] {
    const {
        tasks,
        catalogMembersByFamily,
        stockMap,
        catalogById,
        sortMode,
        routeRankMap,
        providerBodegaMap = {},
    } = params;

    const hierarchicalRows = buildHierarchicalPurchaseRows(
        tasks,
        catalogMembersByFamily,
        stockMap,
        { catalogById }
    );

    const groupedMap: Record<string, BuyerCardGroup<T>> = {};

    hierarchicalRows.forEach((row) => {
        const baseKey = row.family_id || row.parent_id || row.product_id;
        if (!groupedMap[baseKey]) {
            let baseName = row.parent_name || row.product_name;
            const idx = baseName.lastIndexOf(' (');
            if (idx !== -1 && baseName.endsWith(')')) {
                baseName = baseName.slice(0, idx);
            }
            groupedMap[baseKey] = {
                product_id: baseKey,
                accounting_id: row.accounting_id ?? catalogById[baseKey]?.accounting_id ?? null,
                product_name_base: baseName,
                category: row.sublist || row.category || 'S/N',
                delivery_date: row.delivery_date || '',
                total_requested: 0,
                total_purchased: 0,
                unit: row.unit || 'KG',
                status: 'pending',
                items: [],
                childRows: [],
                familyTotalDemand: 0,
                familyTotalStock: 0,
                safetyStock: 0,
                netToBuy: 0,
                familyRemaining: 0,
                isCoveredByStock: false,
                hasRejection: false,
                hasDeficit: false,
                hasWarning: false,
                isShortage: false,
                shortageQty: 0,
            };
        }

        const g = groupedMap[baseKey];
        if (row.row_type === 'family') {
            g.familyRow = row;
            g.accounting_id = row.accounting_id ?? g.accounting_id ?? null;
            g.familyTotalDemand = row.familyTotalDemand ?? row.demanda_neta ?? 0;
            g.familyTotalStock = row.familyTotalStock ?? row.stock_bodega ?? 0;
            g.safetyStock = row.familySafetyStock ?? 0;
            g.netToBuy =
                row.netToBuy ??
                Math.max(
                    0,
                    Number((g.familyTotalDemand + g.safetyStock - g.familyTotalStock).toFixed(2))
                );
            return;
        }

        g.childRows.push(row);
        if (!row.is_stock_only) {
            g.items.push(row as unknown as T);
            g.total_requested += Number(row.total_requested || 0);
            g.total_purchased += Number(row.total_purchased || 0);
            if (!g.delivery_date && row.delivery_date) g.delivery_date = row.delivery_date;
            if (row.hasRejection) g.hasRejection = true;
            if (row.hasDeficit) g.hasDeficit = true;
            if (row.hasWarning) g.hasWarning = true;
            if ((row as any).isShortage) {
                g.isShortage = true;
                g.shortageQty = Number(((g.shortageQty || 0) + Number((row as any).shortageQty || 0)).toFixed(2));
                if (!g.shortageReason && (row as any).shortageReason) {
                    g.shortageReason = String((row as any).shortageReason);
                }
            }
        }
    });

    Object.values(groupedMap).forEach((group) => {
        if (!group.familyRow) {
            group.accounting_id = group.items[0]?.accounting_id ?? group.accounting_id ?? null;
            group.familyTotalDemand = Number(
                group.childRows
                    .reduce((acc, r) => acc + Number(r.demanda_neta ?? r.raw_order_qty ?? 0), 0)
                    .toFixed(2)
            );
            // V1: Deduplicar stock real en bodega por product_id (jamás sumar stock dos veces en multi-tarea)
            const seenStockPids = new Set<string>();
            group.familyTotalStock = Number(
                group.childRows
                    .reduce((acc, r) => {
                        if (seenStockPids.has(r.product_id)) return acc;
                        seenStockPids.add(r.product_id);
                        const stockVal =
                            stockMap[r.product_id] !== undefined
                                ? Number(stockMap[r.product_id] || 0)
                                : Number(r.stock_bodega || 0);
                        return acc + stockVal;
                    }, 0)
                    .toFixed(2)
            );
            group.safetyStock = Number(group.childRows[0]?.familySafetyStock ?? 0);
            group.netToBuy = Math.max(
                0,
                Number((group.familyTotalDemand + group.safetyStock - group.familyTotalStock).toFixed(2))
            );
        }

        group.familyRemaining = Math.max(
            0,
            Number((group.netToBuy - group.total_purchased).toFixed(2))
        );
        // V4: Exige stock real > 0 para etiquetar CUBIERTO EN BODEGA
        group.isCoveredByStock = group.netToBuy <= 0 && group.familyTotalStock > 0;

        const shortageCovered = Number(group.shortageQty || 0);
        if (group.items.length === 0 || group.isCoveredByStock) {
            group.status = 'completed';
        } else if (
            group.netToBuy <= 0 ||
            group.total_purchased >= group.netToBuy ||
            group.items.every((item) => item.status === 'completed') ||
            (Boolean(group.isShortage) && group.total_purchased + shortageCovered >= group.netToBuy)
        ) {
            group.status = 'completed';
        } else if (
            group.total_purchased > 0 ||
            Boolean(group.isShortage) ||
            group.items.some((item) => item.status === 'partial')
        ) {
            group.status = 'partial';
        } else {
            group.status = 'pending';
        }
    });

    return sortBuyerGroups(
        Object.values(groupedMap),
        sortMode,
        routeRankMap,
        providerBodegaMap
    );
}
