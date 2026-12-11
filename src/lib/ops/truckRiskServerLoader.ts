import { createAdminClient } from '@/lib/supabase';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { addBogotaDays, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { getOperationalTargetDate, normalizeOperationalCell } from '@/lib/ops/operationalCells';
import {
    buildOrderToTruckMap,
    UNASSIGNED_TRUCK_KEY,
    type OrderTruckAssignment,
} from '@/lib/ops/pickingBoardEngine';
import { resolveFamilyStockSummary, type FamilyCatalogProduct } from '@/lib/inventory/familyStockResolver';
import { fetchActiveShortagesByDate } from '@/lib/ops/shortageAlertHelper';
import {
    classifySupplyStage,
    computeTruckRisks,
    type PlainDispatchForStage,
    type PlainProcurementTaskForStage,
    type PlainPurchaseForStage,
    type TruckRiskItemInput,
    type TruckRiskReport,
} from '@/lib/ops/truckRiskEngine';

export interface ServerTruckRiskEvaluation {
    operationalDate: string;
    report: TruckRiskReport;
}

/**
 * Loader server-side compartido que alimenta `computeTruckRisks` con datos vivos de Supabase
 * usando `createAdminClient()` en `America/Bogota`, sin llamadas HTTP circulares.
 */
export async function loadServerTruckRiskReport(
    operationalDateInput?: string | null
): Promise<ServerTruckRiskEvaluation> {
    const operationalDate =
        operationalDateInput && /^\d{4}-\d{2}-\d{2}$/.test(operationalDateInput)
            ? operationalDateInput
            : getOperationalTargetDate(20);

    const admin = createAdminClient();

    const { data: ordersData, error: ordersError } = await admin
        .from('orders')
        .select(
            `
            id,
            status,
            delivery_date,
            order_items (
                id,
                product_id,
                quantity,
                picked_quantity,
                picked_at,
                quality_status,
                unit,
                products (
                    id,
                    name,
                    accounting_id,
                    parent_id,
                    category,
                    buying_team,
                    unit_of_measure
                )
            )
        `
        )
        .eq('delivery_date', operationalDate)
        .in('status', [...PICKING_PIPELINE_STATUSES]);

    if (ordersError) {
        throw new Error(`Error cargando pedidos para evaluación Andon: ${ordersError.message}`);
    }

    const ordersList = (ordersData || []) as any[];
    if (ordersList.length === 0) {
        return {
            operationalDate,
            report: computeTruckRisks({ items: [], nowMs: Date.now() }),
        };
    }

    const orderIds = ordersList.map((o) => o.id).filter(Boolean);
    const productIdsSet = new Set<string>();
    ordersList.forEach((o) => {
        (o.order_items || []).forEach((it: any) => {
            if (it?.product_id) productIdsSet.add(it.product_id);
        });
    });

    const [
        routeStopsRes,
        fleetRes,
        stocksRes,
        familyCatalogRes,
        purchasesRes,
        dispatchesRes,
        tasksRes,
        operatorsRes,
        shortagesMap,
    ] = await Promise.all([
        orderIds.length > 0
            ? admin
                  .from('route_stops')
                  .select('order_id, sequence_number, routes(id, vehicle_plate, logic_parameters_snapshot)')
                  .in('order_id', orderIds)
            : Promise.resolve({ data: [], error: null }),
        admin.from('fleet_vehicles').select('plate, collaborators:driver_id(contact_name)'),
        admin.from('inventory_stocks').select('product_id, quantity').eq('status', 'available'),
        admin
            .from('products')
            .select('id, name, accounting_id, parent_id, unit_of_measure')
            .eq('is_active', true),
        productIdsSet.size > 0
            ? admin
                  .from('purchases')
                  .select('id, product_id, status, pickup_dispatch_id, voided_at, notes')
                  .in('product_id', Array.from(productIdsSet))
                  .is('voided_at', null)
                  .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'receiving'])
                  .gte('created_at', getBogotaDayRangeUtcIso(addBogotaDays(operationalDate, -1)).startUtcIso)
            : Promise.resolve({ data: [], error: null }),
        admin
            .from('pickup_dispatches')
            .select('id, status, assigned_to')
            .in('status', ['assigned', 'accepted', 'delivered_awaiting_reception'])
            .gte('assigned_at', getBogotaDayRangeUtcIso(addBogotaDays(operationalDate, -1)).startUtcIso),
        productIdsSet.size > 0
            ? admin
                  .from('procurement_tasks')
                  .select('product_id, status')
                  .eq('delivery_date', operationalDate)
                  .in('product_id', Array.from(productIdsSet))
            : Promise.resolve({ data: [], error: null }),
        admin
            .from('profiles')
            .select('id, contact_name, company_name')
            .not('role', 'in', '("b2b_client","b2c_client")'),
        fetchActiveShortagesByDate(admin, operationalDate),
    ]);

    const stockMap: Record<string, number> = {};
    ((stocksRes as any)?.data || []).forEach((s: any) => {
        if (s?.product_id) {
            stockMap[s.product_id] = (stockMap[s.product_id] || 0) + Number(s.quantity || 0);
        }
    });

    const familyCatalog: FamilyCatalogProduct[] = ((familyCatalogRes as any)?.data || []) as FamilyCatalogProduct[];
    const purchasesList = ((purchasesRes as any)?.data || []) as PlainPurchaseForStage[];
    const dispatchesById: Record<string, PlainDispatchForStage> = {};
    ((dispatchesRes as any)?.data || []).forEach((d: PlainDispatchForStage) => {
        if (d?.id) dispatchesById[d.id] = d;
    });
    const tasksList = ((tasksRes as any)?.data || []) as PlainProcurementTaskForStage[];
    const operatorNamesById: Record<string, string> = {};
    ((operatorsRes as any)?.data || []).forEach((op: any) => {
        if (op?.id && (op.contact_name || op.company_name)) {
            operatorNamesById[op.id] = String(op.contact_name || op.company_name).trim();
        }
    });

    const orderToTruck: Map<string, OrderTruckAssignment> = buildOrderToTruckMap(
        (routeStopsRes as any)?.data || [],
        (fleetRes as any)?.data || [],
        operationalDate
    );

    const items: TruckRiskItemInput[] = [];
    ordersList.forEach((order) => {
        const truck = orderToTruck.get(order.id);
        const routeId = truck?.routeId ?? null;
        const truckKey = truck?.truckKey || UNASSIGNED_TRUCK_KEY;
        const departureTime = truck?.departureTime || '';
        const departureMs = truck?.departureMs ?? null;

        (order.order_items || []).forEach((item: any) => {
            const prod = Array.isArray(item.products) ? item.products[0] : item.products;
            if (!prod || !item.product_id) return;

            const cellName = normalizeOperationalCell(prod.buying_team, prod.category);
            const ownStock = Number(stockMap[item.product_id] || 0);
            const productUnit = prod.unit_of_measure || item.unit || 'Kg';
            const remisionUnit = item.unit || prod.unit_of_measure || 'Kg';

            const familySummary =
                familyCatalog.length > 0
                    ? resolveFamilyStockSummary({
                          product: {
                              id: item.product_id,
                              name: prod.name,
                              accounting_id: prod.accounting_id,
                              parent_id: prod.parent_id,
                              unit_of_measure: productUnit,
                          },
                          allFamilyProducts: familyCatalog,
                          stockMap,
                      })
                    : null;
            const familyStock = Number(familySummary?.familyStock || 0);
            const hasNoStock = ownStock <= 0 && familyStock <= 0;

            const pickedQuantity = Number(item.picked_quantity || 0);
            const quantity = Number(item.quantity || 0);
            const isComplete = pickedQuantity >= quantity || item.quality_status === 'red';
            const plazaShortage = shortagesMap[item.product_id] || null;

            const supplyStage = hasNoStock
                ? classifySupplyStage({
                      productId: item.product_id,
                      plazaShortage,
                      purchases: purchasesList,
                      dispatchesById,
                      tasks: tasksList,
                      operatorNamesById,
                  })
                : null;

            items.push({
                id: item.id,
                productId: item.product_id,
                accountingId: prod.accounting_id ?? null,
                productName: prod.name,
                quantity,
                pickedQuantity,
                pickedAt: item.picked_at || null,
                remisionUnit,
                hasNoStock,
                isComplete,
                routeId,
                truckKey,
                departureTime,
                departureMs,
                cellName,
                supplyStage,
            });
        });
    });

    return {
        operationalDate,
        report: computeTruckRisks({ items, nowMs: Date.now() }),
    };
}
