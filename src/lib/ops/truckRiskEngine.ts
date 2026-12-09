import type { ActiveShortageInfo } from '@/lib/ops/shortageAlertHelper';
import { UNASSIGNED_TRUCK_KEY } from '@/lib/ops/pickingBoardEngine';

export type SupplyStage =
    | 'ESCASO_EN_PLAZA'
    | 'EN_MUELLE'
    | 'EN_RUTA'
    | 'SIN_RECOGER'
    | 'SIN_COMPRAR';

export type OpsAndonModule = 'compras' | 'recogida' | 'recepcion' | 'picking';

export interface SupplyStageResult {
    stage: SupplyStage;
    label: string;
    responsible: string;
    targetModule?: OpsAndonModule;
    targetUserId?: string | null;
}

export interface PlainPurchaseForStage {
    id: string;
    product_id: string;
    status: string;
    pickup_dispatch_id?: string | null;
    voided_at?: string | null;
    notes?: string | null;
}

export interface PlainDispatchForStage {
    id: string;
    status: string;
    assigned_to?: string | null;
}

export interface PlainProcurementTaskForStage {
    product_id: string;
    status: string;
    assigned_to?: string | null;
}

export interface TruckRiskItemInput {
    id: string;
    productId: string;
    accountingId?: number | string | null;
    productName: string;
    quantity: number;
    pickedQuantity: number;
    pickedAt?: string | null;
    remisionUnit: string;
    hasNoStock: boolean;
    isComplete: boolean;
    truckKey: string;
    routeId?: string | null;
    departureTime: string;
    departureMs: number | null;
    cellName: string;
    supplyStage?: SupplyStageResult | null;
}

export interface TruckRiskBlocker {
    routeId?: string | null;
    itemId: string;
    productId: string;
    accountingId?: number | string | null;
    productName: string;
    pendingQty: number;
    unit: string;
    stage: SupplyStage;
    stageLabel: string;
    responsible: string;
    targetModule?: OpsAndonModule;
    targetUserId?: string | null;
}

export type TruckRiskLevel = 'VERDE' | 'AMARILLO' | 'ROJO';

export interface TruckRiskSummary {
    routeId?: string | null;
    truckKey: string;
    departureTime: string;
    departureMs: number | null;
    totalItems: number;
    completedItems: number;
    pendingQty: number;
    estimatedMinutesLeft: number;
    estimatedFinishMs: number;
    holguraMin: number | null;
    missingCount: number;
    riskLevel: TruckRiskLevel;
    topBlockers: TruckRiskBlocker[];
    blockers?: TruckRiskBlocker[];
}

export interface TruckRiskReport {
    kgPerMin: number;
    usedRealPace: boolean;
    pacedItemsCount: number;
    trucks: TruckRiskSummary[];
}

export const DEFAULT_PICK_RATE_KG_PER_MIN = 4.0;

const STAGE_LABELS: Record<SupplyStage, string> = {
    ESCASO_EN_PLAZA: 'Escaso en plaza',
    EN_MUELLE: 'En muelle (sin ingreso)',
    EN_RUTA: 'En ruta de recogida',
    SIN_RECOGER: 'Comprado sin recoger',
    SIN_COMPRAR: 'Sin comprar',
};

function extractBuyerFromPurchaseNotes(notes?: string | null): string | null {
    if (!notes) return null;
    try {
        const parsed = JSON.parse(notes);
        if (parsed && typeof parsed.buyer_name === 'string' && parsed.buyer_name.trim()) {
            return parsed.buyer_name.trim();
        }
    } catch {
        // notas en texto plano
    }
    return null;
}

/**
 * Clasifica el cuello de botella real de un producto sin stock con precedencia estricta sobre objetos planos.
 */
export function classifySupplyStage(input: {
    productId: string;
    plazaShortage?: ActiveShortageInfo | null;
    purchases: PlainPurchaseForStage[];
    dispatchesById: Record<string, PlainDispatchForStage>;
    tasks: PlainProcurementTaskForStage[];
    operatorNamesById?: Record<string, string>;
}): SupplyStageResult {
    const { productId, plazaShortage, purchases, dispatchesById, tasks, operatorNamesById = {} } = input;

    const pendingTask = (tasks || []).find(
        (t) => t.product_id === productId && (t.status === 'pending' || t.status === 'partial')
    );

    // 1. Escaso en plaza confirmado
    if (plazaShortage) {
        return {
            stage: 'ESCASO_EN_PLAZA',
            label: STAGE_LABELS.ESCASO_EN_PLAZA,
            responsible: 'Compras (Plaza)',
            targetModule: 'compras',
            targetUserId: pendingTask?.assigned_to ?? null,
        };
    }

    const activePurchases = (purchases || []).filter(
        (p) => p.product_id === productId && !p.voided_at
    );

    // 2. En muelle esperando báscula de Recepción
    const atDock = activePurchases.find((p) => {
        if (p.status === 'picked_up' || p.status === 'partial_pickup' || p.status === 'receiving') {
            return true;
        }
        if (p.pickup_dispatch_id) {
            const disp = dispatchesById[p.pickup_dispatch_id];
            return disp?.status === 'delivered_awaiting_reception';
        }
        return false;
    });
    if (atDock) {
        return {
            stage: 'EN_MUELLE',
            label: STAGE_LABELS.EN_MUELLE,
            responsible: 'Báscula Recepción',
            targetModule: 'recepcion',
            targetUserId: null,
        };
    }

    // 3. En ruta de recogida (asignado/aceptado por conductor)
    const inRoute = activePurchases.find((p) => {
        if (p.status !== 'pending_pickup' || !p.pickup_dispatch_id) return false;
        const disp = dispatchesById[p.pickup_dispatch_id];
        return disp?.status === 'assigned' || disp?.status === 'accepted';
    });
    if (inRoute && inRoute.pickup_dispatch_id) {
        const disp = dispatchesById[inRoute.pickup_dispatch_id];
        const driverName = disp?.assigned_to ? operatorNamesById[disp.assigned_to] : undefined;
        return {
            stage: 'EN_RUTA',
            label: STAGE_LABELS.EN_RUTA,
            responsible: driverName || 'Conductor en ruta',
            targetModule: 'recogida',
            targetUserId: disp?.assigned_to ?? null,
        };
    }

    // 4. Comprado sin asignar conductor en Recogidas
    const waitingDispatch = activePurchases.find(
        (p) => p.status === 'pending_pickup' && !p.pickup_dispatch_id
    );
    if (waitingDispatch) {
        const buyer = extractBuyerFromPurchaseNotes(waitingDispatch.notes);
        return {
            stage: 'SIN_RECOGER',
            label: STAGE_LABELS.SIN_RECOGER,
            responsible: buyer ? `Despacho Recogidas (Compró: ${buyer})` : 'Despacho Recogidas',
            targetModule: 'recogida',
            targetUserId: null,
        };
    }

    // 5. Sin comprar
    const buyerId = pendingTask?.assigned_to;
    const buyerName = buyerId ? operatorNamesById[buyerId] : undefined;
    return {
        stage: 'SIN_COMPRAR',
        label: STAGE_LABELS.SIN_COMPRAR,
        responsible: buyerName || 'Equipo Compras',
        targetModule: 'compras',
        targetUserId: buyerId ?? null,
    };
}

/**
 * Motor determinístico "Calculadora Casio": calcula ritmo real desde `picked_at`,
 * holgura en minutos por camión, semáforo y bloqueos con responsable.
 */
export function computeTruckRisks(input: {
    items: TruckRiskItemInput[];
    nowMs: number;
    defaultRateKgPerMin?: number;
}): TruckRiskReport {
    const { items, nowMs, defaultRateKgPerMin = DEFAULT_PICK_RATE_KG_PER_MIN } = input;

    // 1. Ritmo real desde order_items.picked_at
    const pacedItems = items.filter((it) => {
        if (!it.pickedAt || it.pickedQuantity <= 0) return false;
        const ms = new Date(it.pickedAt).getTime();
        return !Number.isNaN(ms);
    });

    let kgPerMin = defaultRateKgPerMin;
    let usedRealPace = false;

    if (pacedItems.length >= 3) {
        let minMs = Number.MAX_SAFE_INTEGER;
        let maxMs = 0;
        let totalPicked = 0;
        for (const it of pacedItems) {
            const ms = new Date(it.pickedAt as string).getTime();
            if (ms < minMs) minMs = ms;
            if (ms > maxMs) maxMs = ms;
            totalPicked += Math.max(0, Number(it.pickedQuantity) || 0);
        }
        const spanMin = (maxMs - minMs) / 60_000;
        if (spanMin >= 1 && totalPicked > 0) {
            kgPerMin = Math.min(80, Math.max(0.5, Number((totalPicked / spanMin).toFixed(2))));
            usedRealPace = true;
        }
    }

    // 2. Agrupar por camión
    const truckMap = new Map<
        string,
        {
            routeId: string | null;
            departureTime: string;
            departureMs: number | null;
            totalItems: number;
            completedItems: number;
            pendingQty: number;
            missingCount: number;
            blockers: TruckRiskBlocker[];
        }
    >();

    for (const it of items) {
        const entry = truckMap.get(it.truckKey) || {
            routeId: it.routeId ?? null,
            departureTime: it.departureTime,
            departureMs: it.departureMs,
            totalItems: 0,
            completedItems: 0,
            pendingQty: 0,
            missingCount: 0,
            blockers: [],
        };

        entry.totalItems += 1;
        if (it.isComplete) {
            entry.completedItems += 1;
        } else {
            const rem = Math.max(0, Number(it.quantity) - Number(it.pickedQuantity || 0));
            entry.pendingQty += rem;
            if (it.hasNoStock) {
                entry.missingCount += 1;
                const stageInfo = it.supplyStage || {
                    stage: 'SIN_COMPRAR' as SupplyStage,
                    label: STAGE_LABELS.SIN_COMPRAR,
                    responsible: 'Equipo Compras',
                    targetModule: 'compras' as OpsAndonModule,
                    targetUserId: null,
                };
                entry.blockers.push({
                    routeId: it.routeId ?? null,
                    itemId: it.id,
                    productId: it.productId,
                    accountingId: it.accountingId,
                    productName: it.productName,
                    pendingQty: rem,
                    unit: it.remisionUnit,
                    stage: stageInfo.stage,
                    stageLabel: stageInfo.label,
                    responsible: stageInfo.responsible,
                    targetModule: stageInfo.targetModule || 'compras',
                    targetUserId: stageInfo.targetUserId ?? null,
                });
            }
        }

        if (!entry.routeId && it.routeId) {
            entry.routeId = it.routeId;
        }
        if (entry.departureMs == null && it.departureMs != null) {
            entry.departureMs = it.departureMs;
            entry.departureTime = it.departureTime;
        }
        truckMap.set(it.truckKey, entry);
    }

    const trucks: TruckRiskSummary[] = Array.from(truckMap.entries())
        .map(([truckKey, t]) => {
            const estimatedMinutesLeft = t.pendingQty > 0 ? Math.ceil(t.pendingQty / kgPerMin) : 0;
            const estimatedFinishMs = nowMs + estimatedMinutesLeft * 60_000;
            const holguraMin =
                t.departureMs != null ? Math.round((t.departureMs - estimatedFinishMs) / 60_000) : null;

            let riskLevel: TruckRiskLevel = 'VERDE';
            if (
                (holguraMin !== null && holguraMin < 0 && t.pendingQty > 0) ||
                (holguraMin !== null && holguraMin <= 45 && t.missingCount > 0)
            ) {
                riskLevel = 'ROJO';
            } else if (
                (holguraMin !== null && holguraMin < 15 && t.pendingQty > 0) ||
                t.missingCount > 0
            ) {
                riskLevel = 'AMARILLO';
            }

            return {
                routeId: t.routeId,
                truckKey,
                departureTime: t.departureTime,
                departureMs: t.departureMs,
                totalItems: t.totalItems,
                completedItems: t.completedItems,
                pendingQty: Number(t.pendingQty.toFixed(2)),
                estimatedMinutesLeft,
                estimatedFinishMs,
                holguraMin,
                missingCount: t.missingCount,
                riskLevel,
                topBlockers: t.blockers.slice(0, 3),
                blockers: t.blockers,
            };
        })
        .sort((a, b) => {
            const aUn = a.truckKey === UNASSIGNED_TRUCK_KEY;
            const bUn = b.truckKey === UNASSIGNED_TRUCK_KEY;
            if (aUn !== bUn) return aUn ? 1 : -1;
            const dA = a.departureMs ?? Number.MAX_SAFE_INTEGER;
            const dB = b.departureMs ?? Number.MAX_SAFE_INTEGER;
            if (dA !== dB) return dA - dB;
            return a.truckKey.localeCompare(b.truckKey);
        });

    return {
        kgPerMin,
        usedRealPace,
        pacedItemsCount: pacedItems.length,
        trucks,
    };
}
