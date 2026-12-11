import { FALLBACK_CELL, OPERATIONAL_CELLS, normalizeOperationalCell } from './operationalCells';
import { getOrderSpaceDisplayLabel } from '@/lib/stagingSpaceAllocator';
import type { ActiveShortageInfo } from '@/lib/ops/shortageAlertHelper';
import { resolveCanonicalConversion } from '@/lib/orders/unitConversionEngine';
import {
    resolveFamilyStockSummary,
    resolveFamilyRoot,
    convertQtyToFamilyRoot,
    type FamilyCatalogProduct,
    type FamilyHierarchyProduct,
} from '@/lib/inventory/familyStockResolver';
import {
    classifySupplyStage,
    type PlainDispatchForStage,
    type PlainPurchaseForStage,
    type SupplyStage,
} from '@/lib/ops/truckRiskEngine';

export const UNASSIGNED_TRUCK_KEY = 'SIN ASIGNAR';
export const TEAM_CONFIG_KEY = 'picking_cell_teams_config';

export interface OrderTruckAssignment {
    routeId?: string | null;
    truckKey: string;
    departureTime: string;
    sequenceNumber?: number;
    departureMs?: number | null;
}

export type TeamColorKey = 'azul' | 'verde' | 'naranja' | 'morado' | 'cian' | 'rosa';

export interface PickingColorTeam {
    colorKey: TeamColorKey;
    label: string;
    primaryCells: string[];
    supportCells: string[];
}

export interface PickingCellTeamConfig {
    version: 1;
    teams: PickingColorTeam[];
    updatedAt: string;
    updatedBy?: string;
}

export interface RawPickingOrder {
    id: string;
    status: string;
    warehouse_spaces?: number[] | null;
    crates_count?: number | null;
    sequence_id?: number | null;
    delivery_date?: string | null;
    profiles?: {
        id?: string;
        company_name?: string | null;
        contact_name?: string | null;
        role?: string | null;
        id_zr?: string | number | null;
    } | null;
    order_items?: {
        id: string;
        product_id: string;
        quantity: number;
        picked_quantity: number;
        unit?: string | null;
        quality_status?: string | null;
    }[] | null;
}

export interface RawPickingProduct {
    id: string;
    name: string;
    category: string;
    buying_team?: string | null;
    unit_of_measure: string;
    accounting_id?: number | string | null;
    parent_id?: string | null;
    weight_kg?: number | null;
    web_conversion_factor?: number | null;
    min_inventory_level?: number | null;
    current_stock?: number;
}

export interface CellData {
    ordered: number;
    picked: number;
    hasRejection: boolean;
    hasWarning: boolean;
    items: { id: string; ordered: number; picked: number; quality_status?: string | null }[];
}

export interface PickingClientColumn {
    id: string;
    companyName: string;
    shortName: string;
    orderShort: string;
    truckKey: string;
    warehouseSpaces: number[];
    spaceLabel: string;
    cratesCount: number;
    departureTime: string;
    departureMs: number | null;
    orderedQty: number;
    pickedQty: number;
    percent: number;
    isComplete: boolean;
    hasRejection: boolean;
    hasWarning: boolean;
}

export interface TruckSummary {
    truckKey: string;
    departureTime: string;
    departureMs: number | null;
    clients: PickingClientColumn[];
    totalClients: number;
    completedClients: number;
    pendingClients: number;
    orderedQty: number;
    pickedQty: number;
    percent: number;
    isComplete: boolean;
    hasRejection: boolean;
    hasWarning: boolean;
}

export type FidsAndonStatus =
    | 'RECHAZO_CALIDAD'
    | 'ESCASO_EN_PLAZA'
    | 'EN_TRANSITO'
    | 'SIN_STOCK'
    | 'DEFICIT'
    | 'RESPALDO_FAMILIA'
    | 'STOCK_OK'
    | 'COMPLETO';

export interface CellProductRow {
    product: RawPickingProduct;
    cellName: string;
    orderedQty: number;
    pickedQty: number;
    pendingQty: number;
    currentStock: number;
    familyStock?: number;
    familyPendingQty?: number;
    isFamilyShortage?: boolean;
    supplyStage?: SupplyStage | null;
    transitLabel?: string | null;
    andonStatus?: FidsAndonStatus;
    isNegativeStock: boolean;
    isOutOfStock: boolean;
    isShortage: boolean;
    isPlazaShortage?: boolean;
    plazaShortageReason?: string;
    isComplete: boolean;
    hasRejection: boolean;
    hasWarning: boolean;
}

export interface CellSummary {
    cellName: string;
    primaryTeamColor: TeamColorKey | null;
    supportTeamColors: TeamColorKey[];
    isUnassigned: boolean;
    products: CellProductRow[];
    orderedQty: number;
    pickedQty: number;
    pendingQty: number;
    percent: number;
    isComplete: boolean;
    hasRejection: boolean;
    hasWarning: boolean;
    earliestDepartureMs: number | null;
}

export interface ColorTeamSummary {
    colorKey: TeamColorKey;
    label: string;
    primaryCells: string[];
    supportCells: string[];
    activePrimaryCells: string[];
    orderedQty: number;
    pickedQty: number;
    percent: number;
    status: 'ACTIVE' | 'FREE_FOR_RELAY' | 'IDLE';
}

export interface RelayRecommendation {
    freeTeamColor: TeamColorKey;
    freeTeamLabel: string;
    targetCell: string;
    targetCellPercent: number;
    targetCellPendingQty: number;
    targetTeamColor: TeamColorKey | null;
}

export interface StockShortageItem {
    productId: string;
    name: string;
    cellName: string;
    unit: string;
    currentStock: number;
    pendingDemand: number;
    deficit: number;
}

export interface NegativeStockItem {
    productId: string;
    accountingId?: number | string | null;
    name: string;
    cellName: string;
    unit: string;
    currentStock: number;
    pendingDemand: number;
    andonStatus: FidsAndonStatus;
    transitLabel?: string | null;
    isComplete: boolean;
}

export interface QualityAlertItem {
    productId: string;
    productName: string;
    orderId: string;
    clientName: string;
    spaceLabel: string;
    truckKey: string;
    severity: 'red' | 'yellow';
}

export interface PickingBoardSnapshot {
    targetOpDate: string;
    matrix: Record<string, Record<string, CellData>>;
    clients: PickingClientColumn[];
    trucks: TruckSummary[];
    cells: CellSummary[];
    colorTeams: ColorTeamSummary[];
    relayRecommendations: RelayRecommendation[];
    negativeStocks: NegativeStockItem[];
    stockShortages: StockShortageItem[];
    qualityAlerts: QualityAlertItem[];
    globalStats: {
        orderedQty: number;
        pickedQty: number;
        completedQty: number;
        partialQty: number;
        percentComplete: number;
        percentPartial: number;
        globalPercent: number;
        totalOrders: number;
        completedOrders: number;
        totalProducts: number;
        completedProducts: number;
    };
}

export const TEAM_COLOR_PALETTE: Record<
    TeamColorKey,
    { label: string; accent: string; softBg: string; border: string; badgeText: string }
> = {
    azul: {
        label: 'Equipo Azul',
        accent: '#0EA5E9',
        softBg: 'rgba(14, 165, 233, 0.16)',
        border: 'rgba(56, 189, 248, 0.55)',
        badgeText: '#7DD3FC',
    },
    verde: {
        label: 'Equipo Verde',
        accent: '#10B981',
        softBg: 'rgba(16, 185, 129, 0.16)',
        border: 'rgba(52, 211, 153, 0.55)',
        badgeText: '#6EE7B7',
    },
    naranja: {
        label: 'Equipo Naranja',
        accent: '#F97316',
        softBg: 'rgba(249, 115, 22, 0.16)',
        border: 'rgba(251, 146, 60, 0.55)',
        badgeText: '#FDBA74',
    },
    morado: {
        label: 'Equipo Morado',
        accent: '#A855F7',
        softBg: 'rgba(168, 85, 247, 0.16)',
        border: 'rgba(192, 132, 252, 0.55)',
        badgeText: '#E9D5FF',
    },
    cian: {
        label: 'Equipo Cian',
        accent: '#06B6D4',
        softBg: 'rgba(6, 182, 212, 0.16)',
        border: 'rgba(34, 211, 238, 0.55)',
        badgeText: '#67E8F9',
    },
    rosa: {
        label: 'Equipo Rosa',
        accent: '#EC4899',
        softBg: 'rgba(236, 72, 153, 0.16)',
        border: 'rgba(244, 114, 182, 0.55)',
        badgeText: '#F9A8D4',
    },
};

export const TEAM_COLOR_ORDER: TeamColorKey[] = ['azul', 'verde', 'naranja', 'morado', 'cian', 'rosa'];

export const ALL_CANONICAL_CELLS: string[] = [...OPERATIONAL_CELLS, FALLBACK_CELL];

export const DEFAULT_PICKING_TEAM_CONFIG: PickingCellTeamConfig = {
    version: 1,
    teams: [
        {
            colorKey: 'azul',
            label: 'Equipo Azul',
            primaryCells: ['ALISTAMIENTO AGUACATES', 'ALISTAMIENTO BATAVIA'],
            supportCells: [],
        },
        {
            colorKey: 'verde',
            label: 'Equipo Verde',
            primaryCells: ['ALISTAMIENTO VERDURAS', 'ALISTAMIENTO HORTALIZAS'],
            supportCells: [],
        },
        {
            colorKey: 'naranja',
            label: 'Equipo Naranja',
            primaryCells: ['ALISTAMIENTO FRUTAS DE ALTA DEMANDA', 'ALISTAMIENTO FRESAS Y MORAS', 'ALISTAMIENTO FRUTAS DE BAJA DEMANDA'],
            supportCells: [],
        },
        {
            colorKey: 'morado',
            label: 'Equipo Morado',
            primaryCells: ['ALISTAMIENTO PAPAS Y TUBERCULOS', 'ALISTAMIENTO PLATANOS', 'ALISTAMIENTO TOMATES'],
            supportCells: [],
        },
        {
            colorKey: 'cian',
            label: 'Equipo Cian',
            primaryCells: ['ALISTAMIENTO PROCESADOS', 'ALISTAMIENTO LACTEOS Y REFRIGERADOS'],
            supportCells: [],
        },
        {
            colorKey: 'rosa',
            label: 'Equipo Rosa',
            primaryCells: ['ALISTAMIENTO ABARROTES Y FRUTOS SECOS'],
            supportCells: [],
        },
    ],
    updatedAt: '2026-12-07T00:00:00-05:00',
};

export function parsePickingCellTeamConfig(raw?: string | null): PickingCellTeamConfig {
    if (!raw) return DEFAULT_PICKING_TEAM_CONFIG;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.teams)) return DEFAULT_PICKING_TEAM_CONFIG;
        const byColor = new Map<TeamColorKey, PickingColorTeam>();
        for (const t of parsed.teams) {
            if (t && TEAM_COLOR_ORDER.includes(t.colorKey)) {
                byColor.set(t.colorKey, {
                    colorKey: t.colorKey,
                    label: String(t.label || TEAM_COLOR_PALETTE[t.colorKey as TeamColorKey].label),
                    primaryCells: Array.isArray(t.primaryCells) ? t.primaryCells.map(String) : [],
                    supportCells: Array.isArray(t.supportCells) ? t.supportCells.map(String) : [],
                });
            }
        }
        const teams = TEAM_COLOR_ORDER.map((colorKey) => {
            return (
                byColor.get(colorKey) || {
                    colorKey,
                    label: TEAM_COLOR_PALETTE[colorKey].label,
                    primaryCells: [],
                    supportCells: [],
                }
            );
        });
        return {
            version: 1,
            teams,
            updatedAt: String(parsed.updatedAt || new Date().toISOString()),
            updatedBy: parsed.updatedBy ? String(parsed.updatedBy) : undefined,
        };
    } catch {
        return DEFAULT_PICKING_TEAM_CONFIG;
    }
}

/**
 * Normaliza 'HH:mm:ss' o 'H:mm' a 'HH:mm' estricto para parseBogotaDepartureMs.
 */
export function normalizeTimeHHMM(raw?: string | null): string {
    const clean = (raw || '').trim();
    const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return '';
    const hh = match[1].padStart(2, '0');
    const mm = match[2];
    return `${hh}:${mm}`;
}

/**
 * Parsea hora de salida 'HH:mm' (o 'HH:mm:ss') en zona America/Bogota (-05:00) contra targetOpDate 'YYYY-MM-DD'.
 */
export function parseBogotaDepartureMs(targetOpDate: string, hhmm?: string | null): number | null {
    const cleanDate = (targetOpDate || '').trim();
    const cleanTime = normalizeTimeHHMM(hhmm);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return null;
    if (!/^\d{2}:\d{2}$/.test(cleanTime)) return null;
    const ms = new Date(`${cleanDate}T${cleanTime}:00-05:00`).getTime();
    return Number.isNaN(ms) ? null : ms;
}

/**
 * Construye el mapa compartido `order_id -> camión` usado tanto por Cockpit Tablet como por Tableros TV.
 * Si un pedido tiene múltiples paradas, gana la ruta con `fleet_start_time` más temprano (y luego menor `sequence_number`).
 */
export function buildOrderToTruckMap(
    routeStops: any[],
    fleet: any[],
    targetOpDate?: string
): Map<string, OrderTruckAssignment> {
    const plateToDriver = new Map<string, string>();
    (fleet || []).forEach((f: any) => {
        if (f?.plate && f?.collaborators?.contact_name) {
            const parts = String(f.collaborators.contact_name).split(' ').filter(Boolean);
            const shortName = parts.length >= 3 ? `${parts[0]} ${parts[2]}` : parts[0];
            if (shortName) plateToDriver.set(String(f.plate), shortName);
        }
    });

    const nextOrderToTruck = new Map<string, OrderTruckAssignment>();
    (routeStops || []).forEach((stop: any) => {
        const orderId = stop?.order_id;
        const routeObj = Array.isArray(stop?.routes) ? stop.routes[0] : stop?.routes;
        if (!orderId || !routeObj?.vehicle_plate) return;

        const routeId = routeObj?.id ? String(routeObj.id) : null;
        const plate = String(routeObj.vehicle_plate);
        const driverName = plateToDriver.get(plate);
        const truckKey = driverName ? `${plate} (${driverName})` : plate;
        const snap = routeObj.logic_parameters_snapshot;
        const rawTime = String(snap?.fleet_start_time || snap?.routeStartTimes?.[plate] || '');
        const departureTime = normalizeTimeHHMM(rawTime) || rawTime;
        const departureMs = targetOpDate ? parseBogotaDepartureMs(targetOpDate, departureTime) : null;
        const seqNum = typeof stop.sequence_number === 'number' ? stop.sequence_number : Number(stop.sequence_number ?? 9999);
        const sequenceNumber = Number.isFinite(seqNum) ? seqNum : 9999;

        const prev = nextOrderToTruck.get(orderId);
        if (!prev) {
            nextOrderToTruck.set(orderId, { routeId, truckKey, departureTime, sequenceNumber, departureMs });
            return;
        }

        const prevMs = prev.departureMs ?? Number.MAX_SAFE_INTEGER;
        const candMs = departureMs ?? Number.MAX_SAFE_INTEGER;
        if (candMs < prevMs || (candMs === prevMs && sequenceNumber < (prev.sequenceNumber ?? 9999))) {
            nextOrderToTruck.set(orderId, { routeId, truckKey, departureTime, sequenceNumber, departureMs });
        }
    });

    return nextOrderToTruck;
}

/**
 * Determina si en America/Bogota es turno nocturno (18:00 a 06:29).
 */
export function isBogotaNightShift(nowMs: number = Date.now()): boolean {
    const bogota = new Date(nowMs - 5 * 60 * 60 * 1000);
    const totalMinutes = bogota.getUTCHours() * 60 + bogota.getUTCMinutes();
    return totalMinutes >= 18 * 60 || totalMinutes < 6 * 60 + 30;
}

function getOrderShortClientName(order: RawPickingOrder): { companyName: string; shortName: string } {
    const p = order.profiles;
    const raw = p
        ? p.role === 'b2b_client'
            ? p.company_name || 'Sin Razón Social'
            : p.contact_name || p.company_name || 'Cliente B2C'
        : 'Cliente';
    const shortName = raw.toUpperCase().replace('RESTAURANTE', '').replace('CORPORACION', '').trim();
    return { companyName: raw, shortName: shortName || raw.toUpperCase() };
}

export function computePickingBoardSnapshot(params: {
    targetOpDate: string;
    orders: RawPickingOrder[];
    products: RawPickingProduct[];
    orderToTruck: Map<string, OrderTruckAssignment>;
    teamConfig: PickingCellTeamConfig;
    shortagesByProduct?: Record<string, ActiveShortageInfo>;
    familyCatalog?: FamilyCatalogProduct[];
    stockMap?: Record<string, number>;
    purchases?: PlainPurchaseForStage[];
    dispatchesById?: Record<string, PlainDispatchForStage>;
}): PickingBoardSnapshot {
    const {
        targetOpDate,
        orders,
        products,
        orderToTruck,
        teamConfig,
        shortagesByProduct = {},
        familyCatalog = [],
        stockMap = {},
        purchases = [],
        dispatchesById = {},
    } = params;
    const activeOrders = orders.filter((o) => o.order_items && o.order_items.length > 0);
    const productByIdEarly = new Map<string, RawPickingProduct>();
    for (const prod of products) productByIdEarly.set(prod.id, prod);

    // 1. Matriz O(N) + acumulados por orden y por producto en una sola pasada
    const matrix: Record<string, Record<string, CellData>> = {};
    const orderAgg = new Map<
        string,
        { ordered: number; picked: number; cappedPicked: number; hasRejection: boolean; hasWarning: boolean }
    >();
    const prodAgg = new Map<
        string,
        { ordered: number; picked: number; cappedPicked: number; hasRejection: boolean; hasWarning: boolean }
    >();

    for (let i = 0; i < activeOrders.length; i++) {
        const order = activeOrders[i];
        const items = order.order_items || [];
        let oOrd = 0;
        let oPick = 0;
        let oCap = 0;
        let oRej = false;
        let oWarn = false;

        for (let j = 0; j < items.length; j++) {
            const item = items[j];
            const rawQty = Number(item.quantity) || 0;
            const rawPicked = Number(item.picked_quantity) || 0;
            const prodMeta = productByIdEarly.get(item.product_id);
            let qty = rawQty;
            let picked = rawPicked;
            if (prodMeta?.unit_of_measure && item.unit && item.unit !== prodMeta.unit_of_measure) {
                const conv = resolveCanonicalConversion({
                    rawName: prodMeta.name,
                    rawDocumentUnit: item.unit,
                    currentUnit: item.unit,
                    quantity: rawQty,
                    product: {
                        id: prodMeta.id,
                        name: prodMeta.name,
                        unit_of_measure: prodMeta.unit_of_measure,
                    },
                });
                if (conv.factor && conv.factor > 0 && conv.factor !== 1) {
                    qty = conv.billingQty;
                    picked = Number((rawPicked * conv.factor).toFixed(3));
                }
            }
            const rejected = item.quality_status === 'red';
            const warning = item.quality_status === 'yellow';

            if (!matrix[item.product_id]) matrix[item.product_id] = {};
            const prev = matrix[item.product_id][order.id] || {
                ordered: 0,
                picked: 0,
                hasRejection: false,
                hasWarning: false,
                items: [],
            };
            const nextCell: CellData = {
                ordered: prev.ordered + qty,
                picked: prev.picked + picked,
                hasRejection: prev.hasRejection || rejected,
                hasWarning: prev.hasWarning || warning,
                items: [...prev.items, { id: item.id, ordered: qty, picked, quality_status: item.quality_status }],
            };
            matrix[item.product_id][order.id] = nextCell;

            oOrd += qty;
            oPick += picked;
            if (rejected) oRej = true;
            if (warning) oWarn = true;

            const pPrev = prodAgg.get(item.product_id) || {
                ordered: 0,
                picked: 0,
                cappedPicked: 0,
                hasRejection: false,
                hasWarning: false,
            };
            pPrev.ordered += qty;
            pPrev.picked += picked;
            if (rejected) pPrev.hasRejection = true;
            if (warning) pPrev.hasWarning = true;
            prodAgg.set(item.product_id, pPrev);
        }

        // Recalcular cappedPicked por celda para el pedido (ítems rechazados en 'red' cuentan como atendidos)
        const orderCells = Object.values(matrix);
        for (let k = 0; k < orderCells.length; k++) {
            const c = orderCells[k][order.id];
            if (c) oCap += c.hasRejection ? c.ordered : Math.min(c.ordered, c.picked);
        }

        orderAgg.set(order.id, { ordered: oOrd, picked: oPick, cappedPicked: oCap, hasRejection: oRej, hasWarning: oWarn });
    }

    // Recalcular cappedPicked por producto y totales globales en O(celdas)
    let globalOrdered = 0;
    let globalPicked = 0;
    let globalCapped = 0;
    let globalCompletedUnits = 0;
    let globalPartialUnits = 0;

    for (const [prodId, row] of Object.entries(matrix)) {
        let pCap = 0;
        for (const cell of Object.values(row)) {
            globalOrdered += cell.ordered;
            globalPicked += cell.picked;
            const capped = cell.hasRejection ? cell.ordered : Math.min(cell.ordered, cell.picked);
            pCap += capped;
            globalCapped += capped;
            if (cell.ordered > 0) {
                if (cell.hasRejection || cell.picked >= cell.ordered) globalCompletedUnits += cell.ordered;
                else globalPartialUnits += cell.picked;
            }
        }
        const pa = prodAgg.get(prodId);
        if (pa) pa.cappedPicked = pCap;
    }

    // 2. Construir columnas de clientes y agrupar camiones por hora de salida
    const clients: PickingClientColumn[] = activeOrders.map((order) => {
        const routeInfo = orderToTruck.get(order.id);
        const truckKey = routeInfo?.truckKey || UNASSIGNED_TRUCK_KEY;
        const departureTime = routeInfo?.departureTime || '';
        const departureMs = parseBogotaDepartureMs(targetOpDate, departureTime);
        const { companyName, shortName } = getOrderShortClientName(order);
        const agg = orderAgg.get(order.id) || {
            ordered: 0,
            picked: 0,
            cappedPicked: 0,
            hasRejection: false,
            hasWarning: false,
        };
        const percent = agg.ordered > 0 ? Math.min(100, Math.floor((agg.cappedPicked / agg.ordered) * 100)) : 0;
        const isComplete = agg.ordered > 0 && agg.cappedPicked >= agg.ordered;
        return {
            id: order.id,
            companyName,
            shortName,
            orderShort: order.sequence_id ? `#${order.sequence_id}` : `#${order.id.slice(0, 4)}`,
            truckKey,
            warehouseSpaces: order.warehouse_spaces || [],
            spaceLabel: getOrderSpaceDisplayLabel(order as any, activeOrders as any),
            cratesCount: order.crates_count || 1,
            departureTime,
            departureMs,
            orderedQty: agg.ordered,
            pickedQty: agg.picked,
            percent,
            isComplete,
            hasRejection: agg.hasRejection,
            hasWarning: agg.hasWarning,
        };
    });

    // Orden estricto de clientes: camiones incompletos primero, luego hora de salida ascendente, luego puesto
    const truckMetaMap = new Map<
        string,
        {
            departureTime: string;
            departureMs: number | null;
            clients: PickingClientColumn[];
            orderedQty: number;
            pickedQty: number;
            cappedQty: number;
            hasRejection: boolean;
            hasWarning: boolean;
        }
    >();

    for (const c of clients) {
        const existing = truckMetaMap.get(c.truckKey) || {
            departureTime: c.departureTime,
            departureMs: c.departureMs,
            clients: [],
            orderedQty: 0,
            pickedQty: 0,
            cappedQty: 0,
            hasRejection: false,
            hasWarning: false,
        };
        existing.clients.push(c);
        existing.orderedQty += c.orderedQty;
        existing.pickedQty += c.pickedQty;
        existing.cappedQty += orderAgg.get(c.id)?.cappedPicked || 0;
        if (c.hasRejection) existing.hasRejection = true;
        if (c.hasWarning) existing.hasWarning = true;
        if (!existing.departureTime && c.departureTime) {
            existing.departureTime = c.departureTime;
            existing.departureMs = c.departureMs;
        }
        truckMetaMap.set(c.truckKey, existing);
    }

    const trucks: TruckSummary[] = Array.from(truckMetaMap.entries())
        .map(([truckKey, m]) => {
            const sortedClients = [...m.clients].sort((a, b) => {
                const spaceA = a.warehouseSpaces[0] ?? 999;
                const spaceB = b.warehouseSpaces[0] ?? 999;
                if (spaceA !== spaceB) return spaceA - spaceB;
                return a.companyName.localeCompare(b.companyName);
            });
            const completedClients = sortedClients.filter((c) => c.isComplete).length;
            const percent = m.orderedQty > 0 ? Math.min(100, Math.floor((m.cappedQty / m.orderedQty) * 100)) : 0;
            const isComplete = sortedClients.length > 0 && completedClients === sortedClients.length;
            return {
                truckKey,
                departureTime: m.departureTime,
                departureMs: m.departureMs,
                clients: sortedClients,
                totalClients: sortedClients.length,
                completedClients,
                pendingClients: sortedClients.length - completedClients,
                orderedQty: m.orderedQty,
                pickedQty: m.pickedQty,
                percent,
                isComplete,
                hasRejection: m.hasRejection,
                hasWarning: m.hasWarning,
            };
        })
        .sort((a, b) => {
            if (a.isComplete !== b.isComplete) return a.isComplete ? 1 : -1;
            const aUnassigned = a.truckKey === UNASSIGNED_TRUCK_KEY;
            const bUnassigned = b.truckKey === UNASSIGNED_TRUCK_KEY;
            if (aUnassigned !== bUnassigned) return aUnassigned ? 1 : -1;
            const tA = a.departureMs ?? Number.MAX_SAFE_INTEGER;
            const tB = b.departureMs ?? Number.MAX_SAFE_INTEGER;
            if (tA !== tB) return tA - tB;
            return a.truckKey.localeCompare(b.truckKey);
        });

    const orderedClients = trucks.flatMap((t) => t.clients);

    // 3. Mapear células -> equipos por color (primario y apoyos)
    const cellToPrimaryColor = new Map<string, TeamColorKey>();
    const cellToSupportColors = new Map<string, TeamColorKey[]>();
    for (const team of teamConfig.teams) {
        for (const cName of team.primaryCells) {
            if (!cellToPrimaryColor.has(cName)) cellToPrimaryColor.set(cName, team.colorKey);
        }
        for (const sName of team.supportCells) {
            const arr = cellToSupportColors.get(sName) || [];
            if (!arr.includes(team.colorKey)) arr.push(team.colorKey);
            cellToSupportColors.set(sName, arr);
        }
    }

    // 4. Agrupar productos por célula canónica + detectar quiebres reales de stock (con conservación de masa padre-hijo y tránsito)
    const cellProdMap = new Map<string, CellProductRow[]>();
    const negativeStocks: NegativeStockItem[] = [];
    const stockShortages: StockShortageItem[] = [];
    const productById = new Map<string, RawPickingProduct>();

    const familyCatalogMap = new Map<string, FamilyHierarchyProduct>();
    for (const fc of familyCatalog) {
        if (fc?.id) familyCatalogMap.set(fc.id, fc);
    }
    for (const p of products) {
        if (p?.id && !familyCatalogMap.has(p.id)) {
            familyCatalogMap.set(p.id, p);
        }
    }

    const familyPendingMap = new Map<string, number>();
    for (const prod of products) {
        const pa = prodAgg.get(prod.id);
        if (!pa || pa.ordered <= 0) continue;
        const pendingQty = Math.max(0, pa.ordered - pa.cappedPicked);
        const resolved = resolveFamilyRoot(prod.id, familyCatalogMap);
        const conv = convertQtyToFamilyRoot(pendingQty, prod, resolved.rootProduct);
        const famRootId = conv.blocked ? prod.id : resolved.rootId;
        familyPendingMap.set(famRootId, (familyPendingMap.get(famRootId) || 0) + conv.qty);
    }

    for (const prod of products) {
        productById.set(prod.id, prod);
        const pa = prodAgg.get(prod.id);
        if (!pa || pa.ordered <= 0) continue;

        const cellName = normalizeOperationalCell(prod.buying_team, prod.category);
        const pendingQty = Math.max(0, pa.ordered - pa.cappedPicked);
        const currentStock = Number(prod.current_stock) || 0;
        const famSummary =
            familyCatalog.length > 0
                ? resolveFamilyStockSummary({
                      product: {
                          id: prod.id,
                          name: prod.name,
                          accounting_id: prod.accounting_id,
                          parent_id: prod.parent_id,
                          unit_of_measure: prod.unit_of_measure,
                          weight_kg: prod.weight_kg,
                          web_conversion_factor: prod.web_conversion_factor,
                      },
                      allFamilyProducts: familyCatalog,
                      stockMap,
                  })
                : null;
        const resolvedProd = resolveFamilyRoot(prod.id, familyCatalogMap);
        const famRootId = resolvedProd.rootId;
        const familyStock = famSummary ? Number(famSummary.familyStock || 0) : currentStock;
        const familyPendingQty = familyPendingMap.get(famRootId) ?? pendingQty;
        const isFamilyShortage = famSummary != null && familyStock < familyPendingQty;
        const effectiveStock = currentStock > 0 ? currentStock : familyStock;
        const isComplete = pa.cappedPicked >= pa.ordered;
        const isOutOfStock = effectiveStock <= 0;
        const hasOwnOrFamilyDeficit =
            currentStock <= 0
                ? isOutOfStock || isFamilyShortage || effectiveStock < pendingQty
                : currentStock < pendingQty || isFamilyShortage;
        const plazaInfo = shortagesByProduct[prod.id];
        const isPlazaShortage = Boolean(plazaInfo);

        let stageRes =
            !isComplete && (hasOwnOrFamilyDeficit || isPlazaShortage)
                ? classifySupplyStage({
                      productId: prod.id,
                      plazaShortage: plazaInfo ?? null,
                      purchases,
                      dispatchesById,
                      tasks: [],
                  })
                : null;
        if (stageRes?.stage === 'SIN_COMPRAR' && prod.parent_id) {
            const parentStage = classifySupplyStage({
                productId: prod.parent_id,
                plazaShortage: null,
                purchases,
                dispatchesById,
                tasks: [],
            });
            if (parentStage.stage !== 'SIN_COMPRAR') {
                stageRes = parentStage;
            }
        }

        const isTransitStage =
            stageRes?.stage === 'EN_MUELLE' ||
            stageRes?.stage === 'EN_RUTA' ||
            stageRes?.stage === 'SIN_RECOGER';
        const transitLabel =
            stageRes?.stage === 'EN_MUELLE'
                ? 'EN MUELLE'
                : stageRes?.stage === 'EN_RUTA'
                  ? 'EN RUTA'
                  : stageRes?.stage === 'SIN_RECOGER'
                    ? 'COMPRADO'
                    : null;

        let andonStatus: FidsAndonStatus = 'STOCK_OK';
        if (isComplete) {
            andonStatus = 'COMPLETO';
        } else if (pa.hasRejection) {
            andonStatus = 'RECHAZO_CALIDAD';
        } else if (isPlazaShortage) {
            andonStatus = 'ESCASO_EN_PLAZA';
        } else if (hasOwnOrFamilyDeficit && isTransitStage) {
            andonStatus = 'EN_TRANSITO';
        } else if (hasOwnOrFamilyDeficit) {
            andonStatus = isOutOfStock ? 'SIN_STOCK' : 'DEFICIT';
        } else if (currentStock <= 0 && familyStock > 0) {
            andonStatus = 'RESPALDO_FAMILIA';
        }

        const isNegativeStock = currentStock < 0;
        const isShortage = !isComplete && hasOwnOrFamilyDeficit && andonStatus !== 'EN_TRANSITO';

        if (isNegativeStock) {
            negativeStocks.push({
                productId: prod.id,
                accountingId: prod.accounting_id ?? null,
                name: prod.name,
                cellName,
                unit: prod.unit_of_measure || 'Kg',
                currentStock,
                pendingDemand: pendingQty,
                andonStatus,
                transitLabel,
                isComplete,
            });
        }

        if (isShortage) {
            stockShortages.push({
                productId: prod.id,
                name: prod.name,
                cellName,
                unit: prod.unit_of_measure || 'Kg',
                currentStock,
                pendingDemand: pendingQty,
                deficit: Math.max(0, pendingQty - Math.max(0, currentStock)),
            });
        }

        const list = cellProdMap.get(cellName) || [];
        list.push({
            product: prod,
            cellName,
            orderedQty: pa.ordered,
            pickedQty: pa.picked,
            pendingQty,
            currentStock,
            familyStock,
            familyPendingQty,
            isFamilyShortage,
            supplyStage: stageRes?.stage ?? null,
            transitLabel,
            andonStatus,
            isNegativeStock,
            isOutOfStock,
            isShortage,
            isPlazaShortage,
            plazaShortageReason: plazaInfo?.reason,
            isComplete,
            hasRejection: pa.hasRejection,
            hasWarning: pa.hasWarning,
        });
        cellProdMap.set(cellName, list);
    }

    // Calcular urgencia de camión por célula para desempate de relevos
    const cellEarliestTruckMs = new Map<string, number>();
    for (const truck of trucks) {
        if (truck.isComplete || truck.departureMs == null) continue;
        for (const c of truck.clients) {
            if (c.isComplete) continue;
            for (const [prodId, row] of Object.entries(matrix)) {
                const cell = row[c.id];
                if (!cell || cell.hasRejection || cell.picked >= cell.ordered) continue;
                const prod = productById.get(prodId);
                if (!prod) continue;
                const cName = normalizeOperationalCell(prod.buying_team, prod.category);
                const prev = cellEarliestTruckMs.get(cName);
                if (prev == null || truck.departureMs < prev) {
                    cellEarliestTruckMs.set(cName, truck.departureMs);
                }
            }
        }
    }

    const cells: CellSummary[] = Array.from(cellProdMap.entries())
        .map(([cellName, prodRows]) => {
            const sortedProds = [...prodRows].sort((a, b) => {
                if (a.isComplete !== b.isComplete) return a.isComplete ? 1 : -1;
                return a.product.name.localeCompare(b.product.name);
            });
            let ord = 0;
            let pick = 0;
            let pend = 0;
            let rej = false;
            let warn = false;
            for (const r of sortedProds) {
                ord += r.orderedQty;
                pick += r.isComplete ? r.orderedQty : Math.min(r.orderedQty, r.pickedQty);
                pend += r.pendingQty;
                if (r.hasRejection) rej = true;
                if (r.hasWarning) warn = true;
            }
            const percent = ord > 0 ? Math.min(100, Math.floor((pick / ord) * 100)) : 0;
            const primaryTeamColor = cellToPrimaryColor.get(cellName) || null;
            const supportTeamColors = cellToSupportColors.get(cellName) || [];
            return {
                cellName,
                primaryTeamColor,
                supportTeamColors,
                isUnassigned: primaryTeamColor === null,
                products: sortedProds,
                orderedQty: ord,
                pickedQty: pick,
                pendingQty: pend,
                percent,
                isComplete: ord > 0 && pick >= ord,
                hasRejection: rej,
                hasWarning: warn,
                earliestDepartureMs: cellEarliestTruckMs.get(cellName) ?? null,
            };
        })
        .sort((a, b) => {
            if (a.isComplete !== b.isComplete) return a.isComplete ? 1 : -1;
            return a.cellName.localeCompare(b.cellName);
        });

    const cellByName = new Map(cells.map((c) => [c.cellName, c]));

    // 5. Consolidar Equipos por Color (1 Color -> N Células) y Relevo Dinámico
    const colorTeams: ColorTeamSummary[] = teamConfig.teams.map((t) => {
        const activePrimaryCells = t.primaryCells.filter((cn) => cellByName.has(cn));
        let ord = 0;
        let pick = 0;
        for (const cn of activePrimaryCells) {
            const cs = cellByName.get(cn)!;
            ord += cs.orderedQty;
            pick += cs.pickedQty;
        }
        const percent = ord > 0 ? Math.min(100, Math.floor((pick / ord) * 100)) : 0;
        const status: ColorTeamSummary['status'] =
            activePrimaryCells.length === 0 ? 'IDLE' : percent >= 100 ? 'FREE_FOR_RELAY' : 'ACTIVE';

        return {
            colorKey: t.colorKey,
            label: t.label,
            primaryCells: t.primaryCells,
            supportCells: t.supportCells,
            activePrimaryCells,
            orderedQty: ord,
            pickedQty: pick,
            percent,
            status,
        };
    });

    const pendingCellsForRelay = cells
        .filter((c) => !c.isComplete && c.orderedQty > 0)
        .sort((a, b) => {
            if (a.percent !== b.percent) return a.percent - b.percent;
            if (a.pendingQty !== b.pendingQty) return b.pendingQty - a.pendingQty;
            const dA = a.earliestDepartureMs ?? Number.MAX_SAFE_INTEGER;
            const dB = b.earliestDepartureMs ?? Number.MAX_SAFE_INTEGER;
            return dA - dB;
        });

    const relayRecommendations: RelayRecommendation[] = [];
    for (const team of colorTeams) {
        if (team.status !== 'FREE_FOR_RELAY') continue;
        // Sugerir la célula pendiente más atrasada que este equipo aún no esté apoyando
        const candidate = pendingCellsForRelay.find((c) => !team.supportCells.includes(c.cellName));
        if (candidate) {
            relayRecommendations.push({
                freeTeamColor: team.colorKey,
                freeTeamLabel: team.label,
                targetCell: candidate.cellName,
                targetCellPercent: candidate.percent,
                targetCellPendingQty: candidate.pendingQty,
                targetTeamColor: candidate.primaryTeamColor,
            });
        }
    }

    // 6. Alertas de calidad activas (sin duplicar por iteración)
    const qualityAlerts: QualityAlertItem[] = [];
    const clientById = new Map(orderedClients.map((c) => [c.id, c]));
    for (const [prodId, row] of Object.entries(matrix)) {
        const prod = productById.get(prodId);
        if (!prod) continue;
        for (const [orderId, cell] of Object.entries(row)) {
            if (!cell.hasRejection && !cell.hasWarning) continue;
            const client = clientById.get(orderId);
            if (!client) continue;
            qualityAlerts.push({
                productId: prodId,
                productName: prod.name,
                orderId,
                clientName: client.shortName,
                spaceLabel: client.spaceLabel,
                truckKey: client.truckKey,
                severity: cell.hasRejection ? 'red' : 'yellow',
            });
        }
    }

    negativeStocks.sort((a, b) => a.currentStock - b.currentStock);
    stockShortages.sort((a, b) => b.deficit - a.deficit);
    qualityAlerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'red' ? -1 : 1));

    const globalPercent = globalOrdered > 0 ? Math.min(100, Math.round((globalCapped / globalOrdered) * 100)) : 0;
    const percentComplete = globalOrdered > 0 ? Math.min(100, Math.round((globalCompletedUnits / globalOrdered) * 100)) : 0;
    const percentPartial =
        globalOrdered > 0 ? Math.min(100 - percentComplete, Math.round((globalPartialUnits / globalOrdered) * 100)) : 0;

    return {
        targetOpDate,
        matrix,
        clients: orderedClients,
        trucks,
        cells,
        colorTeams,
        relayRecommendations,
        negativeStocks,
        stockShortages,
        qualityAlerts,
        globalStats: {
            orderedQty: globalOrdered,
            pickedQty: globalPicked,
            completedQty: globalCompletedUnits,
            partialQty: globalPartialUnits,
            percentComplete,
            percentPartial,
            globalPercent,
            totalOrders: orderedClients.length,
            completedOrders: orderedClients.filter((c) => c.isComplete).length,
            totalProducts: cells.reduce((acc, c) => acc + c.products.length, 0),
            completedProducts: cells.reduce((acc, c) => acc + c.products.filter((p) => p.isComplete).length, 0),
        },
    };
}

export interface CockpitTruckGroup<T> {
    truckKey: string;
    items: T[];
}

/**
 * Agrupa ítems de cockpit por truckKey respetando el orden determinístico de boardSnap.trucks
 * (incompletos primero, asignados antes que SIN ASIGNAR, departureMs). Omite grupos vacíos.
 */
export function groupCockpitItemsByTruck<T extends { truckKey: string }>(
    items: T[],
    truckOrder: string[]
): CockpitTruckGroup<T>[] {
    if (items.length === 0) return [];
    const byTruck = new Map<string, T[]>();
    for (const item of items) {
        const key = item.truckKey || UNASSIGNED_TRUCK_KEY;
        const list = byTruck.get(key);
        if (list) list.push(item);
        else byTruck.set(key, [item]);
    }

    const orderIndex = new Map<string, number>();
    truckOrder.forEach((tk, idx) => {
        if (!orderIndex.has(tk)) orderIndex.set(tk, idx);
    });

    const sortedKeys = Array.from(byTruck.keys()).sort((a, b) => {
        const aUn = a === UNASSIGNED_TRUCK_KEY;
        const bUn = b === UNASSIGNED_TRUCK_KEY;
        if (aUn !== bUn) return aUn ? 1 : -1;
        const idxA = orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER;
        const idxB = orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER;
        if (idxA !== idxB) return idxA - idxB;
        return a.localeCompare(b);
    });

    return sortedKeys.map((truckKey) => ({
        truckKey,
        items: byTruck.get(truckKey)!,
    }));
}
