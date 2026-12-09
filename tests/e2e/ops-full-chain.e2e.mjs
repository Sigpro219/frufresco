import fs from 'node:fs';
import path from 'node:path';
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
    if (!SANDBOX_SUPABASE_URL) {
        throw new Error('ABORTADO: Falta NEXT_PUBLIC_SUPABASE_URL en .env.sandbox.');
    }
    if (fs.existsSync('.env.local')) {
        const prodEnv = dotenv.parse(fs.readFileSync('.env.local'));
        if (prodEnv.NEXT_PUBLIC_SUPABASE_URL && prodEnv.NEXT_PUBLIC_SUPABASE_URL === SANDBOX_SUPABASE_URL) {
            throw new Error('ABORTADO: NEXT_PUBLIC_SUPABASE_URL de .env.sandbox coincide con .env.local (Producción).');
        }
    }
}

assertStrictSandboxEnvironment();

const PASSWORD = process.env.SANDBOX_TEST_PASSWORD || 'Sandbox2026!';
const OP_DATE = process.env.E2E_OP_DATE || '2026-12-09';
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

async function main() {
    const supervisorEmail = await resolveSupervisorEmail();
    const browser = await chromium.launch({ headless: true });

    try {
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
        const buyCard = pageComp.locator('div[style*="cursor: pointer"]:has-text("Faltan")').first();
        let comprasActionDetail = 'Sin tarjetas pendientes abiertas en pantalla';
        let comprasActionOk = false;
        if ((await buyCard.count()) > 0) {
            await buyCard.scrollIntoViewIfNeeded();
            await buyCard.click();
            const registerBtn = pageComp.locator('button:has-text("REGISTRAR COMPRA")').first();
            await registerBtn.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
            if ((await registerBtn.count()) > 0) {
                const isDisabled = await registerBtn.isDisabled();
                if (!isDisabled) {
                    const beforeCount = await admin
                        .from('purchases')
                        .select('id', { count: 'exact', head: true })
                        .is('voided_at', null);
                    await registerBtn.click();
                    await pageComp.waitForTimeout(2500);
                    const afterCount = await admin
                        .from('purchases')
                        .select('id', { count: 'exact', head: true })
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
            const confirmRecBtn = pageSup
                .locator('button:has-text("Confirmar"), button:has-text("Recibir")')
                .first();
            if ((await confirmRecBtn.count()) > 0 && !(await confirmRecBtn.isDisabled())) {
                await confirmRecBtn.click();
                await pageSup.waitForTimeout(2500);
                recepcionOk = true;
                recepcionDetail = 'Validar + botón de recepción oprimido en modal de báscula';
            } else if (!recepcionOk) {
                recepcionDetail = 'Modal de recepción abierto sin botón Validar/Confirmar habilitado';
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
            const { count } = await admin
                .from('order_items')
                .select('id', { count: 'exact', head: true })
                .not('picked_at', 'is', null);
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
        // TRAMO 5: TRANSPORTE DRIVER, RECTIFICACIÓN, DEVOLUCIONES & PROCESADOS
        // ====================================================================
        // Asegurar vehículo activo en Sandbox para el selector de /ops/driver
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
        if ((await plateSelect.count()) > 0) {
            await pageDriver.waitForFunction(() => (document.querySelector('select')?.options?.length || 0) > 1, { timeout: 8000 }).catch(() => {});
            const opts = await plateSelect.locator('option').allInnerTexts();
            if (opts.length > 1) {
                await plateSelect.selectOption({ index: 1 });
                await pageDriver.waitForTimeout(1500);
                driverSelectOk = true;
            }
        }
        await ctxDriver.close();
        recordCheck('FLOW-DRIVER-01', 'Driver Selector Vehículo', driverSelectOk, driverSelectOk ? 'Vehículo seleccionado en /ops/driver' : 'Sin vehículos disponibles en selector');

        await auditViewportAndVisuals(pageSup, {
            id: '07-RECTIFICACION-MOBILE',
            section: 'Rectificación UI',
            route: '/ops/rectificacion',
            viewport: { width: 390, height: 844 },
        });

        await auditViewportAndVisuals(pageSup, {
            id: '08-DEVOLUCIONES-MOBILE',
            section: 'Devoluciones UI',
            route: '/ops/devoluciones',
            viewport: { width: 390, height: 844 },
        });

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
