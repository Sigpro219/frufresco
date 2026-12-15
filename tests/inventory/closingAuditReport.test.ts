import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildClosingAuditPayload,
    buildFallbackNarrative,
    buildPrintableClosingReportHtml,
    buildWhatsAppClosingSummary,
    type ClosingAuditRowInput,
} from '@/lib/inventory/closingAuditReport';

const SAMPLE_ROWS: ClosingAuditRowInput[] = [
    {
        productId: 'prod-251',
        accountingId: '251',
        productName: 'Limon tahiti',
        initialStock: 90,
        purchases: 250,
        purchaseReturns: 0,
        realPurchases: 250,
        salesKg: 283,
        weightSalesUnits: 0,
        additionalSales: 30,
        additionalTooltip: 'Pedido #3164 · CESAP: 30,00 kg',
        overweightSales: 2,
        overweightTooltip: 'Sobrepeso #3132 · Colsubsidio: 2,00 kg',
        unremissionedSales: 0,
        employeeSales: 0,
        totalSales: 315,
        returns: 0,
        weighingWaste: 0,
        damageWaste: 3,
        cleaningWaste: 0,
        foodBank: 0,
        calculatedStock: 22,
        physicalCount: 20,
        missing: 2,
        surplus: 0,
    },
    {
        productId: 'prod-158',
        accountingId: '158',
        productName: 'Plátano maduro',
        initialStock: 14,
        purchases: 300,
        purchaseReturns: 0,
        realPurchases: 300,
        salesKg: 248,
        weightSalesUnits: 0,
        additionalSales: 0,
        overweightSales: 0,
        unremissionedSales: 0,
        employeeSales: 0,
        totalSales: 248,
        returns: 0,
        weighingWaste: 0,
        damageWaste: 0,
        cleaningWaste: 0,
        foodBank: 0,
        calculatedStock: 66,
        physicalCount: 70,
        missing: 0,
        surplus: 4,
    },
];

test('Escenario 634 GC-1: buildClosingAuditPayload calcula totales exactos con M y SP desacoplados y detecta drift post-cierre', () => {
    const payload = buildClosingAuditPayload({
        balanceDate: '2026-12-12',
        closingStatus: 'locked',
        closedAtLabel: '12/12/2026 19:05',
        closedByName: 'Yina Mildreth Cortés',
        rows: SAMPLE_ROWS,
        snapshotItems: [
            {
                productId: 'prod-251',
                accountingId: '251',
                productName: 'Limon tahiti',
                salesKg: 283,
                additionalSales: 0,
                overweightSales: 2,
                totalSales: 285,
            },
            {
                productId: 'prod-158',
                accountingId: '158',
                productName: 'Plátano maduro',
                salesKg: 248,
                additionalSales: 0,
                overweightSales: 0,
                totalSales: 248,
            },
        ],
    });

    assert.equal(payload.totals.totalSalesKg, 531);
    assert.equal(payload.totals.totalAdditionalSales, 30);
    assert.equal(payload.totals.totalOverweightSales, 2);
    assert.equal(payload.totals.totalSales, 563);
    assert.equal(payload.totals.totalMissing, 2);
    assert.equal(payload.totals.totalSurplus, 4);
    assert.equal(payload.postCutoffEvents.length, 1);
    assert.equal(payload.postCutoffEvents[0].accountingId, '251');

    assert.equal(payload.postClosingDrift.hasSnapshot, true);
    assert.equal(payload.postClosingDrift.hasDrift, true);
    assert.equal(payload.postClosingDrift.changedCount, 1);
    assert.equal(payload.postClosingDrift.items[0].accountingId, '251');
    assert.equal(payload.postClosingDrift.items[0].deltaAdditionalKg, 30);
    assert.equal(payload.postClosingDrift.items[0].deltaTotalSalesKg, 30);
});

test('Escenario 634 GC-2: sin cambios post-cierre reporta hasDrift = false y 0 variaciones', () => {
    const payload = buildClosingAuditPayload({
        balanceDate: '2026-12-12',
        closingStatus: 'locked',
        rows: SAMPLE_ROWS,
        snapshotItems: [
            { productId: 'prod-251', accountingId: '251', productName: 'Limon tahiti', salesKg: 283, additionalSales: 30, totalSales: 315 },
            { productId: 'prod-158', accountingId: '158', productName: 'Plátano maduro', salesKg: 248, additionalSales: 0, totalSales: 248 },
        ],
    });

    assert.equal(payload.postClosingDrift.hasSnapshot, true);
    assert.equal(payload.postClosingDrift.hasDrift, false);
    assert.equal(payload.postClosingDrift.changedCount, 0);
    assert.match(buildWhatsAppClosingSummary(payload), /0 cambios desde el cierre/);
});

test('Escenario 634 GC-3: buildPrintableClosingReportHtml escapa HTML (anti-XSS) y omite letras residuales Col M/P/S', () => {
    const xssRows: ClosingAuditRowInput[] = [
        {
            ...SAMPLE_ROWS[0],
            productName: '<script>alert("xss")</script> Limón',
            additionalTooltip: '<img src=x onerror=alert(1)> Pedido #3164',
        },
    ];
    const payload = buildClosingAuditPayload({
        balanceDate: '2026-12-12',
        closingStatus: 'partial',
        rows: xssRows,
        snapshotItems: [],
    });

    const narrative = buildFallbackNarrative(payload);
    const html = buildPrintableClosingReportHtml(payload, narrative);

    assert.equal(html.includes('<script>'), false);
    assert.equal(html.includes('&lt;script&gt;'), true);
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(/\bCol\s+[MPS]\b/.test(html), false);
    assert.equal(html.includes('Peso Adic. Envío'), true);
    assert.equal(html.includes('Vta. Adicional'), true);
});
