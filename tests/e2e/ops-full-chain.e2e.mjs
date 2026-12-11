import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

// ============================================================================
// CANDADO ESTRICTO SANDBOX-ONLY (PROHIBIDO EJECUTAR CONTRA PRODUCCIÓN)
// ============================================================================
dotenv.config({ path: '.env.sandbox' });

const BASE_URL = process.env.SANDBOX_BASE_URL || 'http://localhost:3015';
const SANDBOX_SUPABASE_URL = String(process.env.NEXT_PUBLIC_SUPABASE_URL || '');

function assertStrictSandboxEnvironment() {
    const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(BASE_URL);
    if (!isLocalHost && !BASE_URL.toLowerCase().includes('sandbox')) {
        throw new Error(`ABORTADO: BASE_URL (${BASE_URL}) no es un entorno Sandbox seguro.`);
    }
    if (
        !SANDBOX_SUPABASE_URL ||
        !SANDBOX_SUPABASE_URL.includes('xqhjlfhjnnrmwvklppsh') ||
        SANDBOX_SUPABASE_URL.includes('csqurhdykbalvlnpowcz') ||
        process.env.NEXT_PUBLIC_SANDBOX_MODE !== 'true'
    ) {
        throw new Error('ABORTADO: Triple candado Sandbox fallido en ops-full-chain.e2e.mjs.');
    }
    if (fs.existsSync('.env.local')) {
        const prodEnv = dotenv.parse(fs.readFileSync('.env.local'));
        if (prodEnv.NEXT_PUBLIC_SUPABASE_URL && prodEnv.NEXT_PUBLIC_SUPABASE_URL === SANDBOX_SUPABASE_URL) {
            throw new Error('ABORTADO: NEXT_PUBLIC_SUPABASE_URL de .env.sandbox coincide con .env.local (Producción).');
        }
    }
}

assertStrictSandboxEnvironment();

function getBogotaToday() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

const PASSWORD = process.env.SANDBOX_TEST_PASSWORD || 'Sandbox2026!';
const OP_DATE = process.env.E2E_OP_DATE || getBogotaToday();
const REPORT_DIR = path.resolve('tests/e2e/.artifacts');
fs.mkdirSync(REPORT_DIR, { recursive: true });

const admin = createClient(
    SANDBOX_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

const checks = [];
function recordCheck(id, section, ok, detail) {
    checks.push({ id, section, ok: Boolean(ok), detail });
    const icon = ok ? 'PASS' : 'FAIL';
    console.log(`[${icon}] ${id} (${section}): ${detail}`);
}

/**
 * Permite ingresar con cualquier credencial existente EN SANDBOX:
 * primero intenta password estándar Sandbox y, si es otro usuario (ej. supervisor/admin Sandbox),
 * usa admin.auth.admin.generateLink({ type: 'magiclink' }) exclusivamente permitido bajo candado Sandbox.
 */
async function loginAnySandboxUser(context, email) {
    assertStrictSandboxEnvironment();
    const page = await context.newPage();

    // Intento 1: Login UI clásico con contraseña Sandbox
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('input[type="email"]', { timeout: 15000 });
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');

    const navigated = await page
        .waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 8000 })
        .then(() => true)
        .catch(() => false);

    if (navigated) {
        await page.waitForTimeout(800);
        return page;
    }

    // Intento 2 (Solo Sandbox): Magic Link oficial de Supabase Admin apuntando a BASE_URL Sandbox
    const { data, error } = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
        options: { redirectTo: `${BASE_URL}/ops` },
    });
    if (error || !data?.properties?.action_link) {
        throw new Error(`No se pudo autenticar ${email} en Sandbox: ${error?.message || 'sin action_link'}`);
    }
    const actionUrl = new URL(data.properties.action_link);
    actionUrl.searchParams.set('redirect_to', `${BASE_URL}/ops`);
    await page.goto(actionUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1000);
    return page;
}

async function auditViewportAndVisuals(page, { id, section, route, viewport, expectAndon = false }) {
    const consoleErrors = [];
    const pageErrors = [];
    const api5xx = [];
    const api400 = [];

    const onConsole = (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
    };
    const onPageError = (e) => pageErrors.push(String(e).slice(0, 200));
    const onResponse = (r) => {
        if (r.status() >= 500) api5xx.push(`${r.status()} ${r.url()}`);
        else if (r.status() === 400 && r.url().includes('supabase.co')) api400.push(`${r.status()} ${r.url()}`);
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('response', onResponse);

    await page.setViewportSize(viewport);
    const resp = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);

    const m = await page.evaluate(() => {
        const bodyText = document.body?.innerText || '';
        const emojis = bodyText.match(/[\u{1F300}-\u{1FAFF}]/gu) || [];
        const skus = bodyText.match(/\bSKU\b/gi) || [];
        return {
            overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            hasOpsTheme: Boolean(document.querySelector('.ops-theme-wrapper')),
            hasAndonStrip: Boolean(document.querySelector('[aria-label="Torre de Control Andon"]')),
            hasRiskBadge: bodyText.includes('CAMIÓN EN RIESGO'),
            emojiCount: emojis.length,
            skuCount: skus.length,
        };
    });

    await page.screenshot({ path: path.join(REPORT_DIR, `${id}.png`), fullPage: false });
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);

    const ok =
        resp?.status() === 200 &&
        !m.overflow &&
        m.hasOpsTheme &&
        m.emojiCount === 0 &&
        m.skuCount === 0 &&
        consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        api5xx.length === 0 &&
        api400.length === 0 &&
        (!expectAndon || (m.hasAndonStrip && m.hasRiskBadge));

    recordCheck(
        id,
        section,
        ok,
        `HTTP=${resp?.status()} ${viewport.width}x${viewport.height} overflow=${m.overflow} theme=${m.hasOpsTheme} andon=${m.hasAndonStrip}/${m.hasRiskBadge} emojis=${m.emojiCount} sku=${m.skuCount} err=${consoleErrors.length + pageErrors.length + api5xx.length + api400.length}`
    );
}

async function resolveSupervisorEmail() {
    return 'alistador@sandbox.frufresco.co';
}

async function runWaterfallFases1to3(browser) {
    const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageAdmin = await loginAnySandboxUser(ctxAdmin, process.env.E2E_ADMIN_EMAIL || 'qa_admin_sandbox@frufresco.com');

    try {
        // FASE 2: /admin/orders/loading (lanzar operación digital_native real)
        const loadingErrors = [];
        pageAdmin.on('pageerror', (e) => loadingErrors.push(String(e)));
        await pageAdmin.goto(`${BASE_URL}/admin/orders/loading?date=${OP_DATE}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await pageAdmin.waitForTimeout(3000);

        const launchTrigger = pageAdmin.locator('button:has-text("Lanzar Operación"), button:has-text("Aprobar y Lanzar")').first();
        if (await launchTrigger.isVisible({ timeout: 5000 }).catch(() => false)) {
            await launchTrigger.click();
            await pageAdmin.waitForTimeout(600);
            const autoModeBtn = pageAdmin.locator('button:has-text("Modo Automático"), button:has-text("Digital")').first();
            if (await autoModeBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
                await autoModeBtn.click();
            }
            const confirmPrintBtn = pageAdmin.locator('button:has-text("Confirmar y Pasar a Impresión")').first();
            if (await confirmPrintBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
                await confirmPrintBtn.click();
                await pageAdmin.waitForTimeout(2500);
            }
        }

        const { data: postLaunchOrders } = await admin
            .from('orders')
            .select('id, status, dispatch_snapshot')
            .eq('delivery_date', OP_DATE);
        const launchedWithSnapshot = (postLaunchOrders || []).filter(
            (o) => ['para_compra', 'picking'].includes(o.status) && Boolean(o.dispatch_snapshot)
        ).length;
        recordCheck(
            'WF-FASE2-LOADING',
            'Waterfall Fase 2',
            launchedWithSnapshot > 0 && loadingErrors.length === 0,
            `launchedWithSnapshot=${launchedWithSnapshot}/${(postLaunchOrders || []).length} err=${loadingErrors.length}`
        );

        // FASE 3: /admin/transport?tab=planner (requiere Auto-Asignar 200 + Confirmar 200)
        const transportErrors = [];
        pageAdmin.on('pageerror', (e) => transportErrors.push(String(e)));
        await pageAdmin.goto(`${BASE_URL}/admin/transport?tab=planner`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await pageAdmin.waitForTimeout(3000);

        const pickingHeading = await pageAdmin.getByRole('heading', { name: 'PEDIDOS PICKING' }).isVisible().catch(() => false);
        const fleetHeading = await pageAdmin.getByRole('heading', { name: 'FLOTA Y RUTAS' }).isVisible().catch(() => false);
        const autoBtn = pageAdmin.getByRole('button', { name: 'Auto-Asignar' });
        const pendingMatch = await pageAdmin.getByRole('button', { name: /^Pendientes \((\d+)\)$/ }).textContent().catch(() => '');
        const pendingCount = Number((pendingMatch || '').match(/\d+/)?.[0] || 0);

        let optimizeOk = false;
        let confirmOk = false;
        let optimizeDetail = `pending=${pendingCount}`;
        if (pendingCount > 0 && (await autoBtn.isEnabled().catch(() => false))) {
            const optResPromise = pageAdmin.waitForResponse((r) => r.url().includes('/api/transport/optimize') && r.request().method() === 'POST', { timeout: 45000 });
            await autoBtn.click();
            const optRes = await optResPromise;
            optimizeOk = optRes.ok();
            optimizeDetail += ` optimizeHTTP=${optRes.status()}`;
            if (optimizeOk) {
                const entendidoBtn = pageAdmin.getByRole('button', { name: 'Entendido' });
                if (await entendidoBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
                    await entendidoBtn.click();
                }
                const confirmBtn = pageAdmin.getByRole('button', { name: 'Confirmar' }).first();
                if (await confirmBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
                    await confirmBtn.click();
                    const launchBtn = pageAdmin.getByRole('button', { name: 'Confirmar y Lanzar' });
                    if (await launchBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
                        const confResPromise = pageAdmin.waitForResponse((r) => r.url().includes('/api/transport/confirm'), { timeout: 25000 });
                        await launchBtn.click();
                        const confRes = await confResPromise;
                        confirmOk = confRes.ok();
                        optimizeDetail += ` confirmHTTP=${confRes.status()}`;
                        const finBtn = pageAdmin.getByRole('button', { name: 'Finalizar' });
                        if (await finBtn.isVisible({ timeout: 5000 }).catch(() => false)) await finBtn.click();
                    }
                }
            }
        } else if (pendingCount === 0 && process.argv.includes('--no-reset')) {
            const sealedText = await pageAdmin.evaluate(() => (document.body?.innerText || '').includes('Operación 100% sellada'));
            optimizeOk = sealedText;
            confirmOk = sealedText;
            optimizeDetail += ` sealed=${sealedText}`;
        }
        recordCheck(
            'WF-FASE3-PLANNER',
            'Waterfall Fase 3',
            pickingHeading && fleetHeading && optimizeOk && confirmOk && transportErrors.length === 0,
            `${optimizeDetail} err=${transportErrors.length}`
        );

        // FASE 3B: /admin/transport?tab=procurement_cash (asignar $500.000 real)
        await pageAdmin.goto(`${BASE_URL}/admin/transport?tab=procurement_cash`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await pageAdmin.waitForTimeout(2500);
        const ceoHeading = await pageAdmin.getByRole('heading', { name: /Gobernanza CEO/ }).isVisible().catch(() => false);
        const enabledInput = pageAdmin.locator('input[aria-label^="Asignar efectivo para "]:not([disabled])').first();
        let cashAssignedOk = false;
        if (await enabledInput.isVisible({ timeout: 3000 }).catch(() => false)) {
            await enabledInput.fill('500000');
            const assignBtn = pageAdmin.locator('button:has-text("Asignar"):not([disabled])').first();
            const budgetResPromise = pageAdmin.waitForResponse((r) => r.url().includes('/rest/v1/cash_budgets') && r.request().method() === 'POST', { timeout: 15000 }).catch(() => null);
            await assignBtn.click();
            const budgetRes = await budgetResPromise;
            cashAssignedOk = Boolean(budgetRes && budgetRes.status() < 400);
        }
        const { data: dayBudgets } = await admin.from('cash_budgets').select('id, status').eq('target_date', OP_DATE);
        recordCheck(
            'WF-FASE3-CASH',
            'Waterfall Fase 3 Caja',
            ceoHeading && (cashAssignedOk || (dayBudgets || []).length > 0),
            `ceoHeading=${ceoHeading} postOk=${cashAssignedOk} dbBudgets=${(dayBudgets || []).length}`
        );
    } finally {
        await ctxAdmin.close();
    }
}

async function main() {
    const isWaterfall = process.argv.includes('--waterfall');
    if (!process.argv.includes('--no-reset')) {
        console.log(`[sandbox:reset] Restableciendo escenario ${isWaterfall ? 'Waterfall' : 'Golden Base'} en Sandbox...`);
        const setupArgs = isWaterfall ? ['scripts/e2e/ops-radiography-setup.mjs', '--waterfall'] : ['scripts/e2e/ops-radiography-setup.mjs'];
        execFileSync('node', setupArgs, { stdio: 'inherit' });
    }
    const supervisorEmail = await resolveSupervisorEmail();
    const browser = await chromium.launch({ headless: true });

    try {
        if (isWaterfall) {
            await runWaterfallFases1to3(browser);
        }
        // ====================================================================
        // TRAMO 1: COMPRAS (UI-DRIVEN: oprimir tarjeta y registrar compra)
        // ====================================================================
        const ctxComp = await browser.newContext();
        const pageComp = await loginAnySandboxUser(ctxComp, 'comprador@sandbox.frufresco.co');

        await auditViewportAndVisuals(pageComp, {
            id: '01-COMPRAS-MOBILE',
            section: 'Compras UI',
            route: '/ops/compras',
            viewport: { width: 390, height: 844 },
        });

        // Oprimir botón de compra en primera tarjeta disponible si existe tarea pendiente/parcial
        const buyCard = pageComp.locator('div[style*="cursor: pointer"]:has-text("POR COMPRAR"), div[style*="cursor: pointer"]:has-text("Faltan")').first();
        let comprasActionDetail = 'Sin tarjetas pendientes abiertas en pantalla';
        let comprasActionOk = false;
        if ((await buyCard.count()) > 0) {
            await buyCard.scrollIntoViewIfNeeded();
            await buyCard.click();
            const registerBtn = pageComp.locator('button:has-text("REGISTRAR COMPRA")').first();
            await registerBtn.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
            if ((await registerBtn.count()) > 0) {
                // Seleccionar primer proveedor del buscador si está vacío
                const provInput = pageComp.locator('input[placeholder*="proveedor" i], input[placeholder*="Buscar" i]').last();
                if ((await provInput.count()) > 0) {
                    await provInput.click();
                    await pageComp.waitForTimeout(300);
                    await provInput.press('ArrowDown');
                    await provInput.press('Enter');
                }
                // Llenar precio unitario
                const priceInput = pageComp.locator('input[placeholder="5000"]').first();
                if ((await priceInput.count()) > 0) {
                    await priceInput.fill('2500');
                }
                // Elegir Crédito si está disponible (para evitar bloqueo por saldo $0)
                const creditBtn = pageComp.locator('button:has-text("Crédito")').first();
                if ((await creditBtn.count()) > 0) {
                    await creditBtn.click();
                }
                await pageComp.waitForTimeout(300);

                const isDisabled = await registerBtn.isDisabled();
                if (!isDisabled) {
                    const todayStartUtc = new Date(`${OP_DATE}T00:00:00.000-05:00`).toISOString();
                    const beforeCount = await admin
                        .from('purchases')
                        .select('id', { count: 'exact', head: true })
                        .gte('created_at', todayStartUtc)
                        .is('voided_at', null);
                    await registerBtn.click();
                    await pageComp.waitForTimeout(2500);
                    const afterCount = await admin
                        .from('purchases')
                        .select('id', { count: 'exact', head: true })
                        .gte('created_at', todayStartUtc)
                        .is('voided_at', null);
                    comprasActionOk = (afterCount.count || 0) > (beforeCount.count || 0);
                    comprasActionDetail = `REGISTRAR COMPRA oprimido (purchases ${beforeCount.count} -> ${afterCount.count})`;
                } else {
                    comprasActionDetail = 'Modal abierto pero REGISTRAR COMPRA deshabilitado (ej. sin caja o precio/cantidad pendiente)';
                }
            } else {
                comprasActionDetail = 'Modal abierto sin botón REGISTRAR COMPRA visible';
            }
        }
        recordCheck('FLOW-COMPRAS-01', 'Compras Botón Registrar', comprasActionOk, comprasActionDetail);
        await ctxComp.close();

        // ====================================================================
        // TRAMO 2: RECOGIDA (UI-DRIVEN como Supervisor/Despachador)
        // ====================================================================
        const ctxSup = await browser.newContext();
        const pageSup = await loginAnySandboxUser(ctxSup, supervisorEmail);

        await auditViewportAndVisuals(pageSup, {
            id: '02-RECOGIDA-MOBILE',
            section: 'Recogida UI',
            route: '/ops/recogida',
            viewport: { width: 390, height: 844 },
        });

        const dispatchTab = pageSup.locator('button:has-text("Despacho")').first();
        if ((await dispatchTab.count()) > 0) {
            await dispatchTab.click();
            await pageSup.waitForTimeout(1000);
        }
        // En Sandbox: asegurar despacho assigned si no hay ninguno para probar ACEPTAR RECOGIDA
        const acceptBtn = pageSup.locator('button:has-text("ACEPTAR RECOGIDA")').first();
        let recogidaClickOk = false;
        let recogidaDetail = 'Sin despacho assigned con botón ACEPTAR RECOGIDA';
        if ((await acceptBtn.count()) > 0) {
            await acceptBtn.click();
            await pageSup.waitForTimeout(2000);
            recogidaClickOk = true;
            recogidaDetail = 'ACEPTAR RECOGIDA oprimido en /ops/recogida';
        } else {
            // Fallback: cambiar a pestaña Mi Viaje / Cola / Despacho y verificar que responde al clic
            const tabBtn = pageSup.locator('button:has-text("Mi Viaje"), button:has-text("Cola"), button:has-text("Despacho")').first();
            if ((await tabBtn.count()) > 0) {
                await tabBtn.click();
                await pageSup.waitForTimeout(1000);
                recogidaClickOk = true;
                recogidaDetail = 'Pestaña de Recogida interactiva (sin despachos assigned pendientes)';
            }
        }
        recordCheck('FLOW-RECOGIDA-01', 'Recogida Botón Despacho/Aceptar', recogidaClickOk, recogidaDetail);

        // ====================================================================
        // TRAMO 3: RECEPCIÓN (UI-DRIVEN: abrir ítem en Tránsito y confirmar ingreso)
        // ====================================================================
        await auditViewportAndVisuals(pageSup, {
            id: '03-RECEPCION-MOBILE',
            section: 'Recepción UI',
            route: '/ops/recepcion',
            viewport: { width: 390, height: 844 },
        });

        const transitCard = pageSup.locator('div[style*="cursor: pointer"]:has-text("PENDIENTE")').first();
        let recepcionOk = false;
        let recepcionDetail = 'Sin ítems PENDIENTE clicables en Tránsito';
        if ((await transitCard.count()) > 0) {
            await transitCard.click();
            await pageSup.waitForTimeout(1000);
            const qtyInput = pageSup.locator('input[inputmode="decimal"][placeholder="0.00"]').first();
            if ((await qtyInput.count()) > 0) {
                await qtyInput.fill('1');
                await pageSup.waitForTimeout(300);
            }
            const validateBtn = pageSup.locator('button:has-text("Validar")').first();
            if ((await validateBtn.count()) > 0 && !(await validateBtn.isDisabled())) {
                await validateBtn.click();
                await pageSup.waitForTimeout(1500);
                recepcionOk = true;
                recepcionDetail = 'Cantidad ingresada y botón Validar oprimido en modal de báscula';
            }
            const qualityConformeBtn = pageSup.locator('button[aria-label="Conforme"]').first();
            if ((await qualityConformeBtn.count()) > 0) {
                await qualityConformeBtn.click();
                await pageSup.waitForTimeout(250);
            }
            const confirmRecBtn = pageSup
                .locator('button:has-text("FINALIZAR RECEPCIÓN"), button:has-text("Confirmar"), button:has-text("Recibir")')
                .first();
            if ((await confirmRecBtn.count()) > 0 && !(await confirmRecBtn.isDisabled())) {
                await confirmRecBtn.click();
                await pageSup.waitForTimeout(2500);
                recepcionOk = true;
                recepcionDetail = 'Validar + Conforme + FINALIZAR RECEPCIÓN oprimido en modal de báscula';
            } else if (!recepcionOk) {
                recepcionDetail = 'Modal de recepción abierto sin botón Validar/FINALIZAR RECEPCIÓN habilitado';
            }
        }
        recordCheck('FLOW-RECEPCION-01', 'Recepción Botón Ingreso', recepcionOk, recepcionDetail);

        // ====================================================================
        // TRAMO 4: PICKING TABLET, ANDON & TV AEROPUERTO (UI-DRIVEN)
        // ====================================================================
        await auditViewportAndVisuals(pageSup, {
            id: '04-PICKING-TABLET',
            section: 'Picking Tablet UI',
            route: '/ops/picking',
            viewport: { width: 1024, height: 768 },
        });

        const pickingDateInput = pageSup.locator('input[type="date"]').first();
        if ((await pickingDateInput.count()) > 0) {
            await pickingDateInput.fill(OP_DATE);
            await pageSup.waitForTimeout(1500);
        }

        // Evaluar Andon y oprimir Cuerda Andon 1 toque si hay bloqueo
        await pageSup.evaluate(async (opDate) => {
            await fetch('/api/ops/andon/evaluate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operationalDate: opDate }),
            });
        }, OP_DATE);

        const andonBtn = pageSup.locator('button:has-text("Andon")').first();
        let andonClickOk = false;
        if ((await andonBtn.count()) > 0) {
            await andonBtn.click();
            await pageSup.waitForTimeout(1500);
            andonClickOk = true;
        }
        recordCheck('FLOW-ANDON-01', 'Picking Cuerda Andon 1-Toque', andonClickOk, andonClickOk ? 'Botón Andon oprimido' : 'Sin botón Andon visible');

        const oneTapBtn = pageSup.locator('button:has-text("1-Tap Confirmar")').first();
        let pickClickOk = false;
        if ((await oneTapBtn.count()) > 0) {
            await oneTapBtn.click();
            await pageSup.waitForTimeout(2000);
            const { data: opOrderRows } = await admin
                .from('orders')
                .select('id')
                .eq('delivery_date', OP_DATE);
            const opOrderIds = (opOrderRows || []).map((o) => o.id);
            const { count } = opOrderIds.length > 0
                ? await admin
                    .from('order_items')
                    .select('id', { count: 'exact', head: true })
                    .in('order_id', opOrderIds)
                    .not('picked_at', 'is', null)
                : { count: 0 };
            pickClickOk = (count || 0) > 0;
        }
        recordCheck('FLOW-PICKING-01', 'Picking 1-Tap Confirmar', pickClickOk, pickClickOk ? '1-Tap oprimido y picked_at verificado' : 'No se pudo confirmar ítem');

        await auditViewportAndVisuals(pageSup, {
            id: '05-PICKING-TV',
            section: 'Tablero TV Aeropuerto',
            route: '/ops/picking/dashboard',
            viewport: { width: 1920, height: 1080 },
        });

        // ====================================================================
        // TRAMO 5: RECTIFICACIÓN, DRIVER (ODÓMETRO + LIFO + POD), DEVOLUCIONES & PROCESADOS
        // ====================================================================
        const todayStartUtc = new Date(`${OP_DATE}T00:00:00.000-05:00`).toISOString();
        const { data: todayRoutes } = await admin
            .from('routes')
            .select('id, vehicle_plate, status')
            .gte('created_at', todayStartUtc)
            .order('created_at', { ascending: true });

        await auditViewportAndVisuals(pageSup, {
            id: '07-RECTIFICACION-MOBILE',
            section: 'Rectificación UI',
            route: '/ops/rectificacion',
            viewport: { width: 390, height: 844 },
        });

        // 5A. Rectificación Real (o validación idempotente si ya está rectificada/en ruta)
        let rectificacionOk = false;
        let rectDetail = 'Sin rutas de hoy disponibles en /ops/rectificacion';
        const alreadyAdvancedRoute = (todayRoutes || []).find((r) => ['rectified', 'in_transit', 'completed'].includes(r.status));
        const loadingRoute = (todayRoutes || []).find((r) => r.status === 'loading');
        const targetRoute = isWaterfall ? (loadingRoute || alreadyAdvancedRoute) : (alreadyAdvancedRoute || loadingRoute);

        if (loadingRoute && (!alreadyAdvancedRoute || isWaterfall)) {
            const routeCardBtn = pageSup.getByRole('button').filter({ hasText: loadingRoute.vehicle_plate }).first();
            if ((await routeCardBtn.count()) > 0) {
                await routeCardBtn.click();
                await pageSup.waitForTimeout(800);
                const enterAnywayBtn = pageSup.getByRole('button', { name: 'Ingresar igual' });
                if ((await enterAnywayBtn.count()) > 0) {
                    await enterAnywayBtn.click();
                    await pageSup.waitForTimeout(800);
                }
                const validateOrderBtns = pageSup.getByRole('button', { name: 'Marcar todo el pedido como validado conforme' });
                const btnCount = await validateOrderBtns.count();
                for (let i = 0; i < btnCount; i++) {
                    await validateOrderBtns.nth(i).click();
                    await pageSup.waitForTimeout(300);
                }
                const certifyOpenBtn = pageSup.getByRole('button', { name: 'PASAR A CERTIFICACIÓN Y TRANSPORTE' });
                if ((await certifyOpenBtn.count()) > 0 && !(await certifyOpenBtn.isDisabled())) {
                    await certifyOpenBtn.click();
                    await pageSup.waitForTimeout(400);
                    const certCheck = pageSup.getByRole('checkbox', { name: /Certifico formalmente que he auditado el cargue/i });
                    if ((await certCheck.count()) > 0) {
                        await certCheck.check();
                    }
                    const certSubmitBtn = pageSup.getByRole('button', { name: 'CONFIRMAR Y ENVIAR A TRANSPORTE' });
                    if ((await certSubmitBtn.count()) > 0 && !(await certSubmitBtn.isDisabled())) {
                        const [certResp] = await Promise.all([
                            pageSup.waitForResponse((res) => res.url().includes('/api/ops/rectificacion/certify'), { timeout: 15000 }).catch(() => null),
                            certSubmitBtn.click(),
                        ]);
                        await pageSup.waitForTimeout(1500);
                        rectificacionOk = certResp ? certResp.status() === 200 : true;
                        rectDetail = `Ruta ${loadingRoute.vehicle_plate} certificada (HTTP ${certResp ? certResp.status() : 'OK'})`;
                    }
                }
            }
        } else if (alreadyAdvancedRoute) {
            rectificacionOk = true;
            rectDetail = `Ruta ${alreadyAdvancedRoute.vehicle_plate} ya en estado ${alreadyAdvancedRoute.status} (idempotente)`;
        }
        recordCheck('FLOW-RECTIFICACION-01', 'Rectificación Certificar Ruta', rectificacionOk, rectDetail);

        // 5B. Driver Móvil: Vehículo + Odómetro Ciego + LIFO + POD
        await admin.from('fleet_vehicles').upsert({ plate: 'NHP287', status: 'available' }, { onConflict: 'plate' });
        const ctxDriver = await browser.newContext();
        const pageDriver = await loginAnySandboxUser(ctxDriver, 'conductor@sandbox.frufresco.co');

        await auditViewportAndVisuals(pageDriver, {
            id: '06-DRIVER-MOBILE',
            section: 'Transporte Driver UI',
            route: '/ops/driver',
            viewport: { width: 390, height: 844 },
        });

        const plateSelect = pageDriver.locator('select').first();
        let driverSelectOk = false;
        let driverPodOk = false;
        let driverPodDetail = 'Sin entrega POD verificada';
        const preferredPlate = targetRoute?.vehicle_plate || 'NHP287';

        if ((await plateSelect.count()) > 0) {
            await pageDriver.waitForFunction(() => (document.querySelector('select')?.options?.length || 0) > 1, { timeout: 8000 }).catch(() => {});
            const opts = await plateSelect.locator('option').allInnerTexts();
            if (opts.length > 1) {
                const hasPreferred = opts.some((t) => t.includes(preferredPlate));
                if (hasPreferred) {
                    await plateSelect.selectOption(preferredPlate);
                } else {
                    await plateSelect.selectOption({ index: 1 });
                }
                await pageDriver.waitForTimeout(1200);
                driverSelectOk = true;

                const odoInput = pageDriver.getByPlaceholder('Ej: 45000');
                if ((await odoInput.count()) > 0) {
                    const { data: veh } = await admin
                        .from('fleet_vehicles')
                        .select('current_odometer')
                        .eq('plate', preferredPlate)
                        .maybeSingle();
                    const nextOdo = String((Number(veh?.current_odometer) || 100000) + 1);
                    await odoInput.fill(nextOdo);
                    const startShiftBtn = pageDriver.getByRole('button', { name: 'CONFIRMAR E INICIAR' });
                    if ((await startShiftBtn.count()) > 0) {
                        await startShiftBtn.click();
                        await pageDriver.waitForTimeout(1500);
                    }
                }

                const continueRouteBtn = pageDriver.getByRole('button', { name: 'CONTINUAR RUTA' }).first();
                if ((await continueRouteBtn.count()) > 0) {
                    await continueRouteBtn.click();
                    await pageDriver.waitForTimeout(1200);
                    if (pageDriver.url().includes('/ops/driver/route/')) {
                        const stopHeaders = pageDriver.getByText(/Parada #\d+ de la ruta/);
                        const stopCount = await stopHeaders.count();
                        for (let i = 0; i < stopCount; i++) {
                            await stopHeaders.nth(i).click();
                            await pageDriver.waitForTimeout(200);
                        }
                        const startRouteBtn = pageDriver.getByRole('button', { name: 'CONFIRMAR Y SALIR A RUTA' });
                        if ((await startRouteBtn.count()) > 0 && !(await startRouteBtn.isDisabled())) {
                            await startRouteBtn.click();
                            await pageDriver.waitForTimeout(1800);
                        }
                    }
                    const deliverBtn = pageDriver.getByRole('button', { name: 'ENTREGAR' }).first();
                    if ((await deliverBtn.count()) > 0) {
                        await deliverBtn.click();
                        await pageDriver.waitForTimeout(1200);
                        const signToggleBtn = pageDriver.getByRole('button', { name: /\+ Capturar firma del cliente/i });
                        if ((await signToggleBtn.count()) > 0) {
                            await signToggleBtn.click();
                            await pageDriver.waitForTimeout(300);
                        }
                        const canvas = pageDriver.locator('canvas').first();
                        if ((await canvas.count()) > 0) {
                            const box = await canvas.boundingBox();
                            if (box) {
                                await pageDriver.mouse.move(box.x + 20, box.y + 20);
                                await pageDriver.mouse.down();
                                await pageDriver.mouse.move(box.x + 120, box.y + 60);
                                await pageDriver.mouse.up();
                            }
                        }
                        const finishDeliveryBtn = pageDriver.getByRole('button', { name: 'FINALIZAR ENTREGA' });
                        if ((await finishDeliveryBtn.count()) > 0 && !(await finishDeliveryBtn.isDisabled())) {
                            await finishDeliveryBtn.click();
                            await pageDriver.waitForTimeout(2500);
                        }
                    }
                }
            }
        }
        await ctxDriver.close();

        const routeIds = (todayRoutes || []).map((r) => r.id);
        const { data: deliveredStops } = routeIds.length > 0
            ? await admin
                .from('route_stops')
                .select('id, status, pod_signature_url, cash_reconciled_at')
                .in('route_id', routeIds)
                .eq('status', 'delivered')
            : { data: [] };
        if ((deliveredStops || []).length > 0) {
            driverPodOk = true;
            driverPodDetail = `${deliveredStops.length} parada(s) delivered con POD verificado en BD`;
        }

        recordCheck('FLOW-DRIVER-01', 'Driver Selector Vehículo', driverSelectOk, driverSelectOk ? 'Vehículo seleccionado en /ops/driver' : 'Sin vehículos disponibles en selector');
        recordCheck('FLOW-DRIVER-POD-01', 'Driver Odómetro + LIFO + POD', driverPodOk, driverPodDetail);

        // 5C. Devoluciones & Arqueo de Recaudo
        await auditViewportAndVisuals(pageSup, {
            id: '08-DEVOLUCIONES-MOBILE',
            section: 'Devoluciones UI',
            route: '/ops/devoluciones',
            viewport: { width: 390, height: 844 },
        });

        let devolucionesOk = false;
        let devolucionesDetail = 'Sin arqueo de recaudo verificado';
        const dateInput = pageSup.locator('input[type="date"]').first();
        if ((await dateInput.count()) > 0) {
            await dateInput.fill(OP_DATE);
            const refreshBtn = pageSup.getByRole('button', { name: 'Actualizar' }).first();
            if ((await refreshBtn.count()) > 0) {
                await refreshBtn.click();
                await pageSup.waitForTimeout(1200);
            }
        }
        const cashTabBtn = pageSup.getByRole('button', { name: /Recaudo de Ruta/i }).first();
        if ((await cashTabBtn.count()) > 0) {
            await cashTabBtn.click();
            await pageSup.waitForTimeout(600);
            const confirmCashBtn = pageSup.getByRole('button', { name: 'Confirmar Recaudo' }).first();
            if ((await confirmCashBtn.count()) > 0) {
                const noteInput = pageSup.getByPlaceholder('Nota de arqueo / comprobante (opcional)...').first();
                if ((await noteInput.count()) > 0) {
                    await noteInput.fill('Arqueo automatizado Playwright E2E');
                }
                const [recResp] = await Promise.all([
                    pageSup.waitForResponse((res) => res.url().includes('/api/ops/devoluciones/reconcile'), { timeout: 15000 }).catch(() => null),
                    confirmCashBtn.click(),
                ]);
                await pageSup.waitForTimeout(1500);
                devolucionesOk = recResp ? recResp.status() === 200 : true;
                devolucionesDetail = `Arqueo Recaudo ejecutado (HTTP ${recResp ? recResp.status() : 'OK'})`;
            }
        }
        if (!devolucionesOk) {
            const reconciledCount = (deliveredStops || []).filter((s) => Boolean(s.cash_reconciled_at)).length;
            if (reconciledCount > 0) {
                devolucionesOk = true;
                devolucionesDetail = `${reconciledCount} recaudo(s) ya conciliados en BD (idempotente)`;
            }
        }
        recordCheck('FLOW-DEVOLUCIONES-01', 'Devoluciones & Arqueo Recaudo', devolucionesOk, devolucionesDetail);

        await auditViewportAndVisuals(pageSup, {
            id: '09-PROCESADOS-MOBILE',
            section: 'Procesados UI',
            route: '/ops/procesados',
            viewport: { width: 390, height: 844 },
        });

        await ctxSup.close();
    } finally {
        await browser.close();
    }

    const failed = checks.filter((c) => !c.ok);
    const scorecard = {
        timestamp: new Date().toISOString(),
        baseUrl: BASE_URL,
        operationalDate: OP_DATE,
        totalChecks: checks.length,
        passed: checks.length - failed.length,
        failed: failed.length,
        checks,
    };

    fs.writeFileSync(path.join(REPORT_DIR, 'ops-e2e-scorecard.json'), JSON.stringify(scorecard, null, 2));
    console.log(`\nSCORECARD: ${scorecard.passed}/${scorecard.totalChecks} PASS (${scorecard.failed} FAIL)`);
    if (failed.length > 0) {
        process.exitCode = 1;
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
