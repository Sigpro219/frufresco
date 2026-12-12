import {
  createStrictSandboxClients,
  fetchAll,
  getBogotaDate,
} from './sandbox-guard.mjs';

function parseArgs(argv) {
  let mode = 'procurement'; // 'procurement' | 'picking'
  let targetDate = getBogotaDate(1);
  let keepTail = 16; // tasks or items left for Q5 Browser
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--mode=')) mode = arg.slice('--mode='.length).trim();
    if (arg.startsWith('--date=')) targetDate = arg.slice('--date='.length).trim();
    if (arg.startsWith('--keep-tail=')) {
      const parsed = Number(arg.slice('--keep-tail='.length));
      keepTail = Number.isFinite(parsed) ? parsed : 16;
    }
  }
  return { mode, targetDate, keepTail };
}

async function runProcurementQ24(sbx, targetDate, keepTail) {
  const { data: tasks, error: tErr } = await sbx
    .from('procurement_tasks')
    .select('*')
    .eq('delivery_date', targetDate)
    .order('id');
  if (tErr) throw tErr;

  const pending = (tasks || []).filter((t) => t.status === 'pending' && Number(t.total_purchased || 0) === 0);
  const q24Count = Math.max(0, pending.length - keepTail);
  const q24Tasks = pending.slice(0, q24Count);

  const prods = await fetchAll(sbx, 'products', 'id, parent_id, name');
  const prodMap = new Map(prods.map((p) => [p.id, p]));
  const resolveRoot = (pid) => {
    let cur = pid;
    const seen = new Set([cur]);
    for (let i = 0; i < 6; i++) {
      const p = prodMap.get(cur);
      if (!p || !p.parent_id || seen.has(p.parent_id)) break;
      cur = p.parent_id;
      seen.add(cur);
    }
    return cur;
  };

  const { data: provs } = await sbx.from('providers').select('id').limit(3);
  const defaultProv = provs?.[0]?.id || '5f931848-cd37-4990-936f-9503fecd03dd';
  const whId = 'd606c381-45bd-45f3-a0a9-9b8b3b196ac3';

  await sbx
    .from('cash_budgets')
    .update({ status: 'accepted', accepted_at: new Date().toISOString() })
    .eq('target_date', targetDate)
    .eq('status', 'pending_acceptance');

  const { data: budgets } = await sbx.from('cash_budgets').select('id').eq('target_date', targetDate);
  const budgetIds = (budgets || []).map((b) => b.id);

  let processed = 0;
  let totalKg = 0;
  let cashTotal = 0;
  let creditTotal = 0;

  for (let i = 0; i < q24Tasks.length; i++) {
    const t = q24Tasks[i];
    const qty = Number(t.total_requested || 0);
    if (qty <= 0) continue;

    const unitPrice = 2500;
    const cost = Math.round(qty * unitPrice);
    const isCash = budgetIds.length > 0 && i % 2 === 0 && cashTotal + cost <= 2200000;
    const budgetId = isCash ? budgetIds[i % budgetIds.length] : null;
    if (isCash) cashTotal += cost;
    else creditTotal += cost;

    const { data: pRow, error: pErr } = await sbx
      .from('purchases')
      .insert({
        product_id: t.product_id,
        provider_id: defaultProv,
        quantity: qty,
        picked_up_quantity: qty,
        unit_price: unitPrice,
        total_cost: cost,
        payment_method: isCash ? 'cash' : 'credit',
        status: 'received_ok',
        quality_status: 'green',
        budget_id: budgetId,
        task_id: t.id,
        notes: 'Q2-Q4 E2E Sandbox',
      })
      .select('id')
      .single();
    if (pErr) throw pErr;

    const { error: uErr } = await sbx
      .from('procurement_tasks')
      .update({ status: 'purchased', total_purchased: qty })
      .eq('id', t.id);
    if (uErr) throw uErr;

    const rootId = resolveRoot(t.product_id);
    const { error: mErr } = await sbx.from('inventory_movements').insert({
      product_id: rootId,
      warehouse_id: whId,
      quantity: qty,
      type: 'entry',
      reference_type: 'purchase_reception',
      reference_id: pRow.id,
      status_from: '',
      status_to: 'available',
      notes: 'Q2-Q4 Ingreso por recepcion - OK',
    });
    if (mErr) throw mErr;

    processed++;
    totalKg += qty;
  }

  console.log(
    JSON.stringify(
      {
        mode: 'procurement',
        targetDate,
        q24Processed: processed,
        q24KgReceived: +totalKg.toFixed(4),
        q24CashSpent: cashTotal,
        q24CreditSpent: creditTotal,
        remainingPendingForQ5: pending.length - q24Count,
      },
      null,
      2
    )
  );
}

async function runPickingQ24(sbx, targetDate, keepTail) {
  const { data: ord } = await sbx.from('orders').select('id').eq('delivery_date', targetDate);
  const oids = (ord || []).map((o) => o.id);
  const allItems = [];
  for (let i = 0; i < oids.length; i += 50) {
    const { data } = await sbx
      .from('order_items')
      .select('id, order_id, product_id, quantity, picked_quantity')
      .in('order_id', oids.slice(i, i + 50));
    if (data) allItems.push(...data);
  }

  // Only pick items that have positive available stock and are still unpicked
  const stocks = await fetchAll(sbx, 'inventory_stocks', 'product_id, status, quantity');
  const availMap = new Map();
  for (const s of stocks) {
    if (s.status === 'available') {
      availMap.set(s.product_id, (availMap.get(s.product_id) || 0) + Number(s.quantity || 0));
    }
  }

  const unpicked = allItems.filter(
    (it) =>
      (it.picked_quantity === null || it.picked_quantity === undefined) &&
      (availMap.get(it.product_id) || 0) > 0
  );
  const q24Items = unpicked.slice(0, Math.max(0, unpicked.length - keepTail));
  const nowIso = new Date().toISOString();

  // IMPORTANT: Updating order_items.picked_quantity fires Postgres native trigger
  // ("Salida automática picking") into inventory_movements. NEVER double-insert here!
  let pickedCount = 0;
  for (let i = 0; i < q24Items.length; i += 25) {
    const batch = q24Items.slice(i, i + 25);
    await Promise.all(
      batch.map(async (it) => {
        const { error } = await sbx
          .from('order_items')
          .update({
            picked_quantity: it.quantity,
            quality_status: 'green',
            picked_at: nowIso,
          })
          .eq('id', it.id);
        if (error) throw error;
        pickedCount++;
      })
    );
  }

  console.log(
    JSON.stringify(
      {
        mode: 'picking',
        targetDate,
        totalOrderItems: allItems.length,
        q24PickedViaTrigger: pickedCount,
        remainingUnpickedForQ5: allItems.filter((it) => it.picked_quantity === null).length - pickedCount,
      },
      null,
      2
    )
  );
}

async function main() {
  const { mode, targetDate, keepTail } = parseArgs(process.argv);
  const { sbx } = createStrictSandboxClients();

  if (mode === 'procurement') {
    await runProcurementQ24(sbx, targetDate, keepTail);
  } else if (mode === 'picking') {
    await runPickingQ24(sbx, targetDate, keepTail);
  } else {
    throw new Error(`Modo no soportado: ${mode}`);
  }
}

main().catch((err) => {
  console.error('[Q24 ENGINE ERROR]', err);
  process.exit(1);
});
