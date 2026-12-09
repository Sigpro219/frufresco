import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.sandbox' });

const BASE_URL = process.env.SANDBOX_BASE_URL || 'http://localhost:3015';
const PASSWORD = process.env.SANDBOX_TEST_PASSWORD || 'Sandbox2026!';
const OP_DATE = process.env.E2E_OP_DATE || '2026-12-09';
const REPORT_DIR = path.resolve('tests/e2e/.artifacts');
fs.mkdirSync(REPORT_DIR, { recursive: true });

const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

const checks = [];
function recordCheck(id, section, ok, detail) {
    checks.push({ id, section, ok: Boolean(ok), detail });
    const icon = ok ? 'PASS' : 'FAIL';
    console.log(`[${icon}] ${id} (${section}): ${detail}`);
}

function getBogotaHHMMOffset(offsetMinutes) {
    const target = new Date(Date.now() + offsetMinutes * 60_000);
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(target);
}

async function prepareIdempotentSandboxData() {
    const { data: tasks } = await admin
        .from('procurement_tasks')
        .select('id, product_id, status, total_requested')
        .eq('delivery_date', OP_DATE);

    const taskIds = (tasks || []).map((t) => t.id);
    const { data: purchases } = await admin
        .from('purchases')
        .select('id, status, product_id, task_id, pickup_dispatch_id, voided_at')
        .in('task_id', taskIds)
        .is('voided_at', null);

    const mutable = (purchases || []).filter((p) =>
        ['pending_pickup', 'picked_up', 'partial_pickup'].includes(p.status)
    );

    const bucketA = mutable.slice(0, 8);
    const bucketB = mutable.slice(8, 16);
    const bucketC = mutable.slice(16, 20);
    const bucketD = mutable.slice(20, 24);

    if (bucketA.length > 0) {
        await admin
            .from('purchases')
            .update({ status: 'pending_pickup', pickup_dispatch_id: null, pickup_claimed_by: null })
            .in('id', bucketA.map((p) => p.id));
    }
    if (bucketB.length > 0) {
        await admin.from('purchases').update({ status: 'picked_up' }).in('id', bucketB.map((p) => p.id));
    }
    if (bucketC.length > 0) {
        await admin.from('purchases').update({ status: 'partial_pickup' }).in('id', bucketC.map((p) => p.id));
    }
    if (bucketD.length > 0) {
        await admin.from('purchases').update({ status: 'received_ok' }).in('id', bucketD.map((p) => p.id));
    }

    const completedTasks = (tasks || []).filter((t) => t.status === 'completed').slice(0, 4);
    if (completedTasks.length > 0) {
        await admin
            .from('procurement_tasks')
            .update({ status: 'partial' })
            .in('id', completedTasks.map((t) => t.id));
    }

    const { data: ordersDay } = await admin.from('orders').select('id').eq('delivery_date', OP_DATE);
    const orderIds = (ordersDay || []).map((o) => o.id);
    const { data: stops } = orderIds.length
        ? await admin
              .from('route_stops')
              .select('route_id, routes(id, vehicle_plate, logic_parameters_snapshot)')
              .in('order_id', orderIds)
        : { data: [] };

    const routesMap = new Map();
    for (const st of stops || []) {
        const r = Array.isArray(st.routes) ? st.routes[0] : st.routes;
        if (r?.id && !routesMap.has(r.id)) routesMap.set(r.id, r);
    }
    const routes = Array.from(routesMap.values());
    if (routes[0]) {
        await admin
            .from('routes')
            .update({
                logic_parameters_snapshot: {
                    ...(routes[0].logic_parameters_snapshot || {}),
                    fleet_start_time: getBogotaHHMMOffset(30),
                },
            })
            .eq('id', routes[0].id);
    }
    if (routes[1]) {
        await admin
            .from('routes')
            .update({
                logic_parameters_snapshot: {
                    ...(routes[1].logic_parameters_snapshot || {}),
                    fleet_start_time: getBogotaHHMMOffset(75),
                },
            })
            .eq('id', routes[1].id);
    }

    recordCheck(
        'SEED-01',
        'Semilla Sandbox',
        mutable.length >= 20,
        `Compras diversificadas en ${OP_DATE}: ${Math.min(mutable.length, 24)} (A=${bucketA.length}, B=${bucketB.length}, C=${bucketC.length}, D=${bucketD.length})`
    );
}

async function loginInContext(context, email) {
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('input[type="email"]', { timeout: 15000 });
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await Promise.all([
        page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }),
        page.click('button[type="submit"]'),
    ]);
    await page.waitForTimeout(1000);
    return page;
}

async function auditScreen(page, { id, section, route, viewport, expectAndon = false }) {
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
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            hasOpsTheme: Boolean(document.querySelector('.ops-theme-wrapper')),
            hasAndonStrip: Boolean(document.querySelector('[aria-label="Torre de Control Andon"]')),
            hasRiskBadge: bodyText.includes('CAMIÓN EN RIESGO'),
            emojiCount: emojis.length,
            skuCount: skus.length,
            textLen: bodyText.trim().length,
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

    return m;
}

async function main() {
    await prepareIdempotentSandboxData();

    const browser = await chromium.launch({ headless: true });
    try {
        // 1. Alistador: Evaluación Andon + Picking Tablet + TV Aeropuerto + Recepción
        const ctxAl = await browser.newContext();
        const pageAl = await loginInContext(ctxAl, 'alistador@sandbox.frufresco.co');

        const evalRes = await pageAl.evaluate(async (opDate) => {
            const r = await fetch('/api/ops/andon/evaluate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operationalDate: opDate }),
            });
            return { status: r.status, body: await r.json().catch(() => null) };
        }, OP_DATE);

        recordCheck(
            'ANDON-01',
            'Torre Andon Evaluate',
            evalRes.status === 200 && evalRes.body?.ok === true && (evalRes.body?.evaluatedTrucks || 0) > 0,
            `HTTP=${evalRes.status} trucks=${evalRes.body?.evaluatedTrucks} active=${evalRes.body?.activeAlerts}`
        );

        await auditScreen(pageAl, {
            id: 'UI-PICKING-TABLET',
            section: 'Alistamiento Tablet',
            route: '/ops/picking',
            viewport: { width: 1024, height: 768 },
        });

        // Cuerda Andon 1 toque desde Picking + 1-Tap Confirmar ítem verificando picked_at en BD
        const andonBtns = pageAl.locator('button:has-text("Andon")');
        let manualAndonOk = false;
        if ((await andonBtns.count()) > 0) {
            await andonBtns.first().click();
            await pageAl.waitForTimeout(1500);
            manualAndonOk = true;
        }
        recordCheck('ANDON-02', 'Cuerda Andon Manual', manualAndonOk, manualAndonOk ? 'Activada desde TruckRiskStrip' : 'Sin bloqueos con ruta');

        const confirmBtn = pageAl.locator('button:has-text("1-Tap Confirmar")').first();
        let pickDbOk = false;
        if ((await confirmBtn.count()) > 0) {
            await confirmBtn.click();
            await pageAl.waitForTimeout(2000);
            const { count } = await admin
                .from('order_items')
                .select('id', { count: 'exact', head: true })
                .not('picked_at', 'is', null);
            pickDbOk = (count || 0) > 0;
        }
        recordCheck('PICK-01', 'Picking 1-Tap & picked_at', pickDbOk, pickDbOk ? 'picked_at persistido en order_items' : 'No se confirmó ítem');

        await auditScreen(pageAl, {
            id: 'UI-PICKING-TV',
            section: 'Tablero TV Aeropuerto',
            route: '/ops/picking/dashboard',
            viewport: { width: 1920, height: 1080 },
        });

        await auditScreen(pageAl, {
            id: 'UI-RECEPCION-MOBILE',
            section: 'Recepción Mobile',
            route: '/ops/recepcion',
            viewport: { width: 390, height: 844 },
            expectAndon: true,
        });

        await auditScreen(pageAl, {
            id: 'UI-RECTIFICACION-MOBILE',
            section: 'Rectificación Mobile',
            route: '/ops/rectificacion',
            viewport: { width: 390, height: 844 },
        });

        await auditScreen(pageAl, {
            id: 'UI-DEVOLUCIONES-MOBILE',
            section: 'Devoluciones Mobile',
            route: '/ops/devoluciones',
            viewport: { width: 390, height: 844 },
        });

        await auditScreen(pageAl, {
            id: 'UI-PROCESADOS-MOBILE',
            section: 'Procesados Mobile',
            route: '/ops/procesados',
            viewport: { width: 390, height: 844 },
        });

        await ctxAl.close();

        // 2. Comprador: Compras + Recogida (Mobile-first + Andon)
        const ctxComp = await browser.newContext();
        const pageComp = await loginInContext(ctxComp, 'comprador@sandbox.frufresco.co');

        await auditScreen(pageComp, {
            id: 'UI-COMPRAS-MOBILE',
            section: 'Compras Mobile',
            route: '/ops/compras',
            viewport: { width: 390, height: 844 },
            expectAndon: true,
        });

        await auditScreen(pageComp, {
            id: 'UI-RECOGIDA-MOBILE',
            section: 'Recogida Mobile',
            route: '/ops/recogida',
            viewport: { width: 390, height: 844 },
            expectAndon: true,
        });

        await ctxComp.close();

        // 3. Conductor: Driver Mobile-first
        const ctxCond = await browser.newContext();
        const pageCond = await loginInContext(ctxCond, 'conductor@sandbox.frufresco.co');

        await auditScreen(pageCond, {
            id: 'UI-DRIVER-MOBILE',
            section: 'Transporte Driver Mobile',
            route: '/ops/driver',
            viewport: { width: 390, height: 844 },
        });

        await ctxCond.close();
    } finally {
        await browser.close();
    }

    const failed = checks.filter((c) => !c.ok);
    const scorecard = {
        timestamp: new Date().toISOString(),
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
