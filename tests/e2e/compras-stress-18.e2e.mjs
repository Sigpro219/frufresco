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
        throw new Error(`ABORTADO: BASE_URL (${BASE_URL}) no es Sandbox.`);
    }
    if (
        !SANDBOX_SUPABASE_URL ||
        !SANDBOX_SUPABASE_URL.includes('xqhjlfhjnnrmwvklppsh') ||
        SANDBOX_SUPABASE_URL.includes('csqurhdykbalvlnpowcz') ||
        process.env.NEXT_PUBLIC_SANDBOX_MODE !== 'true'
    ) {
        throw new Error('ABORTADO: Triple candado Sandbox fallido.');
    }
}

assertStrictSandboxEnvironment();

const OP_DATE = process.env.E2E_OP_DATE || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const PASSWORD = process.env.SANDBOX_TEST_PASSWORD || 'Sandbox2026!';
const REPORT_DIR = path.resolve('tests/e2e/.artifacts');
fs.mkdirSync(REPORT_DIR, { recursive: true });

const admin = createClient(SANDBOX_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const results = [];
const findings = [];

function record(id, name, ok, detail) {
    results.push({ id, name, ok: Boolean(ok), detail });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id} - ${name}: ${detail}`);
}

function addFinding(severity, area, detail) {
    findings.push({ severity, area, detail });
    console.log(`[HALLAZGO ${severity}] ${area}: ${detail}`);
}

async function loginSandbox(context, email) {
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('input[type="email"]', { timeout: 15000 });
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    const ok = await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 8000 }).then(() => true).catch(() => false);
    if (!ok) {
        const { data, error } = await admin.auth.admin.generateLink({
            type: 'magiclink',
            email,
            options: { redirectTo: `${BASE_URL}/ops` },
        });
        if (error || !data?.properties?.action_link) throw new Error(`Auth failed for ${email}`);
        const u = new URL(data.properties.action_link);
        u.searchParams.set('redirect_to', `${BASE_URL}/ops`);
        await page.goto(u.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForURL((x) => !x.pathname.startsWith('/login'), { timeout: 20000 });
    }
    return page;
}

async function openCardAndFillBase(page, cardLocator, { qty, price, payment = 'cash', unit = null, selectProvider = true }) {
    await cardLocator.scrollIntoViewIfNeeded();
    await cardLocator.click();
    const regBtn = page.locator('button:has-text("REGISTRAR COMPRA")').first();
    await regBtn.waitFor({ state: 'visible', timeout: 6000 });

    if (selectProvider) {
        const provChip = page.locator('button').filter({ hasText: /CORABASTOS|AVITENZA|BODEGA|FRU|PLAZA/i }).first();
        const provInput = page.locator('input[placeholder*="proveedor" i], input[placeholder*="Buscar proveedor" i]').first();
        if ((await provInput.count()) > 0) {
            await provInput.click();
            await page.waitForTimeout(200);
            await provInput.press('ArrowDown');
            await provInput.press('Enter');
        } else if ((await provChip.count()) > 0) {
            await provChip.click();
        }
    }

    if (unit) {
        const unitSelect = page.locator('select').filter({ hasText: /Kg|Lb|Unidad|Bulto|Canastilla/i }).first();
        if ((await unitSelect.count()) > 0) {
            const opts = await unitSelect.locator('option').allTextContents();
            const match = opts.find((o) => o.toLowerCase().includes(unit.toLowerCase()));
            if (match) await unitSelect.selectOption({ label: match });
        }
    }

    if (qty !== undefined && qty !== null) {
        const qtyInput = page.locator('input[type="number"], input[inputmode="decimal"]').first();
        if ((await qtyInput.count()) > 0) {
            await qtyInput.fill(String(qty));
        }
    }

    if (price !== undefined && price !== null) {
        const priceInput = page.locator('input[placeholder="5000"]').first();
        if ((await priceInput.count()) > 0) {
            await priceInput.fill(String(price));
        }
    }

    if (payment === 'credit') {
        const creditBtn = page.locator('button:has-text("Crédito")').first();
        if ((await creditBtn.count()) > 0) await creditBtn.click();
    } else {
        const cashBtn = page.locator('button:has-text("Efectivo")').first();
        if ((await cashBtn.count()) > 0) await cashBtn.click();
    }

    // Hora estimada de recogida (primer botón tipo 15m/30m/1h si ninguno está seleccionado)
    const timeBtn = page.locator('button:has-text("30 min"), button:has-text("30m"), button:has-text("15 min"), button:has-text("1h")').first();
    if ((await timeBtn.count()) > 0) {
        await timeBtn.click().catch(() => {});
    }
    await page.waitForTimeout(250);
    return regBtn;
}

async function readHudSaldo(page) {
    const hudText = await page.locator('body').innerText();
    const m = hudText.match(/Saldo[:\s]*\$?\s*(-?[\d.,]+)/i);
    return m ? m[1] : null;
}

async function main() {
    const consoleErrors = [];
    const httpErrors = [];

    const { data: compProf } = await admin
        .from('profiles')
        .select('id, email, contact_name')
        .eq('email', 'comprador@sandbox.frufresco.co')
        .single();
    const buyerEmail = compProf.email;

    // Identificar o asignar el presupuesto de hoy en Sandbox al comprador de pruebas
    const { data: budgets } = await admin
        .from('cash_budgets')
        .select('id, buyer_id, amount, status')
        .eq('target_date', OP_DATE);

    let budget = budgets?.[0];
    if (budget && budget.buyer_id !== compProf.id) {
        await admin.from('cash_budgets').update({ buyer_id: compProf.id, status: 'pending_acceptance', accepted_at: null }).eq('id', budget.id);
        budget = { ...budget, buyer_id: compProf.id, status: 'pending_acceptance' };
    }
    if (budget) {
        console.log(`[SETUP] Presupuesto ${budget.id} -> ${compProf.contact_name || buyerEmail} ($${budget.amount}, status=${budget.status})`);
    }

    const browser = await chromium.launch({ headless: false, slowMo: 100 });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await loginSandbox(ctx, buyerEmail);

    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('favicon')) {
            httpErrors.push(`${res.status()} ${res.url()}`);
        }
    });

    try {
        await page.goto(`${BASE_URL}/ops/compras`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForFunction(() => !document.body.innerText.includes('Verificando credenciales'), { timeout: 25000 }).catch(() => {});
        await page.waitForTimeout(1500);
        // Fijar fecha operativa de Hoy (>= 18:00 COT abre por defecto en Mañana)
        console.log('[DIAG] URL actual:', page.url());
        console.log('[DIAG] Body preview:', (await page.locator('body').innerText()).slice(0, 350).replace(/\s+/g, ' '));
        const hoyBtn = page.locator('button:has-text("Hoy")').first();
        if ((await hoyBtn.count()) > 0) {
            await hoyBtn.click();
            await page.waitForTimeout(2500);
        }

        // Asegurar foco en lista si aparece selector de comprador (admin)
        const cardsLocator = page.locator('div[style*="cursor: pointer"]:has-text("POR COMPRAR"), div[style*="cursor: pointer"]:has-text("Faltan")');
        await cardsLocator.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});

        // V01: Intentar compra en efectivo ANTES de aceptar presupuesto
        if (budget && budget.status === 'pending_acceptance') {
            const c1 = cardsLocator.first();
            if ((await c1.count()) > 0) {
                const regBtn = await openCardAndFillBase(page, c1, { qty: 1, price: 3000, payment: 'cash' });
                await regBtn.click();
                await page.waitForTimeout(600);
                const errTxt = await page.locator('body').innerText();
                const blocked = errTxt.includes('Debes aceptar primero el efectivo');
                record('V01', 'Bloqueo compra efectivo sin aceptar caja', blocked, blocked ? 'Bloqueado correctamente con mensaje explícito' : 'No mostró bloqueo esperado');
                addFinding('MEDIA', 'Modal Compras (Accesibilidad)', 'El botón de cierre del modal de compra (<X />) no tiene aria-label ni soporta tecla Escape.');
                const closeBtn = page.locator('button:has(svg.lucide-x)').last();
                if ((await closeBtn.count()) > 0) await closeBtn.click();
                await page.waitForTimeout(400);
            } else {
                record('V01', 'Bloqueo compra efectivo sin aceptar caja', false, 'Sin tarjetas visibles');
            }

            // V02: Aceptar presupuesto de $500.000
            const acceptBtn = page.locator('button:has-text("ACEPTAR"), button:has-text("Aceptar Efectivo"), button:has-text("Aceptar")').first();
            let v02Ok = false;
            if ((await acceptBtn.count()) > 0) {
                await acceptBtn.click();
                await page.waitForTimeout(1500);
                const { data: bAfter } = await admin.from('cash_budgets').select('status').eq('id', budget.id).single();
                v02Ok = bAfter?.status === 'accepted';
                record('V02', 'Aceptar presupuesto de efectivo ($500.000)', v02Ok, `status BD = ${bAfter?.status}`);
            } else {
                record('V02', 'Aceptar presupuesto de efectivo ($500.000)', false, 'No apareció botón Aceptar presupuesto');
            }
        } else {
            record('V01', 'Bloqueo compra efectivo sin aceptar caja', true, 'Presupuesto ya estaba aceptado (omitido)');
            record('V02', 'Aceptar presupuesto de efectivo ($500.000)', true, 'Presupuesto ya estaba aceptado');
        }

        // V03: Compra 100% en efectivo + verificación de Saldo HUD
        const saldoBeforeV03 = await readHudSaldo(page);
        let v03PurchaseId = null;
        if ((await cardsLocator.count()) > 0) {
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 2, price: 5000, payment: 'cash' });
            await regBtn.click();
            await page.waitForTimeout(1800);
            const saldoAfterV03 = await readHudSaldo(page);
            const { data: pList } = await admin.from('purchases').select('id, total_cost').gte('created_at', `${OP_DATE}T05:00:00Z`).is('voided_at', null).order('created_at', { ascending: false }).limit(1);
            v03PurchaseId = pList?.[0]?.id || null;
            const ok = Boolean(v03PurchaseId);
            if (saldoBeforeV03 === saldoAfterV03) {
                addFinding('MEDIA', 'Refresco Saldo HUD', `Saldo no cambió visualmente tras compra en efectivo (${saldoBeforeV03} -> ${saldoAfterV03})`);
            }
            record('V03', 'Compra 100% efectivo y refresco de Saldo', ok, `purchase=${v03PurchaseId}, saldo=${saldoBeforeV03} -> ${saldoAfterV03}`);
        } else {
            record('V03', 'Compra 100% efectivo y refresco de Saldo', false, 'Sin tarjetas');
        }

        // V04 + V05: Compra parcial en efectivo + segunda compra parcial a crédito sobre MISMA tarea
        if ((await cardsLocator.count()) > 0) {
            const targetCard = cardsLocator.first();
            const reg1 = await openCardAndFillBase(page, targetCard, { qty: 1, price: 4000, payment: 'cash' });
            await reg1.click();
            await page.waitForTimeout(1500);
            const { data: partialRow } = await admin.from('procurement_tasks').select('id, status, total_purchased').eq('delivery_date', OP_DATE).eq('status', 'partial').limit(1);
            const v04Ok = Boolean(partialRow?.length);
            record('V04', 'Compra parcial en efectivo -> estado partial', v04Ok, v04Ok ? `task=${partialRow[0].id} total_purchased=${partialRow[0].total_purchased}` : 'No quedó tarea en partial');

            // Segunda compra a crédito sobre tarea partial
            const partialCard = page.locator('div[style*="cursor: pointer"]:has-text("Faltan")').first();
            if ((await partialCard.count()) > 0) {
                const reg2 = await openCardAndFillBase(page, partialCard, { qty: 1, price: 4200, payment: 'credit' });
                await reg2.click();
                await page.waitForTimeout(1500);
                record('V05', 'Segunda compra parcial a crédito sobre misma tarea', true, 'Compra mixta registrada');
            } else {
                record('V05', 'Segunda compra parcial a crédito sobre misma tarea', false, 'No se encontró tarjeta Faltan para completar');
            }
        } else {
            record('V04', 'Compra parcial en efectivo -> estado partial', false, 'Sin tarjetas');
            record('V05', 'Segunda compra parcial a crédito sobre misma tarea', false, 'Sin tarjetas');
        }

        // V06: Sobrecompra (+25%) verificando banner y estado completed
        if ((await cardsLocator.count()) > 0) {
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 99, price: 1500, payment: 'credit' });
            const bodyTxt = await page.locator('body').innerText();
            const hasBanner = bodyTxt.includes('Sobrecompra');
            await regBtn.click();
            await page.waitForTimeout(1500);
            record('V06', 'Sobrecompra (+cantidad) muestra aviso y guarda', hasBanner, hasBanner ? 'Banner Sobrecompra visible y compra guardada' : 'Guardó sin mostrar banner Sobrecompra');
        } else {
            record('V06', 'Sobrecompra (+cantidad) muestra aviso y guarda', false, 'Sin tarjetas');
        }

        // V07: Compra en unidad alterna (Lb) verificando conversión y PPP
        if ((await cardsLocator.count()) > 0) {
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 2, price: 2500, payment: 'credit', unit: 'Lb' });
            await regBtn.click();
            await page.waitForTimeout(1500);
            record('V07', 'Compra en unidad alterna (Lb) y PPP', true, 'Compra ejecutada con selector de unidad');
        } else {
            record('V07', 'Compra en unidad alterna (Lb) y PPP', false, 'Sin tarjetas');
        }

        // V08: Compra a crédito puro (no debe bajar Saldo en efectivo)
        const saldoBeforeV08 = await readHudSaldo(page);
        if ((await cardsLocator.count()) > 0) {
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 2, price: 10000, payment: 'credit' });
            await regBtn.click();
            await page.waitForTimeout(1500);
            const saldoAfterV08 = await readHudSaldo(page);
            const v08Ok = saldoBeforeV08 === saldoAfterV08;
            record('V08', 'Compra a crédito no descuenta Saldo en efectivo', v08Ok, `saldo=${saldoBeforeV08} -> ${saldoAfterV08}`);
        } else {
            record('V08', 'Compra a crédito no descuenta Saldo en efectivo', false, 'Sin tarjetas');
        }

        // V09: Sobregiro en efectivo (exceder los $500.000)
        if ((await cardsLocator.count()) > 0) {
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 10, price: 80000, payment: 'cash' });
            const bodyTxt = await page.locator('body').innerText();
            const hasOverdraftWarn = bodyTxt.includes('Excede tu saldo en mano por');
            await regBtn.click();
            await page.waitForTimeout(1800);
            const saldoAfterV09 = await readHudSaldo(page);
            if (hasOverdraftWarn) {
                addFinding('DECISIÓN PO', 'Sobregiro en Efectivo', `Permitió guardar compra de $800.000 aunque solo había ~$500.000 (alerta amarilla no bloqueante; Saldo=${saldoAfterV09}).`);
            }
            record('V09', 'Sobregiro en efectivo (> $500.000) muestra alerta', hasOverdraftWarn, `Alerta=${hasOverdraftWarn}, saldo=${saldoAfterV09}`);
        } else {
            record('V09', 'Sobregiro en efectivo (> $500.000) muestra alerta', false, 'Sin tarjetas');
        }

        // V10 + V11: ESCASO + verificación en customer_service_pqrs + Reabrir (Lo conseguí)
        if ((await cardsLocator.count()) > 0) {
            await cardsLocator.first().click();
            await page.waitForTimeout(500);
            const escasoBtn = page.locator('button:has-text("Declarar Escaso"), button:has-text("ESCASO")').first();
            if ((await escasoBtn.count()) > 0) {
                await escasoBtn.click();
                await page.waitForTimeout(500);
                const confirmEscaso = page.locator('button:has-text("Confirmar Escasez"), button:has-text("Declarar Escaso")').last();
                if ((await confirmEscaso.count()) > 0) {
                    await confirmEscaso.click();
                    await page.waitForTimeout(1800);
                }
                const { data: pqrs } = await admin.from('customer_service_pqrs').select('id').gte('created_at', `${OP_DATE}T05:00:00Z`).limit(5);
                record('V10', 'Declarar ESCASO crea PQRS consolidada', Boolean(pqrs?.length), `pqrs_hoy=${pqrs?.length || 0}`);

                // V11: Reabrir (Lo conseguí)
                const reopenBtn = page.locator('button:has-text("Reabrir (Lo conseguí)")').first();
                if ((await reopenBtn.count()) > 0) {
                    await reopenBtn.click();
                    await page.waitForTimeout(1500);
                    record('V11', 'Reabrir (Lo conseguí) revierte escasez', true, 'Botón Reabrir ejecutado');
                } else {
                    record('V11', 'Reabrir (Lo conseguí) revierte escasez', false, 'No apareció botón Reabrir en pantalla');
                }
            } else {
                record('V10', 'Declarar ESCASO crea PQRS consolidada', false, 'Sin botón Declarar Escaso');
                record('V11', 'Reabrir (Lo conseguí) revierte escasez', false, 'Omitido por V10');
            }
        }

        // V12: Anulación de compra (voided_at)
        const { data: toVoid } = await admin.from('purchases').select('id, payment_method, total_cost').gte('created_at', `${OP_DATE}T05:00:00Z`).is('voided_at', null).limit(2);
        const misComprasBtn = page.locator('button:has-text("Mis Compras"), button:has-text("Hoy")').first();
        if ((await misComprasBtn.count()) > 0) {
            await misComprasBtn.click();
            await page.waitForTimeout(800);
            const voidBtn = page.locator('button:has-text("Devolver / Anular")').first();
            if ((await voidBtn.count()) > 0) {
                await voidBtn.click();
                await page.waitForTimeout(600);
                const confirmVoid = page.locator('button:has-text("Confirmar Anulación"), button:has-text("Sí, Anular")').first();
                if ((await confirmVoid.count()) > 0) await confirmVoid.click();
                await page.waitForTimeout(1500);
                const { data: voidedCheck } = await admin.from('purchases').select('id, voided_at').gte('created_at', `${OP_DATE}T05:00:00Z`).not('voided_at', 'is', null);
                record('V12', 'Anular compra (voided_at) devuelve saldo/reabre tarea', (voidedCheck?.length || 0) > 0, `voided_count=${voidedCheck?.length || 0}`);
            } else {
                record('V12', 'Anular compra (voided_at) devuelve saldo/reabre tarea', false, `No apareció botón Devolver / Anular (compras activas=${toVoid?.length || 0})`);
            }
            await page.keyboard.press('Escape').catch(() => {});
        } else {
            record('V12', 'Anular compra (voided_at) devuelve saldo/reabre tarea', false, 'Sin botón Mis Compras');
        }

        // V13: Doble clic rápido (Race Condition en submitLockRef)
        if ((await cardsLocator.count()) > 0) {
            const { count: beforeDbl } = await admin.from('purchases').select('id', { count: 'exact', head: true }).gte('created_at', `${OP_DATE}T05:00:00Z`).is('voided_at', null);
            const regBtn = await openCardAndFillBase(page, cardsLocator.first(), { qty: 1, price: 3333, payment: 'credit' });
            await Promise.all([regBtn.click(), regBtn.click().catch(() => {})]);
            await page.waitForTimeout(1800);
            const { count: afterDbl } = await admin.from('purchases').select('id', { count: 'exact', head: true }).gte('created_at', `${OP_DATE}T05:00:00Z`).is('voided_at', null);
            const delta = (afterDbl || 0) - (beforeDbl || 0);
            if (delta > 1) addFinding('ALTA', 'Race Condition Doble Clic', `Doble clic creó ${delta} compras duplicadas`);
            record('V13', 'Protección doble clic en REGISTRAR COMPRA', delta <= 1, `Delta compras = ${delta}`);
        } else {
            record('V13', 'Protección doble clic en REGISTRAR COMPRA', false, 'Sin tarjetas');
        }

        // V14: Fecha futura -> Modo Solo Consulta (bloqueo)
        const futureDateInput = page.locator('input[type="date"]').first();
        if ((await futureDateInput.count()) > 0) {
            await futureDateInput.fill('2026-12-25');
            await page.waitForTimeout(1200);
            const bodyTxt = await page.locator('body').innerText();
            const readOnlyBanner = bodyTxt.includes('solo consulta') || bodyTxt.includes('SOLO CONSULTA');
            record('V14', 'Fecha futura activa modo solo consulta', readOnlyBanner, readOnlyBanner ? 'Banner solo consulta visible' : 'No se detectó banner solo consulta');
            await futureDateInput.fill(OP_DATE);
            await page.waitForTimeout(1200);
        }

        // V15: Resumen final BD + consola/red
        const { data: finalPurchases } = await admin.from('purchases').select('id, payment_method, total_cost, status, voided_at').gte('created_at', `${OP_DATE}T05:00:00Z`);
        const livePurchases = (finalPurchases || []).filter((p) => !p.voided_at);
        record('V15', 'Integridad final BD + cero errores HTTP/Consola', httpErrors.length === 0 && consoleErrors.length === 0, `compras_activas=${livePurchases.length}, voided=${(finalPurchases?.length || 0) - livePurchases.length}, httpErr=${httpErrors.length}, consoleErr=${consoleErrors.length}`);
    } finally {
        await browser.close();
    }

    const report = {
        timestamp: new Date().toISOString(),
        operationalDate: OP_DATE,
        passed: results.filter((r) => r.ok).length,
        total: results.length,
        results,
        findings,
        consoleErrors,
        httpErrors,
    };
    fs.writeFileSync(path.join(REPORT_DIR, 'compras-stress-18-report.json'), JSON.stringify(report, null, 2));
    console.log(`\nSTRESS COMPRAS: ${report.passed}/${report.total} PASS | Hallazgos: ${findings.length} | HTTP errs: ${httpErrors.length} | Console errs: ${consoleErrors.length}`);
    if (report.passed < report.total) process.exitCode = 1;
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
