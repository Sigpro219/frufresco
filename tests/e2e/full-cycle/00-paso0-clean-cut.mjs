import { execFileSync } from 'node:child_process';
import {
  createStrictSandboxClients,
  fetchAll,
  getBogotaDate,
} from './sandbox-guard.mjs';

function parseArgs(argv) {
  let targetDate = getBogotaDate(1); // default: Mañana (Bogota)
  let skipSync = false;
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--date=')) targetDate = arg.slice('--date='.length).trim();
    if (arg === '--skip-sync') skipSync = true;
  }
  return { targetDate, skipSync };
}

function addDays(dateStr, delta) {
  const ms = Date.parse(`${dateStr}T12:00:00Z`) + delta * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function main() {
  const { targetDate, skipSync } = parseArgs(process.argv);
  const closingDate = addDays(targetDate, -1);
  const sinceUtc = `${closingDate}T05:00:00Z`;

  console.log(`\n=== PASO 0: CORTE LIMPIO SANDBOX (target=${targetDate}, closing=${closingDate}) ===`);

  if (!skipSync) {
    console.log('[1/5] Sincronizando pedidos y cierre desde Produccion (solo lectura)...');
    try {
      execFileSync(
        process.execPath,
        ['scripts/sync-sandbox-today.mjs', `--date=${targetDate}`, '--refresh'],
        { stdio: 'inherit' }
      );
    } catch (err) {
      // Exit code 2 means some future orders skipped due to missing auth.users profile in SBX (expected)
      if (err.status !== 2) throw err;
      console.log('[1/5] sync-sandbox-today finalizo con pedidos nuevos omitidos (exit=2, esperado).');
    }
  }

  const { sbx, prod } = createStrictSandboxClients({ includeReadOnlyProd: true });

  console.log('[2/5] Limpiando tablas operativas vivas en Sandbox...');
  const delRed = await sbx.from('red_box_items').delete({ count: 'exact' }).gte('created_at', sinceUtc);
  if (delRed.error) throw delRed.error;
  const delRet = await sbx.from('billing_returns').delete({ count: 'exact' }).gte('created_at', sinceUtc);
  if (delRet.error) throw delRet.error;
  const delMov = await sbx
    .from('inventory_movements')
    .delete({ count: 'exact' })
    .gte('created_at', sinceUtc)
    .neq('reference_type', 'blind_count_shift_close');
  if (delMov.error) throw delMov.error;
  const delPurch = await sbx.from('purchases').delete({ count: 'exact' }).gte('created_at', sinceUtc);
  if (delPurch.error) throw delPurch.error;
  const delTasks = await sbx.from('procurement_tasks').delete({ count: 'exact' }).gte('delivery_date', targetDate);
  if (delTasks.error) throw delTasks.error;
  const delBudgets = await sbx.from('cash_budgets').delete({ count: 'exact' }).gte('target_date', targetDate);
  if (delBudgets.error) throw delBudgets.error;
  const delShifts = await sbx.from('operational_shifts').delete({ count: 'exact' }).gte('shift_date', targetDate);
  if (delShifts.error) throw delShifts.error;

  // Clean routes created since closingDate
  const { data: recentRoutes } = await sbx.from('routes').select('id').gte('created_at', sinceUtc);
  const routeIds = (recentRoutes || []).map((r) => r.id);
  if (routeIds.length > 0) {
    await sbx.from('orders').update({ assigned_route_id: null }).in('assigned_route_id', routeIds);
    await sbx.from('routes').delete().in('id', routeIds);
  }

  console.log('[3/5] Reseteando pedidos de la jornada a pending_approval...');
  const { data: ordUpd, error: ordErr } = await sbx
    .from('orders')
    .update({ status: 'pending_approval', assigned_route_id: null, warehouse_spaces: null })
    .eq('delivery_date', targetDate)
    .select('id, sequence_id, profile_id, latitude, longitude');
  if (ordErr) throw ordErr;

  const orderIds = (ordUpd || []).map((o) => o.id);
  for (let i = 0; i < orderIds.length; i += 50) {
    await sbx
      .from('order_items')
      .update({ picked_quantity: null, quality_status: 'green', picked_at: null })
      .in('order_id', orderIds.slice(i, i + 50));
  }

  // Fix any missing/generic Bogotá centroid GPS in Sandbox so Auto-Asignar never blocks
  let fixedGps = 0;
  for (const o of ordUpd || []) {
    const isGeneric =
      !o.latitude ||
      !o.longitude ||
      (Math.abs(Number(o.latitude) - 4.7109886) < 0.0002 &&
        Math.abs(Number(o.longitude) - -74.072092) < 0.0002);
    if (isGeneric) {
      await sbx
        .from('orders')
        .update({ latitude: 4.6682, longitude: -74.0935, geocoding_status: 'verified' })
        .eq('id', o.id);
      if (o.profile_id) {
        await sbx.from('profiles').update({ latitude: 4.6682, longitude: -74.0935 }).eq('id', o.profile_id);
      }
      fixedGps++;
    }
  }

  console.log('[4/5] Alineando inventory_stocks 1:1 con cierre de inventario...');
  // Clean any trigger-reversal movements generated when Step 3 reset order_items.picked_quantity = null
  await sbx
    .from('inventory_movements')
    .delete()
    .gte('created_at', `${targetDate}T05:00:00Z`)
    .neq('reference_type', 'blind_count_shift_close');
  const { data: cl, error: clErr } = await sbx
    .from('daily_inventory_closings')
    .select('closing_date, total_physical, snapshot_items')
    .lte('closing_date', closingDate)
    .order('closing_date', { ascending: false })
    .limit(1)
    .single();
  if (clErr) throw clErr;

  const physMap = new Map();
  let sumSnapshot = 0;
  for (const item of cl.snapshot_items || []) {
    const qty = Number(item.physicalCount || 0);
    physMap.set(item.productId, qty);
    sumSnapshot += qty;
  }

  const sbxProds = await fetchAll(sbx, 'products', 'id');
  const sbxProdSet = new Set(sbxProds.map((p) => p.id));
  const missingPids = [...physMap.keys()].filter((id) => !sbxProdSet.has(id));
  if (missingPids.length > 0) {
    const { data: pRows } = await prod.from('products').select('*').in('id', missingPids);
    if (pRows && pRows.length > 0) {
      await sbx.from('products').upsert(pRows, { onConflict: 'id' });
    }
  }

  const allStocks = await fetchAll(sbx, 'inventory_stocks', 'id, product_id, warehouse_id, status, quantity');
  const defaultWh = allStocks[0]?.warehouse_id || 'd606c381-45bd-45f3-a0a9-9b8b3b196ac3';
  const seenAvailable = new Set();
  const updates = [];

  for (const row of allStocks) {
    if (row.status !== 'available') {
      if (Number(row.quantity) !== 0) updates.push({ id: row.id, quantity: 0 });
      continue;
    }
    const targetQty = seenAvailable.has(row.product_id) ? 0 : physMap.get(row.product_id) ?? 0;
    seenAvailable.add(row.product_id);
    if (Number(row.quantity) !== targetQty) updates.push({ id: row.id, quantity: targetQty });
  }

  for (let i = 0; i < updates.length; i += 25) {
    await Promise.all(
      updates.slice(i, i + 25).map(async (u) => {
        const { error } = await sbx.from('inventory_stocks').update({ quantity: u.quantity }).eq('id', u.id);
        if (error) throw error;
      })
    );
  }

  const toInsert = [];
  for (const [pid, qty] of physMap.entries()) {
    if (!seenAvailable.has(pid) && qty !== 0) {
      toInsert.push({
        product_id: pid,
        warehouse_id: defaultWh,
        status: 'available',
        quantity: qty,
        min_stock_level: 0,
      });
    }
  }
  if (toInsert.length > 0) {
    const { error: insErr } = await sbx.from('inventory_stocks').insert(toInsert);
    if (insErr) throw insErr;
  }

  console.log('[5/5] Verificando paridad 1:1 y credenciales QA Sandbox...');
  const verify = await fetchAll(sbx, 'inventory_stocks', 'status, quantity');
  const avail = verify.filter((r) => r.status === 'available').reduce((a, r) => a + Number(r.quantity || 0), 0);
  const inProc = verify.filter((r) => r.status !== 'available').reduce((a, r) => a + Number(r.quantity || 0), 0);
  const diff = +(avail - sumSnapshot).toFixed(4);

  console.log(
    JSON.stringify(
      {
        targetDate,
        closingDateUsed: cl.closing_date,
        ordersResetToPending: orderIds.length,
        fixedGenericGps: fixedGps,
        snapshotSumKg: +sumSnapshot.toFixed(4),
        inventoryAvailableKg: +avail.toFixed(4),
        inventoryInProcessKg: +inProc.toFixed(4),
        massDiffKg: diff,
      },
      null,
      2
    )
  );

  if (Math.abs(diff) > 0.01) {
    throw new Error(`[PASO 0 FAIL] Descuadre inicial de masa: ${diff} kg`);
  }
}

main().catch((err) => {
  console.error('[PASO 0 ERROR]', err);
  process.exit(1);
});
