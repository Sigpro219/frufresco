import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.sandbox' });

const SANDBOX_PROJECT_ID = 'xqhjlfhjnnrmwvklppsh';
const PROD_PROJECT_ID = 'csqurhdykbalvlnpowcz';
const sbUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const sbKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (
    !sbUrl.includes(SANDBOX_PROJECT_ID) ||
    sbUrl.includes(PROD_PROJECT_ID) ||
    process.env.NEXT_PUBLIC_SANDBOX_MODE !== 'true' ||
    !sbKey
) {
    throw new Error(`[BLOQUEO SANDBOX] Triple candado fallido en ops-radiography-setup (URL=${sbUrl}, sandboxMode=${process.env.NEXT_PUBLIC_SANDBOX_MODE}).`);
}

const supabase = createClient(sbUrl, sbKey);
const isWaterfall = process.argv.includes('--waterfall');

async function closeQueuesBeforeToday(opDate) {
    const todayStartUtc = new Date(`${opDate}T00:00:00.000-05:00`).toISOString();
    const summary = {};

    const { data: oldTasks, error: otErr } = await supabase
        .from('procurement_tasks')
        .select('id')
        .lt('delivery_date', opDate);
    if (otErr) throw otErr;
    const oldTaskIds = (oldTasks || []).map((t) => t.id);
    let closedPurchases = 0;
    for (let i = 0; i < oldTaskIds.length; i += 200) {
        const { data: pRows, error: pErr } = await supabase
            .from('purchases')
            .update({ status: 'received_ok' })
            .in('task_id', oldTaskIds.slice(i, i + 200))
            .is('voided_at', null)
            .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'receiving', 'rejected'])
            .select('id');
        if (pErr) throw pErr;
        closedPurchases += pRows?.length || 0;
    }
    summary.purchasesClosed = closedPurchases;

    const { data: dRows, error: dErr } = await supabase
        .from('pickup_dispatches')
        .update({ status: 'cancelled' })
        .lt('assigned_at', todayStartUtc)
        .in('status', ['assigned', 'accepted', 'delivered_awaiting_reception'])
        .select('id');
    if (dErr) throw dErr;
    summary.dispatchesCancelled = dRows?.length || 0;

    const { data: tRows, error: tErr } = await supabase
        .from('procurement_tasks')
        .update({ status: 'completed' })
        .lt('delivery_date', opDate)
        .in('status', ['pending', 'partial'])
        .select('id');
    if (tErr) throw tErr;
    summary.tasksCompleted = tRows?.length || 0;

    const { data: oldOrders, error: oErr } = await supabase
        .from('orders')
        .select('id')
        .lt('delivery_date', opDate);
    if (oErr) throw oErr;
    const oldOrderIds = (oldOrders || []).map((o) => o.id);
    let closedRoutes = 0;
    const oldRouteIdSet = new Set();
    for (let i = 0; i < oldOrderIds.length; i += 150) {
        const { data: oldStops, error: sErr } = await supabase
            .from('route_stops')
            .select('route_id')
            .in('order_id', oldOrderIds.slice(i, i + 150));
        if (sErr) throw sErr;
        for (const s of oldStops || []) {
            if (s.route_id) oldRouteIdSet.add(s.route_id);
        }
    }
    const oldRouteIds = [...oldRouteIdSet];
    for (let i = 0; i < oldRouteIds.length; i += 150) {
        const { data: rRows, error: rErr } = await supabase
            .from('routes')
            .update({ status: 'completed' })
            .in('id', oldRouteIds.slice(i, i + 150))
            .neq('status', 'completed')
            .select('id');
        if (rErr) throw rErr;
        closedRoutes += rRows?.length || 0;
    }
    const { data: orphanRoutes, error: orErr } = await supabase
        .from('routes')
        .update({ status: 'completed' })
        .lt('created_at', todayStartUtc)
        .neq('status', 'completed')
        .select('id');
    if (orErr) throw orErr;
    summary.routesCompleted = closedRoutes + (orphanRoutes?.length || 0);

    const { data: aRows, error: aErr } = await supabase
        .from('ops_andon_alerts')
        .update({ status: 'resolved' })
        .lt('operational_date', opDate)
        .eq('status', 'active')
        .select('id');
    if (aErr) throw aErr;
    summary.andonResolved = aRows?.length || 0;

    return summary;
}

async function runWaterfallSetup(opDate) {
    const closedQueuesBeforeToday = await closeQueuesBeforeToday(opDate);

    console.log(`[sandbox:reset --waterfall] Sincronizando pedidos + cierre inventario desde BD Principal para ${opDate}...`);
    execFileSync('node', ['scripts/sync-sandbox-today.mjs', `--date=${opDate}`], { stdio: 'inherit' });

    // Verificar último cierre oficial (< opDate)
    const { data: closingRow, error: clErr } = await supabase
        .from('daily_inventory_closings')
        .select('closing_date, is_locked, snapshot_items')
        .lt('closing_date', opDate)
        .eq('is_locked', true)
        .order('closing_date', { ascending: false })
        .limit(1)
        .maybeSingle();
    if (clErr) throw clErr;

    const closingDate = closingRow?.closing_date || null;
    if (closingDate) {
        // Limpiar residuos entre (closingDate, opDate) para evitar semáforo ROJO/ÁMBAR en evaluateInventoryGateStatus
        const { error: cleanOrdErr } = await supabase
            .from('orders')
            .update({ status: 'cancelled' })
            .gt('delivery_date', closingDate)
            .lt('delivery_date', opDate)
            .in('status', ['para_compra', 'approved', 'picking', 'in_preparation', 'shipped', 'delivered']);
        if (cleanOrdErr) throw cleanOrdErr;

        const afterClosingUtc = new Date(`${closingDate}T23:59:59.999-05:00`).toISOString();
        const beforeTodayUtc = new Date(`${opDate}T00:00:00.000-05:00`).toISOString();
        const { error: cleanMovErr } = await supabase
            .from('inventory_movements')
            .delete()
            .gt('created_at', afterClosingUtc)
            .lt('created_at', beforeTodayUtc)
            .in('reference_type', [
                'blind_count',
                'blind_count_shift_close',
                'purchase_reception',
                'waste_damage',
                'waste_cleaning',
                'food_bank',
            ]);
        if (cleanMovErr) throw cleanMovErr;
    }

    // Purgar registros downstream de opDate en Sandbox para arranque limpio en /admin/orders/loading
    const { data: todayOrders, error: toErr } = await supabase
        .from('orders')
        .select('id, status, logistics_data')
        .eq('delivery_date', opDate);
    if (toErr) throw toErr;

    const todayOrderIds = (todayOrders || []).map((o) => o.id);
    if (todayOrderIds.length > 0) {
        const { data: todayStops } = await supabase
            .from('route_stops')
            .select('route_id')
            .in('order_id', todayOrderIds);
        const todayRouteIds = [...new Set((todayStops || []).map((s) => s.route_id).filter(Boolean))];
        await supabase.from('route_stops').delete().in('order_id', todayOrderIds);
        if (todayRouteIds.length > 0) {
            await supabase.from('routes').delete().in('id', todayRouteIds);
        }
    }

    const { data: todayTasks } = await supabase
        .from('procurement_tasks')
        .select('id')
        .eq('delivery_date', opDate);
    const todayTaskIds = (todayTasks || []).map((t) => t.id);
    if (todayTaskIds.length > 0) {
        for (let i = 0; i < todayTaskIds.length; i += 200) {
            await supabase.from('purchases').delete().in('task_id', todayTaskIds.slice(i, i + 200));
        }
    }
    await supabase.from('procurement_tasks').delete().eq('delivery_date', opDate);
    await supabase.from('operational_shifts').delete().eq('shift_date', opDate);
    await supabase.from('app_settings').delete().eq('key', `operational_launch_cutoff_${opDate}`);

    // Resetear pedidos activos de hoy a pending_approval sin dispatch_snapshot ni bahías
    const launchableCandidates = (todayOrders || []).filter((o) => o.status !== 'cancelled');
    for (const ord of launchableCandidates) {
        const nextLogData = { ...(ord.logistics_data || {}) };
        delete nextLogData.dispatch_snapshot;
        const { error: uErr } = await supabase
            .from('orders')
            .update({
                status: 'pending_approval',
                warehouse_spaces: null,
                assigned_route_id: null,
                logistics_data: nextLogData,
            })
            .eq('id', ord.id);
        if (uErr) throw uErr;
    }

    let orderItemsCount = 0;
    if (launchableCandidates.length > 0) {
        const { count: oiCount } = await supabase
            .from('order_items')
            .select('id', { count: 'exact', head: true })
            .in('order_id', launchableCandidates.map((o) => o.id));
        orderItemsCount = oiCount || 0;
    }

    await supabase.from('fleet_vehicles').upsert({ plate: 'NHP287', status: 'available' }, { onConflict: 'plate' });
    const { count: warehousesCount } = await supabase.from('warehouses').select('id', { count: 'exact', head: true });
    const { count: vehiclesCount } = await supabase
        .from('fleet_vehicles')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'available');

    console.log(JSON.stringify({
        ok: true,
        mode: 'waterfall',
        operationalDate: opDate,
        closedQueuesBeforeToday,
        inventoryClosing: {
            closingDate,
            isLocked: Boolean(closingRow?.is_locked),
            snapshotItemsCount: Array.isArray(closingRow?.snapshot_items) ? closingRow.snapshot_items.length : 0,
        },
        ordersReadyForLaunch: launchableCandidates.length,
        orderItemsCount,
        warehousesCount: warehousesCount || 0,
        availableVehiclesCount: vehiclesCount || 0,
    }, null, 2));
}

function getBogotaToday() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Bogota',
    }).format(new Date());
}

async function resolveOperationalDate() {
    if (process.env.OP_DATE) return process.env.OP_DATE;
    const today = getBogotaToday();
    const { count } = await supabase
        .from('procurement_tasks')
        .select('id', { count: 'exact', head: true })
        .eq('delivery_date', today);
    if ((count || 0) > 0) return today;

    console.log(`[sandbox:reset] Sin tareas para hoy (${today}). Ejecutando sandbox:sync-today...`);
    execFileSync('node', ['scripts/sync-sandbox-today.mjs'], { stdio: 'inherit' });
    return today;
}

function getBogotaHHMMOffset(offsetMinutes) {
    const target = new Date(Date.now() + offsetMinutes * 60_000);
    const fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
    return fmt.format(target);
}

async function main() {
    const initialDate = process.env.OP_DATE || getBogotaToday();
    if (isWaterfall) {
        await runWaterfallSetup(initialDate);
        return;
    }
    const opDate = await resolveOperationalDate();
    await closeQueuesBeforeToday(opDate);

    // 1. Obtener órdenes de opDate
    const { data: ordersDay } = await supabase
        .from('orders')
        .select('id, status')
        .eq('delivery_date', opDate);
    const oIds = (ordersDay || []).map((o) => o.id);

    // 2. Obtener o generar procurement_tasks para opDate
    let { data: tasks, error: tErr } = await supabase
        .from('procurement_tasks')
        .select('id, product_id, status, total_requested')
        .eq('delivery_date', opDate);
    if (tErr) throw tErr;

    if ((!tasks || tasks.length === 0) && oIds.length > 0) {
        const activeOrderIds = (ordersDay || []).filter((o) => o.status !== 'cancelled').map((o) => o.id);
        const { data: itemsDay } = await supabase
            .from('order_items')
            .select('product_id, quantity, products(unit_of_measure)')
            .in('order_id', activeOrderIds);

        const byProduct = new Map();
        for (const it of itemsDay || []) {
            if (!it.product_id) continue;
            const prev = byProduct.get(it.product_id) || { qty: 0, unit: it.products?.unit_of_measure || 'Kg' };
            prev.qty += Number(it.quantity || 0);
            byProduct.set(it.product_id, prev);
        }

        const newTasks = Array.from(byProduct.entries()).map(([product_id, info]) => ({
            product_id,
            variant_label: '',
            total_requested: Math.max(1, Math.round(info.qty * 100) / 100),
            total_purchased: 0,
            unit: info.unit,
            status: 'pending',
            delivery_date: opDate,
        }));

        if (newTasks.length > 0) {
            for (let i = 0; i < newTasks.length; i += 100) {
                const { error: insErr } = await supabase
                    .from('procurement_tasks')
                    .insert(newTasks.slice(i, i + 100));
                if (insErr) throw insErr;
            }
            const reload = await supabase
                .from('procurement_tasks')
                .select('id, product_id, status, total_requested')
                .eq('delivery_date', opDate);
            tasks = reload.data || [];
        }
    }

    const taskIds = (tasks || []).map((t) => t.id);
    let { data: purchases, error: pErr } = await supabase
        .from('purchases')
        .select('id, status, product_id, task_id, pickup_dispatch_id, quantity, voided_at')
        .in('task_id', taskIds)
        .is('voided_at', null);
    if (pErr) throw pErr;

    // Si es un día recién sincronizado sin compras aún, sembrar 4 compras base para Recogida/Recepción
    // manteniendo el resto de tareas en 'pending' para pruebas vivas de Compras
    if ((!purchases || purchases.length === 0) && (tasks || []).length >= 4) {
        const seedTasks = tasks.slice(0, 4);
        const seedPurchases = seedTasks.map((t, idx) => ({
            task_id: t.id,
            product_id: t.product_id,
            quantity: Math.max(1, Math.min(5, Number(t.total_requested || 1))),
            unit_price: 2500,
            total_cost: Math.max(1, Math.min(5, Number(t.total_requested || 1))) * 2500,
            status: idx < 2 ? 'pending_pickup' : 'picked_up',
            delivery_date: opDate,
        }));
        const { error: spErr } = await supabase.from('purchases').insert(seedPurchases);
        if (!spErr) {
            const reloadP = await supabase
                .from('purchases')
                .select('id, status, product_id, task_id, pickup_dispatch_id, quantity, voided_at')
                .in('task_id', taskIds)
                .is('voided_at', null);
            purchases = reloadP.data || [];
        }
    }

    // Diversificar 24 compras de 2026-12-09 que aún no estén cerradas en received_ok/received_partial/received_rejected
    const mutable = (purchases || []).filter((p) =>
        ['pending_pickup', 'picked_up', 'partial_pickup'].includes(p.status)
    );

    const bucketA = mutable.slice(0, 8);   // pending_pickup (listas para asignar en Recogida)
    const bucketB = mutable.slice(8, 16);  // picked_up (listas en muelle para Recepción / EN_MUELLE)
    const bucketC = mutable.slice(16, 20); // partial_pickup (parciales en tránsito)
    const bucketD = mutable.slice(20, 24); // received_ok (ingresadas conforme -> alimentan Kardex)

    let changed = 0;
    if (bucketA.length > 0) {
        await supabase
            .from('purchases')
            .update({ status: 'pending_pickup', pickup_dispatch_id: null, pickup_claimed_by: null })
            .in('id', bucketA.map((p) => p.id));
        changed += bucketA.length;
    }
    if (bucketB.length > 0) {
        await supabase
            .from('purchases')
            .update({ status: 'picked_up' })
            .in('id', bucketB.map((p) => p.id));
        changed += bucketB.length;
    }
    if (bucketC.length > 0) {
        await supabase
            .from('purchases')
            .update({ status: 'partial_pickup' })
            .in('id', bucketC.map((p) => p.id));
        changed += bucketC.length;
    }
    if (bucketD.length > 0) {
        await supabase
            .from('purchases')
            .update({ status: 'received_ok' })
            .in('id', bucketD.map((p) => p.id));
        changed += bucketD.length;
    }

    // Asegurar al menos 4 tareas en Compras en estado pending/partial y SIN provider_novelties sin resolver
    const completedTasks = (tasks || []).filter((t) => t.status === 'completed').slice(0, 4);
    if (completedTasks.length > 0) {
        const reopenedIds = completedTasks.map((t) => t.id);
        await supabase
            .from('procurement_tasks')
            .update({ status: 'partial' })
            .in('id', reopenedIds);
        await supabase
            .from('provider_novelties')
            .update({ resolved: true })
            .in('task_id', reopenedIds)
            .eq('resolved', false);
    }

    // Asegurar al menos 1 vehículo activo en fleet_vehicles para /ops/driver
    await supabase
        .from('fleet_vehicles')
        .upsert({ plate: 'NHP287', status: 'available' }, { onConflict: 'plate' });

    // 2. Configurar 2 rutas activas de opDate con horas reales de salida (+30m Rojo y +75m Ámbar)
    const { data: stops } = oIds.length > 0
        ? await supabase
            .from('route_stops')
            .select('route_id, routes(id, vehicle_plate, logic_parameters_snapshot)')
            .in('order_id', oIds)
        : { data: [] };

    const uniqueRoutes = new Map();
    for (const st of stops || []) {
        const r = Array.isArray(st.routes) ? st.routes[0] : st.routes;
        if (r?.id && !uniqueRoutes.has(r.id)) uniqueRoutes.set(r.id, r);
    }

    let routesList = Array.from(uniqueRoutes.values());
    if (routesList.length === 0 && oIds.length >= 2) {
        const redTime = getBogotaHHMMOffset(30);
        const amberTime = getBogotaHHMMOffset(75);
        const seedDefs = [
            { plate: 'NHP287', time: redTime, orderId: oIds[0] },
            { plate: 'WNM153', time: amberTime, orderId: oIds[1] },
        ];
        for (const sd of seedDefs) {
            const { data: createdRoute, error: rErr } = await supabase
                .from('routes')
                .insert({
                    vehicle_plate: sd.plate,
                    status: 'in_progress',
                    total_orders: 1,
                    total_kilos: 10,
                    stops_count: 1,
                    check_mode: 'digital',
                    driver_name: 'Conductor Sandbox',
                    logic_parameters_snapshot: { fleet_start_time: sd.time },
                })
                .select('id, vehicle_plate, logic_parameters_snapshot')
                .single();
            if (!rErr && createdRoute) {
                await supabase.from('route_stops').insert({
                    route_id: createdRoute.id,
                    order_id: sd.orderId,
                    status: 'pending',
                    sequence_number: 1,
                    estimated_arrival: sd.time,
                });
                routesList.push(createdRoute);
            }
        }
    }
    const configuredRoutes = [];
    if (routesList[0]) {
        const redTime = getBogotaHHMMOffset(30);
        const snap = { ...(routesList[0].logic_parameters_snapshot || {}), fleet_start_time: redTime };
        await supabase.from('routes').update({ logic_parameters_snapshot: snap }).eq('id', routesList[0].id);
        configuredRoutes.push({ id: routesList[0].id, plate: routesList[0].vehicle_plate, fleet_start_time: redTime, band: 'RED_WINDOW' });
    }
    if (routesList[1]) {
        const amberTime = getBogotaHHMMOffset(75);
        const snap = { ...(routesList[1].logic_parameters_snapshot || {}), fleet_start_time: amberTime };
        await supabase.from('routes').update({ logic_parameters_snapshot: snap }).eq('id', routesList[1].id);
        configuredRoutes.push({ id: routesList[1].id, plate: routesList[1].vehicle_plate, fleet_start_time: amberTime, band: 'AMBER_WINDOW' });
    }

    console.log(JSON.stringify({
        ok: true,
        operationalDate: opDate,
        purchasesDiversified: changed,
        breakdown: {
            pending_pickup_unassigned: bucketA.length,
            picked_up_at_dock: bucketB.length,
            partial_pickup: bucketC.length,
            received_ok: bucketD.length,
        },
        tasksReopenedForCompraTest: completedTasks.length,
        configuredRoutes,
    }, null, 2));
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
