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
      const { error: itErr } = await sb.from('order_items').update({ unit_price: it.unit_price }).eq('id', it.id);
      if (itErr) throw new Error(`Rollback order_items ${it.id}: ${itErr.message}`);
    }
    const { error: ordErr } = await sb.from('orders').update({
      subtotal: ord.subtotal,
      tax: ord.tax,
      total: ord.total,
      admin_notes: ord.admin_notes,
      logistics_data: ord.logistics_data,
    }).eq('id', ord.id);
    if (ordErr) throw new Error(`Rollback orders ${ord.id}: ${ordErr.message}`);
    if (ord.invoice) {
      const { error: invErr } = await sb.from('billing_invoices').update({
        total_base: ord.invoice.total_base,
        total_tax: ord.invoice.total_tax,
        total_final: ord.invoice.total_final,
      }).eq('id', ord.invoice.id);
      if (invErr) throw new Error(`Rollback billing_invoices ${ord.invoice.id}: ${invErr.message}`);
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
    if (prof ? (prof.role === 'b2c_client' || prof.role === 'b2c') : o.type === 'b2c') {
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

  const candidates = [...groupANoInvoice, ...groupBPendingInvoice];
  const orderIds = candidates.map(c => c.order.id);
  const itemsByOrder = new Map();
  const prodIds = new Set();
  let totalItemsLoaded = 0;

  for (let i = 0; i < orderIds.length; i += 10) {
    const chunkIds = orderIds.slice(i, i + 10);
    let from = 0;
    const pageSize = 1000;
    while (true) {
      const { data: items, error: itErr } = await sb
        .from('order_items')
        .select('id, order_id, product_id, quantity, unit_price')
        .in('order_id', chunkIds)
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);
      if (itErr) {
        console.error('Error leyendo order_items:', itErr);
        process.exit(1);
      }
      const rows = items || [];
      for (const it of rows) {
        if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
        itemsByOrder.get(it.order_id).push(it);
        if (it.product_id) prodIds.add(it.product_id);
        totalItemsLoaded++;
      }
      if (rows.length < pageSize) break;
      from += pageSize;
    }
  }
  console.log(`  • Ítems cargados (100% paginados): ${totalItemsLoaded}`);

  const prodIvaMap = new Map();
  const prodNameMap = new Map();
  const prodIdList = Array.from(prodIds);
  for (let i = 0; i < prodIdList.length; i += 100) {
    const { data: prods } = await sb
      .from('products')
      .select('id, name, iva_rate')
      .in('id', prodIdList.slice(i, i + 100));
    for (const p of prods || []) {
      prodIvaMap.set(p.id, Number(p.iva_rate || 0));
      prodNameMap.set(p.id, p.name || p.id);
    }
  }

  const pricingCache = new Map();
  const snapshotOrders = [];
  const plannedMutations = [];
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
    if (oItems.length === 0) continue;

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
        itemUpdates.push({ id: it.id, product_id: it.product_id, name: prodNameMap.get(it.product_id) || it.product_id, oldUnit, newUnit, qty });
      }
    }

    if (itemUpdates.length === 0) {
      continue;
    }

    const roundedTax = Math.round(newTax * 100) / 100;
    const roundedSubtotal = Math.round((newGross - roundedTax) * 100) / 100;
    const deliveryFee = Number(o.delivery_fee || 0);
    const roundedTotal = Math.round((newGross + deliveryFee) * 100) / 100;
    const oldTotal = Number(o.total || 0);

    changedOrdersCount++;
    const tag = isGroupB ? `Grupo B (${inv.invoice_number})` : 'Grupo A (Sin factura)';
    console.log(`\n- #${o.sequence_id} [${tag}] | ${prof?.company_name || o.profile_id}`);
    console.log(`  Total: $${oldTotal} -> $${roundedTotal} (diff $${Math.round(roundedTotal - oldTotal)}) | Ítems cambiados: ${itemUpdates.length}/${oItems.length}`);
    for (const u of itemUpdates.slice(0, 10)) {
      console.log(`    • ${u.name}: $${u.oldUnit} -> $${u.newUnit} (qty ${u.qty})`);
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

      plannedMutations.push({
        orderId: o.id,
        sequenceId: o.sequence_id,
        itemUpdates,
        roundedSubtotal,
        roundedTax,
        roundedTotal,
        oldTotal,
        nextNotes,
        nextLogistics,
        invId: inv && includePendingInvoices ? inv.id : null,
      });
    }
  }

  console.log(`\nResumen: ${changedOrdersCount} pedido(s) con diferencia detectada.`);
  if (isApply && plannedMutations.length > 0) {
    // Escenario 626 §4: Persistir snapshot JSON ANTES de ejecutar la primera escritura en BD
    const backupDir = path.join(process.cwd(), 'scripts', 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, `reprice-${targetDate}-${Date.now()}.json`);
    fs.writeFileSync(backupFile, JSON.stringify({ targetDate, orders: snapshotOrders }, null, 2));
    console.log(`💾 Snapshot previo guardado para rollback: ${backupFile}`);

    for (const mut of plannedMutations) {
      for (const u of mut.itemUpdates) {
        const { error: uErr } = await sb.from('order_items').update({ unit_price: u.newUnit }).eq('id', u.id);
        if (uErr) throw new Error(`Error actualizando order_item ${u.id}: ${uErr.message}`);
      }

      const { error: oErr } = await sb.from('orders').update({
        subtotal: mut.roundedSubtotal,
        tax: mut.roundedTax,
        total: mut.roundedTotal,
        admin_notes: mut.nextNotes,
        logistics_data: mut.nextLogistics,
      }).eq('id', mut.orderId);
      if (oErr) throw new Error(`Error actualizando order ${mut.orderId}: ${oErr.message}`);

      if (mut.invId) {
        const { error: invErr } = await sb.from('billing_invoices').update({
          total_base: mut.roundedSubtotal,
          total_tax: mut.roundedTax,
          total_final: mut.roundedTotal,
        }).eq('id', mut.invId);
        if (invErr) throw new Error(`Error actualizando billing_invoice ${mut.invId}: ${invErr.message}`);
      }

      const { error: audErr } = await sb.from('audit_logs').insert([{
        action: 'UPDATE_orders',
        module: 'orders',
        collaborator_name: 'Sistema (Recálculo Jornada Escenario 626)',
        details: {
          order_id: mut.orderId,
          sequence_id: mut.sequenceId,
          old_total: mut.oldTotal,
          new_total: mut.roundedTotal,
          changed_items: mut.itemUpdates.length,
        },
      }]);
      if (audErr) throw new Error(`Error insertando audit_logs para ${mut.orderId}: ${audErr.message}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
