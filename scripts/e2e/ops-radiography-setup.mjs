import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.sandbox' });

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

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
    const opDate = '2026-12-09';

    // 1. Obtener tareas y compras actuales de 2026-12-09
    const { data: tasks, error: tErr } = await supabase
        .from('procurement_tasks')
        .select('id, product_id, status, total_requested')
        .eq('delivery_date', opDate);
    if (tErr) throw tErr;

    const taskIds = (tasks || []).map((t) => t.id);
    const { data: purchases, error: pErr } = await supabase
        .from('purchases')
        .select('id, status, product_id, task_id, pickup_dispatch_id, quantity, voided_at')
        .in('task_id', taskIds)
        .is('voided_at', null);
    if (pErr) throw pErr;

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

    // Asegurar al menos 4 tareas en Compras en estado pending/partial para pruebas vivas de compra
    const completedTasks = (tasks || []).filter((t) => t.status === 'completed').slice(0, 4);
    if (completedTasks.length > 0) {
        await supabase
            .from('procurement_tasks')
            .update({ status: 'partial' })
            .in('id', completedTasks.map((t) => t.id));
    }

    // 2. Configurar 2 rutas activas de 2026-12-09 con horas reales de salida (+30m Rojo y +75m Ámbar)
    const { data: orders09 } = await supabase
        .from('orders')
        .select('id')
        .eq('delivery_date', opDate);
    const oIds = (orders09 || []).map((o) => o.id);
    const { data: stops } = await supabase
        .from('route_stops')
        .select('route_id, routes(id, vehicle_plate, logic_parameters_snapshot)')
        .in('order_id', oIds);

    const uniqueRoutes = new Map();
    for (const st of stops || []) {
        const r = Array.isArray(st.routes) ? st.routes[0] : st.routes;
        if (r?.id && !uniqueRoutes.has(r.id)) uniqueRoutes.set(r.id, r);
    }

    const routesList = Array.from(uniqueRoutes.values());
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
