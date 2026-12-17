import type { SupabaseClient } from '@supabase/supabase-js';
import { ADMIN_EDIT_CUTOFF_HOUR, CATEGORY_MAP } from '@/lib/constants';
import { addBogotaDays, diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { getFamilyRootId, normalizeFamilyBaseUnit } from '@/lib/inventory/familyStockResolver';
import { resolveInitialInventory } from '@/lib/inventory/resolveInitialInventory';
import { computeFrequencyRadar, fetchOrdersWindowPaginated } from '@/lib/orders/frequencyEngine';
import { getOrderReplacementInfo } from '@/lib/orderUtils';
import { normalizeDemandToKg } from '@/lib/procurement/procurementNettingEngine';
import type { CatalogProductRow, CopilotToolDeps } from '@/lib/orders/ordersCopilotTools';

const ORDER_ITEMS_CHUNK_SIZE = 30;
const ORDER_ITEMS_CONCURRENCY = 4;
const ORDERS_PAGE_SIZE = 1000;
const ORDERS_MAX_ROWS = 5000;

function clampTopN(raw: unknown, fallback = 10, max = 20): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function getBogotaHour(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bogota',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const hourStr = parts.find(p => p.type === 'hour')?.value;
  const h = Number(hourStr);
  return Number.isFinite(h) ? (h === 24 ? 0 : h) : null;
}

function resolveCategoryName(rawCategory: string | null | undefined): string {
  const key = String(rawCategory || '').trim();
  if (!key) return 'Sin categoría';
  return CATEGORY_MAP[key.toUpperCase()] || key;
}

async function fetchOrderItemsChunked(
  supabaseAdmin: SupabaseClient,
  orderIds: string[],
  selectCols: string
): Promise<any[]> {
  if (orderIds.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < orderIds.length; i += ORDER_ITEMS_CHUNK_SIZE) {
    chunks.push(orderIds.slice(i, i + ORDER_ITEMS_CHUNK_SIZE));
  }
  const allRows: any[] = [];
  for (let i = 0; i < chunks.length; i += ORDER_ITEMS_CONCURRENCY) {
    const batch = chunks.slice(i, i + ORDER_ITEMS_CONCURRENCY);
    const results = await Promise.all(
      batch.map(chunk =>
        supabaseAdmin.from('order_items').select(selectCols).in('order_id', chunk)
      )
    );
    for (const { data, error } of results) {
      if (error) throw error;
      if (data) allRows.push(...data);
    }
  }
  return allRows;
}

async function fetchOrdersForRange(
  supabaseAdmin: SupabaseClient,
  dateFrom: string,
  dateTo: string
): Promise<any[]> {
  const allRows: any[] = [];
  for (let offset = 0; offset < ORDERS_MAX_ROWS; offset += ORDERS_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select(
        'id, sequence_id, profile_id, status, delivery_date, created_at, subtotal, tax, total, origin_source, admin_notes, logistics_data, profiles(id, company_name, contact_name, parent_id, allow_off_agreement_purchases, override_parent_off_agreement, logistics_data)'
      )
      .gte('delivery_date', dateFrom)
      .lte('delivery_date', dateTo)
      .neq('status', 'cancelled')
      .order('sequence_id', { ascending: false })
      .range(offset, offset + ORDERS_PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data || [];
    allRows.push(...rows);
    if (rows.length < ORDERS_PAGE_SIZE) break;
  }
  return allRows;
}

function normalizeUnitWeight(
  qty: number,
  unit: string | null | undefined,
  prod: CatalogProductRow | undefined
): { kg: number; unitKind: 'KG' | 'UN' } {
  const uom = (unit || prod?.unit_of_measure || 'Kg').trim();
  const baseKind = normalizeFamilyBaseUnit(prod?.unit_of_measure);
  const weightKg = Number(prod?.weight_kg) || 0;

  if (baseKind === 'KG' || /^(kg|kilo|kilos|lb|libra|libras|g|gr|grs|gramo|gramos)$/i.test(uom)) {
    const res = normalizeDemandToKg({
      quantity: qty,
      rawUnit: unit,
      productUom: prod?.unit_of_measure,
      productWeightKg: prod?.weight_kg,
    });
    return { kg: res.effectiveQty, unitKind: 'KG' };
  }
  if (weightKg > 0 && weightKg !== 1) {
    return { kg: qty * weightKg, unitKind: 'KG' };
  }
  return { kg: 0, unitKind: 'UN' };
}

export async function runDailyAnalytics(
  deps: CopilotToolDeps,
  args: Record<string, unknown>,
  getCatalogFn: (sb: SupabaseClient) => Promise<CatalogProductRow[]>
) {
  const { supabaseAdmin, defaultTargetDate } = deps;
  const dateFrom =
    typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
      ? args.date
      : defaultTargetDate;
  const dateTo =
    typeof args.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dateTo) && args.dateTo >= dateFrom
      ? args.dateTo
      : dateFrom;
  const metric =
    args.metric === 'quantity' || args.metric === 'value' || args.metric === 'recurrence'
      ? args.metric
      : 'recurrence';
  const groupByFamily = args.groupByFamily === true;
  const topN = clampTopN(args.topN, 10, 20);
  const includeComparison = args.includeComparison !== false && dateFrom === dateTo;

  const [orders, catalog, cutoffRes] = await Promise.all([
    fetchOrdersForRange(supabaseAdmin, dateFrom, dateTo),
    getCatalogFn(supabaseAdmin),
    supabaseAdmin
      .from('app_settings')
      .select('key, value')
      .in('key', ['cutoff_hour_admin', 'enable_cutoff_admin']),
  ]);

  const byProdId = new Map<string, CatalogProductRow>(catalog.map(p => [p.id, p]));
  const cutoffHourSetting = (cutoffRes.data || []).find((r: any) => r.key === 'cutoff_hour_admin');
  const cutoffHour = Number(cutoffHourSetting?.value) || ADMIN_EDIT_CUTOFF_HOUR;

  const orderIds = orders.map(o => o.id);
  const items = await fetchOrderItemsChunked(
    supabaseAdmin,
    orderIds,
    'order_id, product_id, quantity, unit, unit_price'
  );

  const orderById = new Map<string, any>(orders.map(o => [o.id, o]));

  interface ProdAgg {
    key: string;
    accountingId: string;
    name: string;
    category: string;
    uom: string;
    orderIds: Set<string>;
    clientIds: Set<string>;
    totalKg: number;
    totalUnits: number;
    totalValue: number;
  }

  const prodAggMap = new Map<string, ProdAgg>();
  const clientAggMap = new Map<
    string,
    {
      clientId: string;
      clientName: string;
      orderSequences: number[];
      totalValue: number;
      totalKg: number;
      itemCount: number;
    }
  >();
  const categoryMap = new Map<string, { category: string; totalKg: number; totalValue: number; lineCount: number }>();
  const hourBuckets = new Map<number, number>();
  let postCutoffCount = 0;

  for (const ord of orders) {
    const cId = ord.profile_id || ord.id;
    const prof = Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles;
    const cName = prof?.company_name || prof?.contact_name || 'Cliente';
    const existingClient = clientAggMap.get(cId) || {
      clientId: cId,
      clientName: cName,
      orderSequences: [],
      totalValue: 0,
      totalKg: 0,
      itemCount: 0,
    };
    existingClient.orderSequences.push(ord.sequence_id);
    existingClient.totalValue += Number(ord.total) || 0;
    clientAggMap.set(cId, existingClient);

    const createdBogotaDate = getBogotaDateString(ord.created_at);
    const createdHour = getBogotaHour(ord.created_at);
    if (createdHour !== null) {
      hourBuckets.set(createdHour, (hourBuckets.get(createdHour) || 0) + 1);
      // Pedido programado para targetDate recibido el día anterior después de cutoffHour o el mismo día
      const prevDay = addBogotaDays(ord.delivery_date, -1);
      if ((createdBogotaDate === prevDay && createdHour >= cutoffHour) || createdBogotaDate >= ord.delivery_date) {
        postCutoffCount++;
      }
    }
  }

  for (const it of items) {
    const ord = orderById.get(it.order_id);
    if (!ord) continue;
    const prod = byProdId.get(it.product_id);
    const rootId = groupByFamily && prod ? getFamilyRootId(prod) : it.product_id;
    const displayProd = byProdId.get(rootId) || prod;
    const qty = Number(it.quantity) || 0;
    const unitPrice = Number(it.unit_price) || 0;
    const lineValue = qty * unitPrice;
    const norm = normalizeUnitWeight(qty, it.unit, prod);
    const catName = resolveCategoryName(displayProd?.category);

    const existingProd = prodAggMap.get(rootId) || {
      key: rootId,
      accountingId: `#${displayProd?.accounting_id || '?'}`,
      name: displayProd?.name || 'Producto',
      category: catName,
      uom: displayProd?.unit_of_measure || 'Kg',
      orderIds: new Set<string>(),
      clientIds: new Set<string>(),
      totalKg: 0,
      totalUnits: 0,
      totalValue: 0,
    };
    existingProd.orderIds.add(ord.id);
    existingProd.clientIds.add(ord.profile_id || ord.id);
    if (norm.unitKind === 'KG') existingProd.totalKg += norm.kg;
    else existingProd.totalUnits += qty;
    existingProd.totalValue += lineValue;
    prodAggMap.set(rootId, existingProd);

    const cAgg = clientAggMap.get(ord.profile_id || ord.id);
    if (cAgg) {
      cAgg.totalKg += norm.kg;
      cAgg.itemCount += 1;
    }

    const catAgg = categoryMap.get(catName) || { category: catName, totalKg: 0, totalValue: 0, lineCount: 0 };
    catAgg.totalKg += norm.kg;
    catAgg.totalValue += lineValue;
    catAgg.lineCount += 1;
    categoryMap.set(catName, catAgg);
  }

  const allProds = Array.from(prodAggMap.values()).map(p => ({
    accountingId: p.accountingId,
    name: p.name,
    category: p.category,
    orderCount: p.orderIds.size,
    clientCount: p.clientIds.size,
    totalKg: Math.round(p.totalKg * 100) / 100,
    totalUnits: Math.round(p.totalUnits * 100) / 100,
    totalValue: Math.round(p.totalValue),
  }));

  const sortDesc = (a: (typeof allProds)[0], b: (typeof allProds)[0]) => {
    if (metric === 'quantity') return b.totalKg - a.totalKg || b.totalUnits - a.totalUnits || b.orderCount - a.orderCount;
    if (metric === 'value') return b.totalValue - a.totalValue || b.orderCount - a.orderCount;
    return b.orderCount - a.orderCount || b.clientCount - a.clientCount || b.totalKg - a.totalKg;
  };
  const sortAsc = (a: (typeof allProds)[0], b: (typeof allProds)[0]) => -sortDesc(a, b);

  const topProducts = [...allProds].sort(sortDesc).slice(0, topN);
  const bottomProducts = [...allProds].sort(sortAsc).slice(0, topN);
  const minRecurrenceOrders = allProds.length > 0 ? Math.min(...allProds.map(p => p.orderCount)) : 0;
  const tiedAtMinRecurrenceCount = allProds.filter(p => p.orderCount === minRecurrenceOrders).length;
  const singleClientProductsCount = allProds.filter(p => p.clientCount === 1).length;

  const allClients = Array.from(clientAggMap.values());
  const topClientsByValue = [...allClients]
    .sort((a, b) => b.totalValue - a.totalValue)
    .slice(0, topN)
    .map(c => ({
      clientName: c.clientName,
      orders: c.orderSequences.length,
      totalValue: Math.round(c.totalValue),
      totalKg: Math.round(c.totalKg * 100) / 100,
    }));
  const topClientsByKg = [...allClients]
    .sort((a, b) => b.totalKg - a.totalKg)
    .slice(0, topN)
    .map(c => ({
      clientName: c.clientName,
      orders: c.orderSequences.length,
      totalKg: Math.round(c.totalKg * 100) / 100,
      totalValue: Math.round(c.totalValue),
    }));
  const multipleOrdersSameDateClients = allClients
    .filter(c => c.orderSequences.length > 1)
    .map(c => ({
      clientName: c.clientName,
      orderCount: c.orderSequences.length,
      sequences: c.orderSequences.map(s => `#${s}`),
      totalValue: Math.round(c.totalValue),
    }));

  const categoryBreakdown = Array.from(categoryMap.values())
    .sort((a, b) => b.totalValue - a.totalValue)
    .map(c => ({
      category: c.category,
      totalKg: Math.round(c.totalKg * 100) / 100,
      totalValue: Math.round(c.totalValue),
      lineCount: c.lineCount,
    }));

  const peakHourEntry = Array.from(hourBuckets.entries()).sort((a, b) => b[1] - a[1])[0] || null;
  const totalDayValue = orders.reduce((acc, o) => acc + (Number(o.total) || 0), 0);
  const totalDayKg = allProds.reduce((acc, p) => acc + p.totalKg, 0);

  let comparison: Record<string, unknown> | undefined;
  if (includeComparison) {
    const yesterday = addBogotaDays(dateFrom, -1);
    const lastWeek = addBogotaDays(dateFrom, -7);
    const [yOrders, wOrders] = await Promise.all([
      supabaseAdmin.from('orders').select('id, total').eq('delivery_date', yesterday).neq('status', 'cancelled'),
      supabaseAdmin.from('orders').select('id, total').eq('delivery_date', lastWeek).neq('status', 'cancelled'),
    ]);
    const yList = yOrders.data || [];
    const wList = wOrders.data || [];
    comparison = {
      yesterday: {
        date: yesterday,
        orders: yList.length,
        totalValue: Math.round(yList.reduce((s: number, o: any) => s + (Number(o.total) || 0), 0)),
      },
      sameDayLastWeek: {
        date: lastWeek,
        orders: wList.length,
        totalValue: Math.round(wList.reduce((s: number, o: any) => s + (Number(o.total) || 0), 0)),
      },
    };
  }

  return {
    dateFrom,
    dateTo,
    metric,
    groupByFamily,
    summary: {
      totalOrders: orders.length,
      totalUniqueClients: allClients.length,
      totalUniqueProducts: allProds.length,
      totalKg: Math.round(totalDayKg * 100) / 100,
      totalValue: Math.round(totalDayValue),
      singleClientProductsCount,
      minRecurrenceOrders,
      tiedAtMinRecurrenceCount,
      cutoffHourBogota: cutoffHour,
      postCutoffOrdersCount: postCutoffCount,
      peakEntryHourBogota: peakHourEntry ? `${String(peakHourEntry[0]).padStart(2, '0')}:00 (${peakHourEntry[1]} pedidos)` : null,
    },
    topProducts,
    bottomProducts,
    topClientsByValue,
    topClientsByKg,
    multipleOrdersSameDateClients,
    categoryBreakdown,
    ...(comparison ? { comparison } : {}),
  };
}

export async function runOperationalAnomalies(
  deps: CopilotToolDeps,
  args: Record<string, unknown>,
  getCatalogFn: (sb: SupabaseClient) => Promise<CatalogProductRow[]>
) {
  const { supabaseAdmin, defaultTargetDate, todayBogota } = deps;
  const targetDate =
    typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
      ? args.date
      : defaultTargetDate;
  const expiringWithinDays = Math.min(Math.max(Number(args.expiringWithinDays) || 7, 1), 30);
  const topN = clampTopN(args.topN, 10, 20);

  const histStart = addBogotaDays(targetDate, -56);
  const cutoff48hIso = new Date(Date.now() - 48 * 3600 * 1000).toISOString();

  const [orders, catalog, agreementsRes, sharedSettingsRes, samRes, samClientsRes, draftsRes] =
    await Promise.all([
      fetchOrdersForRange(supabaseAdmin, targetDate, targetDate),
      getCatalogFn(supabaseAdmin),
      supabaseAdmin
        .from('quotes')
        .select('id, quote_number, client_id, client_name, model_snapshot_name, valid_until, status, created_at')
        .in('status', ['agreement', 'expired'])
        .order('created_at', { ascending: false }),
      supabaseAdmin.from('app_settings').select('key, value').ilike('key', 'agreement_clients:%'),
      supabaseAdmin.from('special_agreement_models').select('id, master_quote_id, valid_until'),
      supabaseAdmin.from('special_agreement_model_clients').select('client_id, model_id'),
      supabaseAdmin
        .from('order_drafts')
        .select('id, profile_id, client_detected_name, source_email, email_subject, status, created_at')
        .eq('status', 'pending')
        .gte('created_at', cutoff48hIso)
        .order('created_at', { ascending: true })
        .limit(50),
    ]);

  const byProdId = new Map<string, CatalogProductRow>(catalog.map(p => [p.id, p]));
  const orderIds = orders.map(o => o.id);

  // Fetch order_items, billing_returns, and parent profiles if needed
  const parentIdsNeeded = Array.from(
    new Set(
      orders
        .map(o => (Array.isArray(o.profiles) ? o.profiles[0]?.parent_id : o.profiles?.parent_id))
        .filter((id): id is string => Boolean(id))
    )
  );

  const [items, returnsRows, parentProfsRes] = await Promise.all([
    fetchOrderItemsChunked(
      supabaseAdmin,
      orderIds,
      'id, order_id, product_id, quantity, unit, unit_price, variant_label'
    ),
    orderIds.length > 0
      ? (async () => {
          const all: any[] = [];
          for (let i = 0; i < orderIds.length; i += ORDER_ITEMS_CHUNK_SIZE) {
            const chunk = orderIds.slice(i, i + ORDER_ITEMS_CHUNK_SIZE);
            const { data, error } = await supabaseAdmin
              .from('billing_returns')
              .select('id, order_id, product_id, quantity_returned, calculated_amount, status, reason, source, credit_note_number')
              .in('order_id', chunk);
            if (error) throw error;
            if (data) all.push(...data);
          }
          return all;
        })()
      : Promise.resolve([]),
    parentIdsNeeded.length > 0
      ? supabaseAdmin
          .from('profiles')
          .select('id, company_name, allow_off_agreement_purchases, override_parent_off_agreement, logistics_data')
          .in('id', parentIdsNeeded)
      : Promise.resolve({ data: [] }),
  ]);

  const parentProfMap = new Map<string, any>((parentProfsRes.data || []).map((p: any) => [p.id, p]));
  const allQuotes = agreementsRes.data || [];
  const masterModelByQuoteId = new Map<string, any>();
  for (const sm of samRes.data || []) {
    if (sm.master_quote_id) masterModelByQuoteId.set(sm.master_quote_id, sm);
  }
  const samClientsByClient = new Map<string, string[]>();
  for (const r of samClientsRes.data || []) {
    const sm = (samRes.data || []).find((m: any) => m.id === r.model_id);
    if (sm?.master_quote_id) {
      const arr = samClientsByClient.get(r.client_id) || [];
      arr.push(sm.master_quote_id);
      samClientsByClient.set(r.client_id, arr);
    }
  }
  const sharedClientsMap = new Map<string, string[]>();
  for (const row of sharedSettingsRes.data || []) {
    try {
      const ids: string[] = JSON.parse(row.value || '[]');
      const qId = row.key.replace('agreement_clients:', '');
      for (const cid of ids) {
        const arr = sharedClientsMap.get(cid) || [];
        arr.push(qId);
        sharedClientsMap.set(cid, arr);
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const resolveAgreementForOrder = (prof: any, parentProf: any) => {
    const branchId = prof?.id;
    const parentId = prof?.parent_id;
    const findDirect = (cId: string | undefined) =>
      cId ? allQuotes.find((q: any) => q.client_id === cId && q.status === 'agreement') : null;
    const ag = findDirect(branchId) || findDirect(parentId) || (() => {
      const mId =
        prof?.logistics_data?.active_master_agreement_id ||
        parentProf?.logistics_data?.active_master_agreement_id ||
        samClientsByClient.get(branchId)?.[0] ||
        samClientsByClient.get(parentId)?.[0] ||
        sharedClientsMap.get(branchId)?.[0] ||
        sharedClientsMap.get(parentId)?.[0];
      return mId ? allQuotes.find((q: any) => q.id === mId && q.status === 'agreement') : null;
    })();
    if (!ag) return null;
    const mm = masterModelByQuoteId.get(ag.id);
    const validUntil = mm?.valid_until && String(mm.valid_until) > String(ag.valid_until || '') ? mm.valid_until : ag.valid_until;
    return { ...ag, valid_until: validUntil };
  };

  // Load quote_items for active agreements used by today's orders
  const resolvedAgreementByOrderId = new Map<string, any>();
  const activeQuoteIds = new Set<string>();
  for (const ord of orders) {
    const prof = Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles;
    const parentProf = prof?.parent_id ? parentProfMap.get(prof.parent_id) : null;
    const ag = resolveAgreementForOrder(prof, parentProf);
    if (ag) {
      resolvedAgreementByOrderId.set(ord.id, ag);
      activeQuoteIds.add(ag.id);
    }
  }

  const quotePriceMap = new Map<string, Map<string, number>>();
  for (const qId of activeQuoteIds) {
    const { data: qItems } = await supabaseAdmin
      .from('quote_items')
      .select('product_id, unit_price')
      .eq('quote_id', qId);
    const m = new Map<string, number>();
    for (const qi of qItems || []) {
      m.set(qi.product_id, Number(qi.unit_price));
    }
    quotePriceMap.set(qId, m);
  }

  const priceDiscrepancies: any[] = [];
  const duplicateLineItems: any[] = [];
  const expiringOrExpiredAgreementsMap = new Map<string, any>();
  const pendingApprovalOrders: any[] = [];
  const pqrAndReplacements: any[] = [];

  const orderMap = new Map<string, any>(orders.map(o => [o.id, o]));
  const itemsByOrder = new Map<string, any[]>();
  for (const it of items) {
    const arr = itemsByOrder.get(it.order_id) || [];
    arr.push(it);
    itemsByOrder.set(it.order_id, arr);
  }

  for (const ord of orders) {
    const prof = Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles;
    const parentProf = prof?.parent_id ? parentProfMap.get(prof.parent_id) : null;
    const clientName = prof?.company_name || prof?.contact_name || 'Cliente';
    const repInfo = getOrderReplacementInfo(ord);
    const isGift = Boolean(ord.logistics_data?.is_gift_remission);
    const isOffSplit = Boolean(ord.logistics_data?.is_off_agreement_split);

    if (ord.status === 'pending_approval') {
      pendingApprovalOrders.push({
        sequenceId: `#${ord.sequence_id}`,
        clientName,
        total: Math.round(Number(ord.total) || 0),
        originSource: ord.origin_source || 'unknown',
      });
    }

    if (repInfo.isReplacement) {
      pqrAndReplacements.push({
        type: 'REPOSICION',
        sequenceId: `#${ord.sequence_id}`,
        parentSequence: repInfo.parentSequenceId ? `#${repInfo.parentSequenceId}` : null,
        clientName,
        total: Math.round(Number(ord.total) || 0),
      });
    }

    const ag = resolvedAgreementByOrderId.get(ord.id);
    if (ag?.valid_until) {
      const endStr = String(ag.valid_until).split('T')[0];
      const daysLeft = diffBogotaDays(todayBogota, endStr);
      if (daysLeft <= expiringWithinDays && !expiringOrExpiredAgreementsMap.has(ag.id)) {
        expiringOrExpiredAgreementsMap.set(ag.id, {
          quoteNumber: `#${ag.quote_number}`,
          clientName: ag.client_name,
          validUntil: endStr,
          daysRemaining: daysLeft,
          statusLabel: daysLeft < 0 ? 'VENCIDO' : 'POR_VENCER',
        });
      }
    }

    const ordItems = itemsByOrder.get(ord.id) || [];
    // Duplicate line check by (order_id, product_id, unit, variant_label)
    const seenKeys = new Map<string, number>();
    for (const it of ordItems) {
      const k = `${it.product_id}::${(it.unit || '').toLowerCase()}::${(it.variant_label || '').toLowerCase()}`;
      seenKeys.set(k, (seenKeys.get(k) || 0) + 1);
    }
    for (const [k, count] of seenKeys.entries()) {
      if (count > 1) {
        const [pId] = k.split('::');
        const prod = byProdId.get(pId);
        duplicateLineItems.push({
          sequenceId: `#${ord.sequence_id}`,
          clientName,
          accountingId: `#${prod?.accounting_id || '?'}`,
          productName: prod?.name || pId,
          occurrencesInOrder: count,
        });
      }
    }

    // Price discrepancy check vs active agreement (exclude replacements, gifts, and Pedido B off-agreement split in $0)
    if (ag && !repInfo.isReplacement && !isGift) {
      const agPrices = quotePriceMap.get(ag.id);
      if (agPrices) {
        for (const it of ordItems) {
          const itemPrice = Number(it.unit_price) || 0;
          if (isOffSplit && itemPrice === 0) continue;
          const agreed = agPrices.get(it.product_id);
          if (agreed !== undefined && Math.abs(itemPrice - agreed) > 1) {
            const prod = byProdId.get(it.product_id);
            priceDiscrepancies.push({
              sequenceId: `#${ord.sequence_id}`,
              clientName,
              accountingId: `#${prod?.accounting_id || '?'}`,
              productName: prod?.name || it.product_id,
              orderPrice: itemPrice,
              agreedPrice: agreed,
              diff: Math.round(itemPrice - agreed),
              quoteNumber: `#${ag.quote_number}`,
            });
          }
        }
      }
    }
  }

  for (const ret of returnsRows) {
    const ord = orderMap.get(ret.order_id);
    const prof = ord ? (Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles) : null;
    const prod = byProdId.get(ret.product_id);
    pqrAndReplacements.push({
      type: 'DEVOLUCION_PQR',
      sequenceId: ord ? `#${ord.sequence_id}` : ret.order_id,
      clientName: prof?.company_name || prof?.contact_name || 'Cliente',
      accountingId: `#${prod?.accounting_id || '?'}`,
      productName: prod?.name || ret.product_id,
      quantityReturned: Number(ret.quantity_returned) || 0,
      calculatedAmount: Math.round(Number(ret.calculated_amount) || 0),
      status: ret.status,
      reason: String(ret.reason || '').slice(0, 120),
    });
  }

  // Atypical quantities: compare today's items against 8-week history for same client+product (min 3 prior orders)
  const atypicalQuantities: any[] = [];
  if (orders.length > 0) {
    const clientIdsToday = Array.from(new Set(orders.map(o => o.profile_id).filter(Boolean)));
    const { data: histOrders } = await supabaseAdmin
      .from('orders')
      .select('id, profile_id')
      .in('profile_id', clientIdsToday)
      .gte('delivery_date', histStart)
      .lt('delivery_date', targetDate)
      .neq('status', 'cancelled');

    const histOrderClient = new Map<string, string>((histOrders || []).map((o: any) => [o.id, o.profile_id]));
    const histItems = await fetchOrderItemsChunked(
      supabaseAdmin,
      (histOrders || []).map((o: any) => o.id),
      'order_id, product_id, quantity'
    );

    const histStats = new Map<string, { sum: number; count: number }>();
    for (const hi of histItems) {
      const cId = histOrderClient.get(hi.order_id);
      if (!cId) continue;
      const key = `${cId}::${hi.product_id}`;
      const cur = histStats.get(key) || { sum: 0, count: 0 };
      cur.sum += Number(hi.quantity) || 0;
      cur.count += 1;
      histStats.set(key, cur);
    }

    for (const ord of orders) {
      if (!ord.profile_id) continue;
      const prof = Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles;
      const clientName = prof?.company_name || prof?.contact_name || 'Cliente';
      for (const it of itemsByOrder.get(ord.id) || []) {
        const qty = Number(it.quantity) || 0;
        const st = histStats.get(`${ord.profile_id}::${it.product_id}`);
        if (st && st.count >= 3) {
          const avg = st.sum / st.count;
          if (avg > 0 && qty >= avg * 3) {
            const prod = byProdId.get(it.product_id);
            atypicalQuantities.push({
              sequenceId: `#${ord.sequence_id}`,
              clientName,
              accountingId: `#${prod?.accounting_id || '?'}`,
              productName: prod?.name || it.product_id,
              todayQty: qty,
              avg8WeeksQty: Math.round(avg * 100) / 100,
              ratio: Math.round((qty / avg) * 10) / 10,
              unit: it.unit || prod?.unit_of_measure || 'Kg',
            });
          }
        }
      }
    }
  }

  const nowMs = Date.now();
  const stalePendingDrafts = (draftsRes.data || []).map((d: any) => {
    const ageHours = Math.round(((nowMs - new Date(d.created_at).getTime()) / 3600000) * 10) / 10;
    return {
      draftId: String(d.id).slice(0, 8),
      clientDetected: d.client_detected_name || d.source_email || 'Sin identificar',
      subject: d.email_subject || '',
      ageHours,
    };
  });

  return {
    targetDate,
    summary: {
      totalOrdersChecked: orders.length,
      priceDiscrepanciesCount: priceDiscrepancies.length,
      expiringOrExpiredAgreementsCount: expiringOrExpiredAgreementsMap.size,
      duplicateLineItemsCount: duplicateLineItems.length,
      atypicalQuantitiesCount: atypicalQuantities.length,
      pendingApprovalOrdersCount: pendingApprovalOrders.length,
      pendingApprovalTotalValue: pendingApprovalOrders.reduce((s, o) => s + o.total, 0),
      pendingEmailDraftsCount: stalePendingDrafts.length,
      pqrAndReplacementsCount: pqrAndReplacements.length,
    },
    priceDiscrepancies: priceDiscrepancies.slice(0, topN),
    expiringOrExpiredAgreements: Array.from(expiringOrExpiredAgreementsMap.values()).slice(0, topN),
    duplicateLineItems: duplicateLineItems.slice(0, topN),
    atypicalQuantities: atypicalQuantities.sort((a, b) => b.ratio - a.ratio).slice(0, topN),
    pendingApprovalOrders: pendingApprovalOrders.slice(0, topN),
    stalePendingDrafts: stalePendingDrafts.slice(0, topN),
    pqrAndReplacements: pqrAndReplacements.slice(0, topN),
  };
}

export async function runInventoryGaps(
  deps: CopilotToolDeps,
  args: Record<string, unknown>,
  getCatalogFn: (sb: SupabaseClient) => Promise<CatalogProductRow[]>,
  convertStockFn: (rawStock: number, memberUom: string | null | undefined, targetBaseUnit: 'KG' | 'CJ' | 'DOC' | 'UN') => number
) {
  const { supabaseAdmin, defaultTargetDate } = deps;
  const targetDate =
    typeof args.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.targetDate)
      ? args.targetDate
      : defaultTargetDate;
  const topN = clampTopN(args.topN, 10, 20);
  const minSurplusQty = Math.max(Number(args.minSurplusQty) || 5, 0);

  const [invRes, orders, catalog] = await Promise.all([
    resolveInitialInventory({ supabase: supabaseAdmin, targetDate }),
    fetchOrdersForRange(supabaseAdmin, targetDate, targetDate),
    getCatalogFn(supabaseAdmin),
  ]);

  const byProdId = new Map<string, CatalogProductRow>(catalog.map(p => [p.id, p]));
  const items = await fetchOrderItemsChunked(
    supabaseAdmin,
    orders.map(o => o.id),
    'order_id, product_id, quantity, unit'
  );

  // Consolidate stock by family root
  const familyStock = new Map<
    string,
    { root: CatalogProductRow; baseUnit: 'KG' | 'CJ' | 'DOC' | 'UN'; stock: number; demand: number; orderIds: Set<string> }
  >();

  const ensureFamily = (prod: CatalogProductRow) => {
    const rootId = getFamilyRootId(prod);
    const rootProd = byProdId.get(rootId) || prod;
    const baseUnit = normalizeFamilyBaseUnit(rootProd.unit_of_measure);
    let entry = familyStock.get(rootId);
    if (!entry) {
      entry = { root: rootProd, baseUnit, stock: 0, demand: 0, orderIds: new Set() };
      familyStock.set(rootId, entry);
    }
    return entry;
  };

  for (const prod of catalog) {
    const raw = Number(invRes.stockMap[prod.id]) || 0;
    if (raw !== 0) {
      const entry = ensureFamily(prod);
      entry.stock += convertStockFn(raw, prod.unit_of_measure, entry.baseUnit);
    }
  }

  for (const it of items) {
    const prod = byProdId.get(it.product_id);
    if (!prod) continue;
    const entry = ensureFamily(prod);
    const qty = Number(it.quantity) || 0;
    const uom = (it.unit || prod.unit_of_measure || 'Kg').trim();
    if (entry.baseUnit === 'KG') {
      const norm = normalizeDemandToKg({
        quantity: qty,
        rawUnit: it.unit,
        productUom: prod.unit_of_measure,
        productWeightKg: prod.weight_kg,
      });
      entry.demand += norm.effectiveQty;
    } else {
      entry.demand += qty;
    }
    entry.orderIds.add(it.order_id);
  }

  const rows = Array.from(familyStock.values()).map(e => ({
    accountingId: `#${e.root.accounting_id || '?'}`,
    name: e.root.name,
    category: resolveCategoryName(e.root.category),
    baseUnit: e.baseUnit,
    stockAvailable: Math.round(e.stock * 100) / 100,
    demandQty: Math.round(e.demand * 100) / 100,
    netBalance: Math.round((e.stock - e.demand) * 100) / 100,
    shortageToBuy: Math.max(0, Math.round((e.demand - e.stock) * 100) / 100),
    ordersCount: e.orderIds.size,
  }));

  const topShortages = rows
    .filter(r => r.shortageToBuy > 0)
    .sort((a, b) => b.shortageToBuy - a.shortageToBuy)
    .slice(0, topN);

  const topSurplusNoDemand = rows
    .filter(r => r.demandQty === 0 && r.stockAvailable >= minSurplusQty)
    .sort((a, b) => b.stockAvailable - a.stockAvailable)
    .slice(0, topN);

  return {
    targetDate,
    inventoryMeta: {
      sourceKind: invRes.sourceKind,
      sourceDate: invRes.sourceDate,
      isOfficialLocked: invRes.isOfficialLocked,
      lastOperatedDate: invRes.lastOperatedDate,
    },
    summary: {
      familiesWithShortage: rows.filter(r => r.shortageToBuy > 0).length,
      familiesWithSurplusNoDemand: rows.filter(r => r.demandQty === 0 && r.stockAvailable >= minSurplusQty).length,
    },
    topShortages,
    topSurplusNoDemand,
  };
}

export async function runMissingClients(deps: CopilotToolDeps, args: Record<string, unknown>) {
  const { supabaseAdmin, defaultTargetDate } = deps;
  const targetDate =
    typeof args.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.targetDate)
      ? args.targetDate
      : defaultTargetDate;
  const topN = clampTopN(args.topN, 15, 25);

  const now = new Date();
  const histStart = addBogotaDays(targetDate, -56);
  const cutoff48hIso = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();

  const [profilesRes, recentOrders, draftsRes] = await Promise.all([
    supabaseAdmin
      .from('profiles')
      .select('id, company_name, contact_name, email, role, is_active, logistics_data')
      .eq('role', 'b2b_client')
      .eq('is_active', true),
    fetchOrdersWindowPaginated(supabaseAdmin, histStart),
    supabaseAdmin
      .from('order_drafts')
      .select('id, profile_id, client_detected_name, source_email, email_subject, status, created_at, extracted_items')
      .gte('created_at', cutoff48hIso)
      .limit(250),
  ]);

  if (profilesRes.error) throw profilesRes.error;
  if (draftsRes.error) throw draftsRes.error;

  const radar = computeFrequencyRadar({
    targetDate,
    profiles: profilesRes.data || [],
    recentOrders,
    recentDrafts: draftsRes.data || [],
    now,
  });

  return {
    targetDate: radar.targetDate,
    weekdayName: radar.weekdayName,
    summary: radar.summary,
    missingClients: radar.anomalies.slice(0, topN).map(c => ({
      clientName: c.clientName,
      email: c.email,
      status: c.status,
      isOverdue: c.isOverdue,
      expectedReason: c.expectedReason,
      historicalHits: c.historicalHits,
      historicalWeeks: c.historicalWeeks,
      historicalRatePct: c.historicalRatePct,
      avgOrderTimeBogota: c.avgOrderTimeBogota,
      pendingDraftSubject: c.pendingDraft?.subject || null,
    })),
  };
}
