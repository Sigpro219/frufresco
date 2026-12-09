import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.sandbox' });

const BASE_URL = 'http://localhost:3015';
const PASSWORD = process.env.SANDBOX_TEST_PASSWORD || 'Sandbox2026!';
const OUT_DIR = path.resolve(
    'C:/Users/German Higuera/.gemini/antigravity/brain/4265d485-4b71-4cf3-88db-998af90216ae/scratch/radiography'
);
fs.mkdirSync(OUT_DIR, { recursive: true });

const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function ensureOpsPermissionsForTest(email) {
    // Asegurar que el usuario tenga permisos amplios solo si falta alguno para auditar todas las vistas OPS
    const { data: userProfile } = await admin
        .from('profiles')
        .select('id, role, custom_permissions')
        .ilike('email', email)
        .maybeSingle();
    return userProfile;
}

async function loginInContext(context, email, password) {
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('input[type="email"]', { timeout: 15000 });
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', password);
    await Promise.all([
        page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 20000 }),
        page.click('button[type="submit"]'),
    ]);
    await page.waitForTimeout(1000);
    return page;
}

async function auditScreen(page, spec) {
    const consoleErrors = [];
    const pageErrors = [];
    const api5xx = [];

    const onConsole = (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 220));
    };
    const onPageError = (err) => {
        pageErrors.push(String(err).slice(0, 220));
    };
    const onResponse = (res) => {
        if (res.status() >= 500 && res.url().includes('/api/')) {
            api5xx.push(`${res.status()} ${new URL(res.url()).pathname}`);
        }
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('response', onResponse);

    await page.setViewportSize(spec.viewport);
    const resp = await page.goto(`${BASE_URL}${spec.route}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
    });
    await page.waitForTimeout(3500);

    const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const bodyText = document.body?.innerText || '';
        const emojiMatches = bodyText.match(/[\u{1F300}-\u{1FAFF}]/gu) || [];
        const skuMatches = bodyText.match(/\bSKU\b/gi) || [];
        const hasOpsWrapper = Boolean(document.querySelector('.ops-theme-wrapper'));
        const hasHudOrHeader = Boolean(
            document.querySelector('header, #ops-main-header, [aria-label="Torre de Control Andon"]')
        );
        const hasAndonStrip = Boolean(document.querySelector('[aria-label="Torre de Control Andon"]'));
        const hasCamionEnRiesgoBadge = bodyText.includes('CAMIÓN EN RIESGO');
        const loadingStuck =
            bodyText.includes('Cargando...') && bodyText.trim().length < 80;

        return {
            innerWidth: window.innerWidth,
            scrollWidth: doc.scrollWidth,
            hasHorizontalOverflow: doc.scrollWidth > window.innerWidth + 2,
            hasOpsWrapper,
            hasHudOrHeader,
            hasAndonStrip,
            hasCamionEnRiesgoBadge,
            emojiCount: emojiMatches.length,
            emojiSample: Array.from(new Set(emojiMatches)).slice(0, 5),
            skuCount: skuMatches.length,
            loadingStuck,
            textLen: bodyText.trim().length,
        };
    });

    const shotPath = path.join(OUT_DIR, `${spec.name}.png`);
    await page.screenshot({ path: shotPath, fullPage: false });

    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);

    return {
        name: spec.name,
        route: spec.route,
        viewport: `${spec.viewport.width}x${spec.viewport.height}`,
        mode: spec.mode,
        httpStatus: resp?.status() || 0,
        finalUrl: page.url().replace(BASE_URL, ''),
        ...metrics,
        consoleErrors: consoleErrors.slice(0, 5),
        pageErrors: pageErrors.slice(0, 5),
        api5xx: api5xx.slice(0, 5),
        screenshot: shotPath,
    };
}

async function main() {
    // Buscar token de /display/recogida si existe en app_settings
    const { data: displayCfg } = await admin
        .from('app_settings')
        .select('key, value')
        .ilike('key', '%recogida%token%')
        .limit(5);

    const browser = await chromium.launch({ headless: true });

    try {
        // 1. Sesión Alistador (Picking + TV + Recepción + Andon Evaluate)
        const ctxAlistador = await browser.newContext();
        const pageAl = await loginInContext(ctxAlistador, 'alistador@sandbox.frufresco.co', PASSWORD);

        // Disparar evaluación Andon real en servidor
        const andonEvalRes = await pageAl.evaluate(async () => {
            const r = await fetch('/api/ops/andon/evaluate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operationalDate: '2026-12-09' }),
            });
            return { status: r.status, body: await r.json().catch(() => null) };
        });

        const results = [];

        // Tablet: /ops/picking
        results.push(
            await auditScreen(pageAl, {
                name: '01_picking_tablet',
                route: '/ops/picking',
                viewport: { width: 1024, height: 768 },
                mode: 'Tablet',
            })
        );

        // Probar Cuerda Andon 1 toque si existe botón "Andon" en TruckRiskStrip
        const andonBtnCount = await pageAl.locator('button:has-text("Andon")').count();
        let manualAndonTriggered = false;
        if (andonBtnCount > 0) {
            await pageAl.locator('button:has-text("Andon")').first().click();
            await pageAl.waitForTimeout(1500);
            manualAndonTriggered = true;
        }

        // TV / Aeropuerto: /ops/picking/dashboard
        results.push(
            await auditScreen(pageAl, {
                name: '02_picking_tv_aeropuerto',
                route: '/ops/picking/dashboard',
                viewport: { width: 1920, height: 1080 },
                mode: 'TV',
            })
        );

        // Mobile-first: /ops/recepcion
        results.push(
            await auditScreen(pageAl, {
                name: '03_recepcion_mobile',
                route: '/ops/recepcion',
                viewport: { width: 390, height: 844 },
                mode: 'Mobile',
            })
        );

        await ctxAlistador.close();

        // 2. Sesión Comprador (Compras + Recogida)
        const ctxComprador = await browser.newContext();
        const pageComp = await loginInContext(ctxComprador, 'comprador@sandbox.frufresco.co', PASSWORD);

        results.push(
            await auditScreen(pageComp, {
                name: '04_compras_mobile',
                route: '/ops/compras',
                viewport: { width: 390, height: 844 },
                mode: 'Mobile',
            })
        );

        results.push(
            await auditScreen(pageComp, {
                name: '05_recogida_mobile',
                route: '/ops/recogida',
                viewport: { width: 390, height: 844 },
                mode: 'Mobile',
            })
        );

        await ctxComprador.close();

        // 3. Sesión Conductor (Transporte / Driver)
        const ctxConductor = await browser.newContext();
        const pageCond = await loginInContext(ctxConductor, 'conductor@sandbox.frufresco.co', PASSWORD);

        results.push(
            await auditScreen(pageCond, {
                name: '06_driver_mobile',
                route: '/ops/driver',
                viewport: { width: 390, height: 844 },
                mode: 'Mobile',
            })
        );

        await ctxConductor.close();

        // 4. Rectificación, Devoluciones, Procesados (con usuario que tenga permisos o admin)
        const { data: adminProfile } = await admin
            .from('profiles')
            .select('id, email, role')
            .in('role', ['admin', 'sys_admin'])
            .not('email', 'is', null)
            .limit(1)
            .maybeSingle();

        // Verificar si alistador tiene acceso a rectificacion/devoluciones/procesados
        const ctxOps = await browser.newContext();
        const pageOps = await loginInContext(ctxOps, 'alistador@sandbox.frufresco.co', PASSWORD);
        for (const extra of [
            { name: '07_rectificacion_mobile', route: '/ops/rectificacion', viewport: { width: 390, height: 844 }, mode: 'Mobile' },
            { name: '08_devoluciones_mobile', route: '/ops/devoluciones', viewport: { width: 390, height: 844 }, mode: 'Mobile' },
            { name: '09_procesados_mobile', route: '/ops/procesados', viewport: { width: 390, height: 844 }, mode: 'Mobile' },
        ]) {
            results.push(await auditScreen(pageOps, extra));
        }
        await ctxOps.close();

        // Consultar alertas Andon generadas en BD
        const { data: andonRows } = await admin
            .from('ops_andon_alerts')
            .select('id, severity, stage, target_module, is_manual, status')
            .eq('operational_date', '2026-12-09')
            .eq('status', 'active');

        const summary = {
            ok: true,
            andonEvaluate: andonEvalRes,
            manualAndonTriggered,
            activeAndonAlertsInDb: (andonRows || []).length,
            andonSample: (andonRows || []).slice(0, 5),
            adminFound: adminProfile?.email || null,
            displayCfgCount: (displayCfg || []).length,
            results,
        };

        fs.writeFileSync(path.join(OUT_DIR, 'radiography-report.json'), JSON.stringify(summary, null, 2));
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await browser.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
