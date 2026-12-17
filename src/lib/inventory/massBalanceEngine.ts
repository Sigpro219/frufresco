/**
 * Motor Determinístico Headless de Balance de Masas (Escenario 633).
 * Módulo 100% puro sin dependencias de React, DOM ni Supabase.
 * Garantiza conservación de masa idéntica entre sábana, cierre oficial y Excel A1:AE,
 * y prohíbe escrituras en columnas inmutables o calculadas (ej. Vta. Adicional 'M').
 */
import { INVENTORY_MOVEMENT_SUBTYPES } from '@/lib/constants';

export interface SkuMassBalanceInput {
    initialStock: number;
    corrections: number;
    purchases: number;
    purchaseReturns: number;
    salesKg: number;
    weightSalesUnits: number;
    additionalSales: number;
    overweightSales: number;
    unremissionedSales: number;
    employeeSales: number;
    shortage: number;
    unshipped: number;
    returns: number;
    returnShortage: number;
    weighingWaste: number;
    damageWaste: number;
    cleaningWaste: number;
    foodBank: number;
    physicalCount: number | null;
}

export interface SkuMassBalanceOutput {
    gr_realPurchases: number;
    vt_totalSales: number;
    calculatedStock: number;
    bodegaPost10: number;
    missing: number;
    surplus: number;
}

export interface FamilyMassBalanceInput {
    linearCalculatedStock: number;
    shortage: number;
    unshipped: number;
    totalSales: number;
    physicalCount: number | null;
    returns?: number;
    returnShortage?: number;
}

export interface FamilyMassBalanceOutput {
    rawKL: number;
    effectiveKL: number;
    boundedCalcStock: number;
    bodegaPost10: number;
    missing: number;
    surplus: number;
}

export type WritableMassBalanceColumn =
    | 'F'
    | 'G'
    | 'G2'
    | 'K'
    | 'L'
    | 'SP'
    | 'M2'
    | 'N'
    | 'O'
    | 'O2'
    | 'P'
    | 'Q'
    | 'R'
    | 'T'
    | 'X';

export interface CanonicalMovementWrite {
    column: WritableMassBalanceColumn;
    type: 'entry' | 'exit' | 'adjustment';
    reference_type: string;
    signedQuantity: number;
}

const IMMUTABLE_OR_COMPUTED_COLUMNS = new Set([
    'M',
    'H',
    'I',
    'J',
    'GR',
    'VT',
    'S',
    'U',
    'V',
    'W',
]);

const WRITABLE_COLUMN_CONTRACT: Record<
    WritableMassBalanceColumn,
    { type: 'entry' | 'exit' | 'adjustment'; reference_type: string; sign: 1 | -1 | 0 }
> = {
    F: { type: 'adjustment', reference_type: INVENTORY_MOVEMENT_SUBTYPES.CORRECTION, sign: 1 },
    G: { type: 'entry', reference_type: 'purchase_reception', sign: 1 },
    G2: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.PURCHASE_RETURN_DISCOUNT, sign: -1 },
    K: { type: 'entry', reference_type: INVENTORY_MOVEMENT_SUBTYPES.ORDER_SHORTAGE, sign: 1 },
    L: { type: 'entry', reference_type: INVENTORY_MOVEMENT_SUBTYPES.ORDER_UNSHIPPED, sign: 1 },
    SP: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE, sign: -1 },
    M2: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_UNREMISSIONED_SALE, sign: -1 },
    N: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE, sign: -1 },
    O: { type: 'entry', reference_type: 'order_return', sign: 1 },
    O2: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.RETURN_SHORTAGE, sign: -1 },
    P: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING, sign: -1 },
    Q: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE, sign: -1 },
    R: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.WASTE_CLEANING, sign: -1 },
    T: { type: 'adjustment', reference_type: INVENTORY_MOVEMENT_SUBTYPES.BLIND_COUNT, sign: 0 },
    X: { type: 'exit', reference_type: INVENTORY_MOVEMENT_SUBTYPES.FOOD_BANK, sign: -1 },
};

/**
 * Ecuación canónica lineal por SKU:
 * - GR = G - G2
 * - VT = H + J + M + SP + M2 + N
 * - S  = E + F + GR - VT + K + L + O - O2 - P - Q - R - X
 * - V / W = Faltante / Sobrante (magnitudes positivas, tolerancia 0.001)
 */
export function computeSkuMassBalance(input: SkuMassBalanceInput): SkuMassBalanceOutput {
    const gr_realPurchases = input.purchases - input.purchaseReturns;
    const vt_totalSales =
        input.salesKg +
        input.weightSalesUnits +
        input.additionalSales +
        input.overweightSales +
        input.unremissionedSales +
        input.employeeSales;

    const calculatedStock =
        input.initialStock +
        input.corrections +
        gr_realPurchases -
        vt_totalSales +
        input.shortage +
        input.unshipped +
        input.returns -
        input.returnShortage -
        input.weighingWaste -
        input.damageWaste -
        input.cleaningWaste -
        input.foodBank;

    const netReturns = Math.max(0, input.returns - input.returnShortage);
    const bodegaPost10 = (input.physicalCount !== null ? input.physicalCount : 0) + netReturns;

    let missing = 0;
    let surplus = 0;
    if (input.physicalCount !== null) {
        const diff = bodegaPost10 - calculatedStock;
        if (diff < -0.001) missing = Math.abs(diff);
        else if (diff > 0.001) surplus = diff;
    }

    return {
        gr_realPurchases,
        vt_totalSales,
        calculatedStock,
        bodegaPost10,
        missing,
        surplus,
    };
}

/**
 * Consolidación de familia con acotación física effectiveKL = min(K + L, max(0, VT)).
 * Impide que devoluciones por escasez/no-enviado superen la venta total del día.
 */
export function computeFamilyBoundedMassBalance(
    input: FamilyMassBalanceInput
): FamilyMassBalanceOutput {
    const rawKL = input.shortage + input.unshipped;
    const effectiveKL = Math.min(rawKL, Math.max(0, input.totalSales));
    const boundedCalcStock = input.linearCalculatedStock - rawKL + effectiveKL;
    const netReturns = Math.max(0, (input.returns || 0) - (input.returnShortage || 0));
    const bodegaPost10 = (input.physicalCount !== null ? input.physicalCount : 0) + netReturns;
    let missing = 0;
    let surplus = 0;
    if (input.physicalCount !== null) {
        const diff = bodegaPost10 - boundedCalcStock;
        if (diff < -0.001) missing = Math.abs(diff);
        else if (diff > 0.001) surplus = diff;
    }

    return {
        rawKL,
        effectiveKL,
        boundedCalcStock,
        bodegaPost10,
        missing,
        surplus,
    };
}

/**
 * Guarda determinística de escritura de movimientos de inventario:
 * Rechaza columnas inmutables/calculadas (incluyendo Vta. Adicional 'M') y garantiza
 * signo y reference_type canónicos antes de persistir en inventory_movements.
 */
export function resolveCanonicalMovementWrite(
    column: string,
    rawQuantity: number
): CanonicalMovementWrite {
    if (!Number.isFinite(rawQuantity)) {
        throw new Error(`Cantidad inválida para columna ${column}: debe ser un número finito.`);
    }
    if (IMMUTABLE_OR_COMPUTED_COLUMNS.has(column)) {
        throw new Error(
            `Escritura prohibida: la columna '${column}' es inmutable/calculada automáticamente y no acepta movimientos manuales.`
        );
    }
    const contract = WRITABLE_COLUMN_CONTRACT[column as WritableMassBalanceColumn];
    if (!contract) {
        throw new Error(`Columna de balance desconocida o no escribible: '${column}'.`);
    }
    if (column !== 'F' && rawQuantity < 0) {
        throw new Error(
            `Cantidad negativa prohibida (${rawQuantity}) en columna '${column}': pase la magnitud positiva; el motor aplica el signo canónico.`
        );
    }

    const signedQuantity =
        contract.sign === 0
            ? 0
            : column === 'F'
            ? rawQuantity
            : Math.abs(rawQuantity) * contract.sign;

    return {
        column: column as WritableMassBalanceColumn,
        type: contract.type,
        reference_type: contract.reference_type,
        signedQuantity,
    };
}
