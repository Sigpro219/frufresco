import { parseBlindCountQuantity } from '@/lib/pricingUtils';
import type { PhysicalSheetType, TargetBalanceColumn } from '@/lib/inventory/physical-sheet-parser';

export interface CrossColumnCloneItem {
    productId: string;
    targetColumn: TargetBalanceColumn;
    totalQuantity: number;
}

export interface CrossColumnCloneResult {
    isSuspicious: boolean;
    targetColumn: 'G' | 'T' | null;
    oppositeColumn: 'G' | 'T' | null;
    matchedCount: number;
    evaluatedCount: number;
    matchRatio: number;
}

export interface RawDayMovementForCloneCheck {
    id?: string | null;
    product_id: string | null;
    type?: string | null;
    reference_type: string | null;
    reference_id?: string | null;
    quantity: number | string | null;
    notes: string | null;
    status_to?: string | null;
    created_at?: string | null;
}

const BLIND_COUNT_REFS = new Set(['blind_count_shift_close', 'blind_count']);

/**
 * Extracts per-product quantities already persisted in the opposite column (Col G <-> Col T)
 * on the same Bogota business day, respecting sandbox segregation and Col T's SQL quantity=0 rule.
 */
export function extractOppositeColumnQuantities(
    movements: RawDayMovementForCloneCheck[],
    oppositeColumn: 'G' | 'T'
): Map<string, number> {
    const qtyByProduct = new Map<string, number>();

    for (const m of movements) {
        if (!m.product_id) continue;
        const ref = (m.reference_type || '').trim().toLowerCase();
        const notes = m.notes || '';
        if (ref.startsWith('sandbox_') || notes.includes('[SANDBOX]')) continue;

        if (oppositeColumn === 'T') {
            if (!BLIND_COUNT_REFS.has(ref) && !notes.includes('Cruce a ciegas')) continue;
            // Movements arrive ordered DESC by created_at; keep most recent Col T per product.
            if (qtyByProduct.has(m.product_id)) continue;
            const parsed = parseBlindCountQuantity(notes);
            if (parsed !== null && Number.isFinite(parsed)) {
                qtyByProduct.set(m.product_id, parsed);
            }
        } else {
            if (ref !== 'purchase_reception') continue;
            if (m.status_to === 'in_process' || m.status_to === 'rejected') continue;
            const q = Math.abs(Number(m.quantity) || 0);
            qtyByProduct.set(m.product_id, (qtyByProduct.get(m.product_id) || 0) + q);
        }
    }

    return qtyByProduct;
}

/**
 * Flags a suspicious cross-column clone when >= 3 items AND >= 50% of items targeting Col G or Col T
 * have the exact same quantity (within 0.001) already stored in the opposite column on the same day.
 */
export function detectCrossColumnClone(params: {
    items: CrossColumnCloneItem[];
    oppositeQuantitiesByProductId: Map<string, number>;
    targetColumn: 'G' | 'T';
}): CrossColumnCloneResult {
    const { items, oppositeQuantitiesByProductId, targetColumn } = params;
    const oppositeColumn: 'G' | 'T' = targetColumn === 'G' ? 'T' : 'G';
    const relevant = items.filter((it) => it.targetColumn === targetColumn && it.totalQuantity > 0);
    const evaluatedCount = relevant.length;

    if (evaluatedCount < 3 || oppositeQuantitiesByProductId.size === 0) {
        return {
            isSuspicious: false,
            targetColumn,
            oppositeColumn,
            matchedCount: 0,
            evaluatedCount,
            matchRatio: 0,
        };
    }

    let matchedCount = 0;
    for (const item of relevant) {
        const opp = oppositeQuantitiesByProductId.get(item.productId);
        if (opp !== undefined && Math.abs(item.totalQuantity - opp) <= 0.001) {
            matchedCount += 1;
        }
    }

    const matchRatio = matchedCount / evaluatedCount;
    const isSuspicious = matchedCount >= 3 && matchRatio >= 0.5;

    return {
        isSuspicious,
        targetColumn,
        oppositeColumn,
        matchedCount,
        evaluatedCount,
        matchRatio,
    };
}

export function getSheetCommitButtonLabel(
    sheetType: PhysicalSheetType | null,
    rowsToApplyCount: number,
    isSaving: boolean
): string {
    if (isSaving) return 'Inyectando a la Sábana...';
    if (!sheetType) return 'Elige arriba el tipo de planilla';

    const n = Math.max(0, rowsToApplyCount);
    switch (sheetType) {
        case 'entrada':
            return `Inyectar ${n} filas en COMPRAS (Col G)`;
        case 'inv_manual':
            return `Inyectar ${n} filas en CONTEO FÍSICO (Col T)`;
        case 'pedidos_desperdicio':
        case 'desperdicio':
            return `Inyectar ${n} filas en DESPERDICIO / BASURA (Cols Q-R)`;
        case 'donaciones':
            return `Inyectar ${n} filas en DONACIONES (Col X)`;
        case 'sobrepeso':
            return `Inyectar ${n} filas en PESO ADIC. ENVÍO`;
    }
}
