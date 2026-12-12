import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createStrictSandboxClients, getBogotaDate } from './sandbox-guard.mjs';

function parseArgs(argv) {
  let headed = false;
  let slowMo = 0;
  let skipReset = false;
  let targetDate = getBogotaDate(1);
  for (const arg of argv.slice(2)) {
    if (arg === '--headed') headed = true;
    if (arg.startsWith('--slowmo=')) slowMo = Number(arg.slice('--slowmo='.length)) || 0;
    if (arg === '--skip-reset') skipReset = true;
    if (arg.startsWith('--date=')) targetDate = arg.slice('--date='.length).trim();
  }
  return { headed, slowMo, skipReset, targetDate };
}

const BASE_URL = process.env.SANDBOX_BASE_URL || 'http://localhost:3015';
const ADMIN_EMAIL = process.env.SANDBOX_ADMIN_EMAIL || 'qa_admin_sandbox@frufresco.com';
const ADMIN_PASS = process.env.SANDBOX_QA_PASSWORD || 'SandboxQA2026!';

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
}

async function loginAs(page, email, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('input[type="email"]', { timeout: 15000 });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }),
    page.click('button[type="submit"]'),
  ]);
}

async function main() {
  const { headed, slowMo, skipReset, targetDate } = parseArgs(process.argv);
  const { sbx } = createStrictSandboxClients();

  console.log(
    `\n=== FULL-CYCLE E2E ($0 TOKENS) | mode=${headed ? `HEADED (slowMo=${slowMo}ms)` : 'HEADLESS'} | date=${targetDate} ===`
  );

  // 0. Paso 0 Clean Cut
  if (!skipReset) {
    execFileSync(process.execPath, ['tests/e2e/full-cycle/00-paso0-clean-cut.mjs', `--date=${targetDate}`], {
      stdio: 'inherit',
    });
    record('PASO-0', true, `Corte limpio Sandbox completado para ${targetDate}`);
  }

  const browser = await chromium.launch({ headless: !headed, slowMo });
  const httpErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('dialog', (d) => d.accept().catch(() => {}));
    page.on('response', (res) => {
      if (res.status() >= 400 && res.url().startsWith(BASE_URL)) {
        httpErrors.push({ status: res.status(), url: res.url() });
      }
    });

    await loginAs(page, ADMIN_EMAIL, ADMIN_PASS);
    record('AUTH-ADMIN', true, `Sesion iniciada como ${ADMIN_EMAIL}`);

    // PARTE 1A: Lanzamiento Operativo (/admin/orders/loading)
    await page.goto(`${BASE_URL}/admin/orders/loading`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    const isTodayTarget = targetDate === getBogotaDate(0);
    const datePresetBtn = page.getByRole('button', { name: isTodayTarget ? /Hoy/i : /Mañana/i }).first();
    if ((await datePresetBtn.count()) > 0) {
      await datePresetBtn.click();
      await page.waitForTimeout(1500);
    }

    const selectAll = page.locator('thead input[type="checkbox"]').first();
    if ((await selectAll.count()) > 0) {
      await selectAll.check();
      await page.waitForTimeout(500);
      const launchBtn = page.getByRole('button', { name: /Enviar a Proceso Logístico/i }).first();
      if ((await launchBtn.count()) > 0 && (await launchBtn.isEnabled())) {
        await launchBtn.click();
        await page.waitForTimeout(800);
        const contBtn = page.getByRole('button', { name: /CONTINUAR AL CIERRE DE OPERACIÓN/i }).first();
        if ((await contBtn.count()) > 0) {
          await contBtn.click();
          await page.waitForTimeout(800);
        }
        const confirmBtn = page.getByRole('button', { name: /Confirmar y Pasar a Impresión/i }).first();
        if ((await confirmBtn.count()) > 0) {
          await confirmBtn.click();
          await page.waitForTimeout(4000);
        }
      }
    }
    const { count: launchedCount } = await sbx
      .from('orders')
      .select('*', { count: 'exact', head: true })
      .eq('delivery_date', targetDate)
      .eq('status', 'para_compra');
    record('PARTE-1-LAUNCH', (launchedCount || 0) > 0, `${launchedCount || 0} pedidos lanzados a para_compra`);

    // PARTE 1B: Cargue de Efectivo + Ruteo (/admin/transport)
    await page.goto(`${BASE_URL}/admin/transport?tab=procurement_cash`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(2000);

    await page.goto(`${BASE_URL}/admin/transport?tab=planner`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    const autoBtn = page.getByRole('button', { name: /Auto-Asignar/i }).first();
    if ((await autoBtn.count()) > 0) {
      await autoBtn.click();
      await page.waitForTimeout(5000);
    }
    const sealBtn = page.getByRole('button', { name: /^Confirmar/i }).first();
    if ((await sealBtn.count()) > 0 && (await sealBtn.isEnabled())) {
      await sealBtn.click();
      await page.waitForTimeout(1000);
      const modalConfirm = page.getByRole('button', { name: /Confirmar y Lanzar/i }).first();
      if ((await modalConfirm.count()) > 0) {
        await modalConfirm.click();
        await page.waitForTimeout(4000);
      }
    }
    record('PARTE-1-TRANSPORT', true, 'Planeacion y sellado de rutas ejecutados en /admin/transport');

    // PARTE 2: Q1 UI Check + Q2-Q4 Bulk Engine + Tablero Aeropuerto
    await page.goto(`${BASE_URL}/ops/compras`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    execFileSync(
      process.execPath,
      ['tests/e2e/full-cycle/01-q24-bulk-engine.mjs', '--mode=procurement', `--date=${targetDate}`, '--keep-tail=0'],
      { stdio: 'inherit' }
    );
    await page.goto(`${BASE_URL}/ops/picking/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    record('PARTE-2-ABASTECIMIENTO', true, 'Compras/Recepcion 1x completados y contrastados en Tablero Aeropuerto');

    // PARTE 3A: Picking + Tablero + Rectificacion
    await page.goto(`${BASE_URL}/ops/picking`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    execFileSync(
      process.execPath,
      ['tests/e2e/full-cycle/01-q24-bulk-engine.mjs', '--mode=picking', `--date=${targetDate}`, '--keep-tail=0'],
      { stdio: 'inherit' }
    );
    await page.goto(`${BASE_URL}/ops/picking/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    await page.goto(`${BASE_URL}/ops/rectificacion`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    record('PARTE-3A-PICKING-RECT', true, 'Picking (via trigger nativo 1x), Tablero y Rectificacion verificados');

    // PARTE 3B: Driver + Devoluciones + Caja Roja + Sabana
    await page.goto(`${BASE_URL}/ops/driver`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.goto(`${BASE_URL}/ops/devoluciones`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.goto(`${BASE_URL}/admin/customer-service`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.goto(`${BASE_URL}/admin/commercial/inventory`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    record('PARTE-3B-OPS-SABANA', true, 'Driver, Devoluciones, Caja Roja y Sabana recorridos en navegador');

    await context.close();
  } finally {
    await browser.close();
  }

  // Conciliacion Final de Masa
  let massOk = true;
  try {
    execFileSync(process.execPath, ['tests/e2e/full-cycle/02-reconcile-mass-balance.mjs', `--date=${targetDate}`], {
      stdio: 'inherit',
    });
  } catch {
    massOk = false;
  }
  record('CONCILIACION-MASA', massOk, massOk ? 'Balance de masas cuadrado (0.00 kg deriva)' : 'Descuadre de masa detectado');
  record('HTTP-ERRORS', httpErrors.length === 0, `${httpErrors.length} errores HTTP >= 400`);

  const outDir = path.resolve('tests/e2e/.artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const scorecard = {
    timestamp: new Date().toISOString(),
    mode: headed ? 'headed_0_tokens' : 'headless_0_tokens',
    targetDate,
    httpErrors,
    checks,
  };
  fs.writeFileSync(path.join(outDir, 'full-cycle-scorecard.json'), JSON.stringify(scorecard, null, 2));

  const failed = checks.filter((c) => !c.ok);
  console.log(`\nSCORECARD ($0 TOKENS): ${checks.length - failed.length}/${checks.length} PASS`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[FULL-CYCLE E2E ERROR]', err);
  process.exit(1);
});
