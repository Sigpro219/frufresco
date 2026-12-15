import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { resolveAgreementPricingServer } from '../src/lib/orders/resolveAgreementPricingServer';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '../src/lib/dateUtils';
import { isGiftRemissionProfile } from '../src/lib/commercial/giftRemissionGuard';

const args = process.argv.slice(2);
const isApply = args.includes('--apply');
const includePendingInvoices = args.includes('--include-pending-invoices');

const getArgValue = (flag) => {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return null;
};

const rollbackPath = getArgValue('--rollback');
const targetDate = getArgValue('--date') || getBogotaDateString();

const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!supabaseUrl || !serviceKey) {
  console.error('Faltan variables NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env.local');
  process.exit(1);
}

const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

async function runRollback(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) {
    console.error('Snapshot no encontrado:', abs);
    process.exit(1);
  }
  const snapshot = JSON.parse(fs.readFileSync(abs, 'utf8'));
  console.log(`🔄 Ejecutando ROLLBACK de ${snapshot.orders?.length || 0} pedido(s) desde ${abs}...`);
  for (const ord of snapshot.orders || []) {
    for (const it of ord.items || []) {
      await sb.from('order_items').update({ unit_price: it.unit_price }).eq('id', it.id);
    }
    await sb.from('orders').update({
      subtotal: ord.subtotal,
      tax: ord.tax,
      total: ord.total,
      admin_notes: ord.admin_notes,
      logistics_data: ord.logistics_data,
    }).eq('id', ord.id);
    if (ord.invoice) {
      await sb.from('billing_invoices').update({
        total_base: ord.invoice.total_base,
        total_tax: ord.invoice.total_tax,
        total_final: ord.invoice.total_final,
      }).eq('id', ord.invoice.id);
    }
  }
  console.log('✅ Rollback completado al centavo.');
}

async function main() {
  if (rollbackPath) {
    await runRollback(rollbackPath);
    return;
  }

  const { startUtcIso, endUtcIso } = getBogotaDayRangeUtcIso(targetDate);
  console.log(`\n=== RECÁLCULO NO-RETROACTIVO DE JORNADA (${targetDate} COT) ===`);
  console.log(`Modo: ${isApply ? '🔴 --apply (ESCRITURA REAL)' : '🟢 --dry-run (SOLO LECTURA)'}`);

  const { data: orders, error } = await sb
    .from('orders')
    .select('id, sequence_id, status, type, delivery_date, delivery_fee, subtotal, tax, total, profile_id, origin, origin_source, invoice_id, billing_cut_id, admin_notes, logistics_data, created_at')
    .gte('created_at', startUtcIso)
    .lte('created_at', endUtcIso)
    .eq('status', 'pending_approval')
    .order('created_at', { ascending: true });

  if (error) {
    console.error('Error consultando orders:', error);
    process.exit(1);
  }

  const profIds = Array.from(new Set((orders || []).map((o) => o.profile_id).filter(Boolean)));
  const profMap = new Map();
  if (profIds.length > 0) {
    const { data: profs } = await sb
      .from('profiles')
      .select('id, company_name, role, parent_id, is_active, logistics_data')
      .in('id', profIds);
    for (const p of profs || []) profMap.set(p.id, p);
    const parentIds = Array.from(new Set((profs || []).map((p) => p.parent_id).filter(Boolean)));
    if (parentIds.length > 0) {
      const { data: parents } = await sb
        .from('profiles')
        .select('id, company_name, role, logistics_data')
        .in('id', parentIds);
      for (const pp of parents || []) {
        if (!profMap.has(pp.id)) profMap.set(pp.id, pp);
      }
    }
  }

  const invIds = Array.from(new Set((orders || []).map((o) => o.invoice_id).filter(Boolean)));
  const invMap = new Map();
  if (invIds.length > 0) {
    const { data: invs } = await sb
      .from('billing_invoices')
      .select('id, invoice_number, status, worldoffice_sync_status, total_base, total_tax, total_final')
      .in('id', invIds);
    for (const inv of invs || []) invMap.set(inv.id, inv);
  }

  const excluded = [];
  const groupANoInvoice = [];
  const groupBPendingInvoice = [];

  for (const o of orders || []) {
    const prof = profMap.get(o.profile_id);
    const parentProf = prof?.parent_id ? profMap.get(prof.parent_id) : null;
    if (o.type === 'b2c' || prof?.role === 'b2c_client') {
      excluded.push({ seq: o.sequence_id, reason: 'B2C' });
      continue;
    }
    if (isGiftRemissionProfile(prof, parentProf)) {
      excluded.push({ seq: o.sequence_id, reason: 'Obsequio/Cortesía' });
      continue;
    }
    if (o.origin_source === 'customer_service') {
      excluded.push({ seq: o.sequence_id, reason: 'Reposición PQR' });
      continue;
    }
    if (o.logistics_data?.off_agreement_priced === true) {
      excluded.push({ seq: o.sequence_id, reason: 'Ya valorizado comercialmente' });
      continue;
    }
    if (o.invoice_id) {
      const inv = invMap.get(o.invoice_id);
      if (!inv || inv.status !== 'pending' || inv.worldoffice_sync_status !== 'pending') {
        excluded.push({ seq: o.sequence_id, reason: `Factura bloqueada (${inv?.status || 'desconocida'}/${inv?.worldoffice_sync_status || '?'})` });
        continue;
      }
      groupBPendingInvoice.push({ order: o, inv });
    } else {
      groupANoInvoice.push({ order: o, inv: null });
    }
  }

  console.log(`Total pending_approval del ${targetDate}: ${(orders || []).length}`);
  console.log(`  • Grupo A (sin factura): ${groupANoInvoice.length}`);
  console.log(`  • Grupo B (con factura FV pending/pending): ${groupBPendingInvoice.length} ${includePendingInvoices ? '[INCLUIDOS]' : '[SOLO REPORTE, usar --include-pending-invoices para mutar]'}`);
  console.log(`  • Excluidos: ${excluded.length}`);

  const candidates = includePendingInvoices ? [...groupANoInvoice, ...groupBPendingInvoice] : [...groupANoInvoice, ...groupBPendingInvoice];
  const orderIds = candidates.map(c => c.order.id);
  const itemsByOrder = new Map();
  const prodIds = new Set();
  if (orderIds.length > 0) {
    const { data: items } = await sb
      .from('order_items')
      .select('id, order_id, product_id, quantity, unit_price')
      .in('order_id', orderIds);
    for (const it of items || []) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id).push(it);
      if (it.product_id) prodIds.add(it.product_id);
    }
  }

  const prodIvaMap = new Map();
  if (prodIds.size > 0) {
    const { data: prods } = await sb.from('products').select('id, iva_rate').in('id', Array.from(prodIds));
    for (const p of prods || []) prodIvaMap.set(p.id, Number(p.iva_rate || 0));
  }

  const pricingCache = new Map();
  const snapshotOrders = [];
  let changedOrdersCount = 0;

  for (const entry of candidates) {
    const { order: o, inv } = entry;
    const isGroupB = Boolean(inv);
    const prof = profMap.get(o.profile_id);
    const orderDateStr = getBogotaDateString(o.created_at);
    const cacheKey = `${o.profile_id}|${o.delivery_date}|B2B|${orderDateStr}`;
    let pData = pricingCache.get(cacheKey);
    if (!pData) {
      const res = await resolveAgreementPricingServer(o.profile_id, o.delivery_date || targetDate, 'B2B', orderDateStr);
      if (res.status !== 200 || !res.data?.success) {
        console.warn(`⚠️ Error resolviendo tarifa para #${o.sequence_id}:`, res.data?.error);
        continue;
      }
      pData = res.data;
      pricingCache.set(cacheKey, pData);
    }

    const contractPrices = pData.contractPrices || {};
    const oItems = itemsByOrder.get(o.id) || [];
    let newGross = 0;
    let newTax = 0;
    const itemUpdates = [];

    for (const it of oItems) {
      const newUnit = contractPrices[it.product_id] !== undefined && contractPrices[it.product_id] !== null
        ? Number(contractPrices[it.product_id])
        : 0;
      const oldUnit = Number(it.unit_price || 0);
      const qty = Number(it.quantity || 0);
      const lineGross = newUnit * qty;
      newGross += lineGross;
      const ivaRate = prodIvaMap.get(it.product_id) || 0;
      if (ivaRate > 0) newTax += lineGross * (ivaRate / (100 + ivaRate));
      if (Math.abs(oldUnit - newUnit) > 0.01) {
        itemUpdates.push({ id: it.id, product_id: it.product_id, oldUnit, newUnit, qty });
      }
    }

    const roundedTax = Math.round(newTax * 100) / 100;
    const roundedSubtotal = Math.round((newGross - roundedTax) * 100) / 100;
    const deliveryFee = Number(o.delivery_fee || 0);
    const roundedTotal = Math.round((newGross + deliveryFee) * 100) / 100;
    const oldTotal = Number(o.total || 0);

    if (itemUpdates.length === 0 && Math.abs(oldTotal - roundedTotal) <= 0.01) {
      continue;
    }

    changedOrdersCount++;
    const tag = isGroupB ? `Grupo B (${inv.invoice_number})` : 'Grupo A (Sin factura)';
    console.log(`\n- #${o.sequence_id} [${tag}] | ${prof?.company_name || o.profile_id}`);
    console.log(`  Total: $${oldTotal} -> $${roundedTotal} (diff $${Math.round(roundedTotal - oldTotal)}) | Ítems cambiados: ${itemUpdates.length}/${oItems.length}`);
    for (const u of itemUpdates.slice(0, 5)) {
      console.log(`    • prod ${u.product_id}: $${u.oldUnit} -> $${u.newUnit} (qty ${u.qty})`);
    }

    if (isApply && (!isGroupB || includePendingInvoices)) {
      snapshotOrders.push({
        id: o.id,
        sequence_id: o.sequence_id,
        subtotal: o.subtotal,
        tax: o.tax,
        total: o.total,
        admin_notes: o.admin_notes,
        logistics_data: o.logistics_data,
        items: oItems.map(it => ({ id: it.id, unit_price: it.unit_price })),
        invoice: inv ? { id: inv.id, total_base: inv.total_base, total_tax: inv.total_tax, total_final: inv.total_final } : null,
      });

      for (const u of itemUpdates) {
        await sb.from('order_items').update({ unit_price: u.newUnit }).eq('id', u.id);
      }

      const nextLogistics = { ...(o.logistics_data || {}) };
      let nextNotes = o.admin_notes || '';
      if (pData.isUnpricedNoAgreement && roundedTotal === 0) {
        nextLogistics.is_off_agreement_split = true;
        nextLogistics.off_agreement_priced = false;
        nextLogistics.document_type_override = 'remission';
        nextLogistics.remission_with_prices_override = false;
        nextLogistics.unpriced_reason = 'no_agreement';
        if (!nextNotes.includes('DESPACHADO SIN PRECIO')) {
          nextNotes = `[SIN ACUERDO - DESPACHADO SIN PRECIO] ${nextNotes}`.trim();
        }
      }

      await sb.from('orders').update({
        subtotal: roundedSubtotal,
        tax: roundedTax,
        total: roundedTotal,
        admin_notes: nextNotes,
        logistics_data: nextLogistics,
      }).eq('id', o.id);

      if (inv && includePendingInvoices) {
        await sb.from('billing_invoices').update({
          total_base: roundedSubtotal,
          total_tax: roundedTax,
          total_final: roundedTotal,
        }).eq('id', inv.id);
      }

      await sb.from('audit_logs').insert([{
        action: 'UPDATE_orders',
        module: 'orders',
        collaborator_name: 'Sistema (Recálculo Jornada Escenario 626)',
        details: {
          order_id: o.id,
          sequence_id: o.sequence_id,
          old_total: oldTotal,
          new_total: roundedTotal,
          changed_items: itemUpdates.length,
        },
      }]);
    }
  }

  console.log(`\nResumen: ${changedOrdersCount} pedido(s) con diferencia detectada.`);
  if (isApply && snapshotOrders.length > 0) {
    const backupDir = path.join(process.cwd(), 'scripts', 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `reprice-${targetDate}-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify({ targetDate, orders: snapshotOrders }, null, 2));
    console.log(`💾 Snapshot guardado para rollback: ${backupFile}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
