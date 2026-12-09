import fs from 'node:fs';
import { getBogotaDateString, addBogotaDays, getBogotaDayRangeUtcIso } from '../src/lib/dateUtils.ts';

function readEnv(filePath) {
  return Object.fromEntries(
    fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      })
  );
}

const prod = readEnv('.env.local');
const sbx = readEnv('.env.sandbox');

if (!prod.NEXT_PUBLIC_SUPABASE_URL || !prod.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing Prod credentials in .env.local');
}
if (!sbx.NEXT_PUBLIC_SUPABASE_URL || !sbx.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Missing Sandbox credentials in .env.sandbox');
}
if (prod.NEXT_PUBLIC_SUPABASE_URL === sbx.NEXT_PUBLIC_SUPABASE_URL) {
  throw new Error('SAFETY ABORT: Prod and Sandbox URLs are identical');
}

const prodHeaders = {
  apikey: prod.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${prod.SUPABASE_SERVICE_ROLE_KEY}`,
  'Content-Type': 'application/json',
};

const sbxHeaders = {
  apikey: sbx.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${sbx.SUPABASE_SERVICE_ROLE_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'resolution=merge-duplicates,return=minimal',
};

async function fetchJson(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GET ${url} failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

async function fetchAllJson(url, headers, pageSize = 1000) {
  const all = [];
  let offset = 0;
  while (true) {
    const res = await fetch(url, {
      headers: {
        ...headers,
        Range: `${offset}-${offset + pageSize - 1}`,
      },
    });
    if (!res.ok) {
      throw new Error(`GET ${url} [Range ${offset}-${offset + pageSize - 1}] failed (${res.status}): ${await res.text()}`);
    }
    const chunk = await res.json();
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

async function upsertRows(table, rows, onConflict = 'id') {
  if (!rows || rows.length === 0) return 0;
  const batchSize = 100;
  const strippedCols = new Set();
  for (let i = 0; i < rows.length; i += batchSize) {
    let chunk = rows.slice(i, i + batchSize).map((r) => {
      if (strippedCols.size === 0) return r;
      const copy = { ...r };
      for (const col of strippedCols) delete copy[col];
      return copy;
    });

    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await fetch(
        `${sbx.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`,
        {
          method: 'POST',
          headers: sbxHeaders,
          body: JSON.stringify(chunk),
        }
      );
      if (res.ok) break;
      const errText = await res.text();
      const match = res.status === 400 ? errText.match(/Could not find the '([^']+)' column/) : null;
      if (match && match[1] && !strippedCols.has(match[1])) {
        strippedCols.add(match[1]);
        console.warn(`[SYNC] Omitiendo columna ausente en Sandbox (${table}.${match[1]})`);
        chunk = chunk.map((r) => {
          const copy = { ...r };
          delete copy[match[1]];
          return copy;
        });
        continue;
      }
      throw new Error(`UPSERT ${table} failed (${res.status}): ${errText}`);
    }
  }
  return rows.length;
}

async function main() {
  const todayBogota = getBogotaDateString();
  const yesterdayBogota = addBogotaDays(todayBogota, -1);
  const { startUtcIso: yesterdayStartUtc } = getBogotaDayRangeUtcIso(yesterdayBogota);

  console.log(`[SYNC] Hoy Bogotá: ${todayBogota} | Ayer: ${yesterdayBogota}`);

  // 1. Copy orders from Prod (delivery_date >= todayBogota, non-cancelled) forced to pending_approval
  const prodOrders = await fetchAllJson(
    `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/orders?delivery_date=gte.${todayBogota}&status=neq.cancelled&select=*&order=id.asc`,
    prodHeaders
  );
  console.log(`[SYNC] Pedidos en Prod >= ${todayBogota}: ${prodOrders.length}`);

  if (prodOrders.length > 0) {
    // Ensure referenced profiles exist in Sandbox (in case a new B2C client ordered in Prod)
    const profileIds = Array.from(new Set(prodOrders.map((o) => o.profile_id).filter(Boolean)));
    if (profileIds.length > 0) {
      const prodProfiles = await fetchJson(
        `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/profiles?id=in.(${profileIds.join(',')})&select=*`,
        prodHeaders
      );
      const sbxProfiles = await fetchJson(
        `${sbx.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/profiles?id=in.(${profileIds.join(',')})&select=id`,
        sbxHeaders
      );
      const existingProfileSet = new Set(sbxProfiles.map((p) => p.id));
      const missingProfiles = prodProfiles.filter((p) => !existingProfileSet.has(p.id));
      if (missingProfiles.length > 0) {
        await upsertRows('profiles', missingProfiles, 'id');
        console.log(`[SYNC] Perfiles faltantes clonados: ${missingProfiles.length}`);
      }
    }

    const ordersForSandbox = prodOrders.map((o) => ({
      ...o,
      status: 'pending_approval',
      billing_cut_id: null,
      invoice_id: null,
    }));
    await upsertRows('orders', ordersForSandbox, 'id');

    const orderIds = prodOrders.map((o) => o.id);
    const prodItems = [];
    const orderIdChunkSize = 40;
    for (let i = 0; i < orderIds.length; i += orderIdChunkSize) {
      const idSlice = orderIds.slice(i, i + orderIdChunkSize);
      const chunkItems = await fetchAllJson(
        `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/order_items?order_id=in.(${idSlice.join(',')})&select=*&order=id.asc`,
        prodHeaders
      );
      prodItems.push(...chunkItems);
    }

    // Ensure referenced products exist in Sandbox
    const productIds = Array.from(new Set(prodItems.map((it) => it.product_id).filter(Boolean)));
    if (productIds.length > 0) {
      const sbxProducts = await fetchJson(
        `${sbx.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/products?id=in.(${productIds.join(',')})&select=id`,
        sbxHeaders
      );
      const existingProdSet = new Set(sbxProducts.map((p) => p.id));
      const missingProdIds = productIds.filter((id) => !existingProdSet.has(id));
      if (missingProdIds.length > 0) {
        const prodProducts = await fetchJson(
          `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/products?id=in.(${missingProdIds.join(',')})&select=*`,
          prodHeaders
        );
        await upsertRows('products', prodProducts, 'id');
        console.log(`[SYNC] Productos faltantes clonados: ${prodProducts.length}`);
      }
    }

    await upsertRows('order_items', prodItems, 'id');
    console.log(`[SYNC] Orders (${ordersForSandbox.length}) y OrderItems (${prodItems.length}) sincronizados en pending_approval.`);
  }

  // 2. Copy latest daily_inventory_closings (closing_date >= yesterdayBogota)
  const prodClosings = await fetchJson(
    `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/daily_inventory_closings?closing_date=gte.${yesterdayBogota}&select=*`,
    prodHeaders
  );
  if (prodClosings.length > 0) {
    await upsertRows('daily_inventory_closings', prodClosings, 'id');
    console.log(`[SYNC] Cierres daily_inventory_closings clonados: ${prodClosings.length} (${prodClosings.map((c) => c.closing_date).join(', ')})`);
  } else {
    console.log('[SYNC] Sin daily_inventory_closings nuevos en Prod >= ayer.');
  }

  // 3. Copy blind_count / blind_count_shift_close movements from yesterdayBogota onward
  const prodMovements = await fetchAllJson(
    `${prod.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/inventory_movements?created_at=gte.${encodeURIComponent(yesterdayStartUtc)}&reference_type=in.(blind_count,blind_count_shift_close)&select=*&order=id.asc`,
    prodHeaders
  );
  if (prodMovements.length > 0) {
    await upsertRows('inventory_movements', prodMovements, 'id');
    console.log(`[SYNC] Movimientos de conteo a ciegas clonados: ${prodMovements.length}`);
  }

  console.log('[SYNC] Completado con éxito.');
}

main().catch((err) => {
  console.error('[SYNC ERROR]', err.message || err);
  process.exit(1);
});
