import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

export function getBogotaDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function loadSandboxEnv() {
  const envPath = path.resolve(process.cwd(), '.env.sandbox');
  if (!fs.existsSync(envPath)) {
    throw new Error('[SANDBOX ABORT] No existe .env.sandbox en la raiz del proyecto.');
  }
  return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
}

export function createStrictSandboxClients({ includeReadOnlyProd = false } = {}) {
  const sbxEnv = loadSandboxEnv();
  const sbxUrl = String(sbxEnv.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const sbxKey = String(sbxEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const sbxMode = String(sbxEnv.NEXT_PUBLIC_SANDBOX_MODE || '').trim();

  if (
    !sbxUrl ||
    !sbxUrl.includes('xqhjlfhjnnrmwvklppsh') ||
    sbxUrl.includes('csqurhdykbalvlnpowcz') ||
    sbxMode !== 'true' ||
    !sbxKey
  ) {
    throw new Error('[SANDBOX ABORT] Triple candado Sandbox fallido.');
  }

  const sbx = createClient(sbxUrl, sbxKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (!includeReadOnlyProd) {
    return { sbx, sbxEnv, sbxUrl };
  }

  const prodPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(prodPath)) {
    throw new Error('[SANDBOX ABORT] No existe .env.local para lectura de Produccion.');
  }
  const prodEnv = dotenv.parse(fs.readFileSync(prodPath, 'utf8'));
  const prodUrl = String(prodEnv.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const prodKey = String(prodEnv.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!prodUrl || prodUrl === sbxUrl || !prodUrl.includes('csqurhdykbalvlnpowcz') || !prodKey) {
    throw new Error('[SANDBOX ABORT] Validacion de lectura de Produccion fallida.');
  }

  const prod = createClient(prodUrl, prodKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return { sbx, prod, sbxEnv, sbxUrl };
}

export async function fetchAll(client, table, select = '*', filterFn = null) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    let q = client.from(table).select(select).range(from, from + 999);
    if (filterFn) q = filterFn(q);
    const { data, error } = await q;
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return all;
}
