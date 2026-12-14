import fs from 'node:fs';
import path from 'node:path';
import {
  createStrictSandboxClients,
  fetchAll,
  getBogotaDate,
} from './sandbox-guard.mjs';

function addDays(dateStr, delta) {
  const ms = Date.parse(`${dateStr}T12:00:00Z`) + delta * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

function parseArgs(argv) {
  let targetDate = getBogotaDate(1);
  let closingDate = null;
  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--date=')) targetDate = arg.slice('--date='.length).trim();
    if (arg.startsWith('--closing=')) closingDate = arg.slice('--closing='.length).trim();
  }
  if (!closingDate) {
    const ms = Date.parse(`${targetDate}T12:00:00Z`) - 86400000;
    closingDate = new Date(ms).toISOString().slice(0, 10);
  }
  return { targetDate, closingDate };
}

async function main() {
  const { targetDate, closingDate } = parseArgs(process.argv);
  const { sbx } = createStrictSandboxClients();

  const { data: cl, error: clErr } = await sbx
    .from('daily_inventory_closings')
    .select('closing_date, total_physical')
    .lte('closing_date', closingDate)
    .order('closing_date', { ascending: false })
    .limit(1)
    .single();
  if (clErr) throw clErr;

  const effectiveSinceDate = addDays(cl.closing_date || closingDate, 1);
  const sinceUtc = `${effectiveSinceDate}T05:00:00Z`;
  const initialE = Number(cl.total_physical || 0);

  const movs = await fetchAll(
    sbx,
    'inventory_movements',
    'id, product_id, reference_id, quantity, type, reference_type, status_from, status_to, notes, created_at',
    (q) => q.gte('created_at', sinceUtc).neq('reference_type', 'blind_count_shift_close')
  );

  const byRef = {};
  const orderItemMovs = [];
  for (const m of movs) {
    const k = [m.reference_type, m.type, m.status_from || '', m.status_to || ''].join('|');
    if (!byRef[k]) byRef[k] = { count: 0, sumKg: 0 };
    byRef[k].count++;
    byRef[k].sumKg = +(byRef[k].sumKg + Number(m.quantity || 0)).toFixed(4);
    if (m.reference_type === 'order_item') orderItemMovs.push(m);
  }

  // Check trigger-mutating stock delta (exclude non-stock informational rows like order_shortage, order_unshipped, null->null & rejected)
  const stockAffectingDelta = movs.reduce((acc, m) => {
    const sf = m.status_from || '';
    const st = m.status_to || '';
    const q = Number(m.quantity || 0);
    if (m.reference_type === 'order_shortage' || m.reference_type === 'order_unshipped') return acc;
    if (!sf && !st) return acc;
    if (st === 'rejected') return acc;
    if (sf === 'available' && st === 'in_process') return acc; // internal transfer: available(-q) + in_process(+q) = 0 net
    if (sf === 'in_process' && st === 'available') return acc; // internal reversal: in_process(-q) + available(+q) = 0 net
    return acc + q;
  }, 0);

  const stocks = await fetchAll(sbx, 'inventory_stocks', 'product_id, status, quantity');
  const avail = stocks.filter((s) => s.status === 'available').reduce((a, s) => a + Number(s.quantity || 0), 0);
  const inProc = stocks.filter((s) => s.status !== 'available').reduce((a, s) => a + Number(s.quantity || 0), 0);
  const totalStocks = +(avail + inProc).toFixed(4);
  const expectedTotalStocks = +(initialE + stockAffectingDelta).toFixed(4);
  const massDriftKg = +(totalStocks - expectedTotalStocks).toFixed(4);

  // Check duplicate order_item exits (same reference_id with same sign)
  const negByOrderItem = new Map();
  for (const m of orderItemMovs) {
    if (Number(m.quantity) < 0) {
      negByOrderItem.set(m.reference_id, (negByOrderItem.get(m.reference_id) || 0) + 1);
    }
  }
  const duplicateOrderExits = [...negByOrderItem.entries()].filter(([, cnt]) => cnt > 1).length;

  const { data: openRedBox } = await sbx
    .from('red_box_items')
    .select('id, red_box_code, quantity')
    .eq('status', 'open_quarantine')
    .gte('created_at', sinceUtc);

  const report = {
    timestamp: new Date().toISOString(),
    targetDate,
    closingDateUsed: cl.closing_date,
    initialE,
    expectedTotalStocks,
    actualAvailableKg: +avail.toFixed(4),
    actualInProcessKg: +inProc.toFixed(4),
    actualTotalStocksKg: totalStocks,
    massDriftKg,
    duplicateOrderExits,
    openRedBoxCount: (openRedBox || []).length,
    movementsBreakdown: byRef,
    passed: Math.abs(massDriftKg) <= 0.05 && inProc >= 0,
  };

  const outDir = path.resolve('tests/e2e/.artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'full-cycle-mass-balance.json'), JSON.stringify(report, null, 2));

  console.log('\n=== CONCILIACION FINAL DE BALANCE DE MASAS ===');
  console.log(JSON.stringify(report, null, 2));

  if (!report.passed) {
    console.error(`[MASS FAIL] Deriva detectada: ${massDriftKg} kg`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[MASS AUDIT ERROR]', err);
  process.exit(1);
});
