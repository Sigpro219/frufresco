import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    cleanAddress,
    cleanPhoneNumber,
    normalizeRemissionUnit,
    paginateRemissionItems,
    resolveOfficialRemissionMeta,
    sortOfficialRemissionItems,
    type OfficialRemissionOrder,
    type OfficialRemissionOrderItem,
} from '@/lib/print/officialRemissionUtils';

test('sortOfficialRemissionItems filtra <= 0, ordena precio > 0 arriba A-Z y $0 abajo A-Z', () => {
    const items: OfficialRemissionOrderItem[] = [
        { id: '1', quantity: 0, unit_price: 5000, products: { name: 'Ignorado' } },
        { id: '2', quantity: 2, unit_price: 0, products: { name: 'Zanahoria Gratis' } },
        { id: '3', quantity: 5, unit_price: 3000, products: { name: 'Cilantro' } },
        { id: '4', quantity: 3, unit_price: 0, products: { name: 'Acelga Gratis' } },
        { id: '5', quantity: 4, unit_price: 4000, products: { name: 'Aguacate' } },
    ];

    const sorted = sortOfficialRemissionItems(items);
    assert.deepEqual(
        sorted.map((i) => i.products?.name),
        ['Aguacate', 'Cilantro', 'Acelga Gratis', 'Zanahoria Gratis']
    );
});

test('resolveOfficialRemissionMeta normaliza profile/clientProfileFallback, REM-S/S, Libras, Dto Acuerdo y cantidad canónica', () => {
    const order: OfficialRemissionOrder = {
        id: 'ord-1',
        sequence_id: 2896,
        created_at: '2026-12-06T20:11:00-05:00',
        delivery_date: '2026-12-07',
        total: 100000,
        subtotal: 100000,
        tax: 0,
        credit_note_total: 10000,
        credit_notes: [{ number: 'NC-101', amount: 10000, status: 'applied' }],
        invoice_number: 'FV-71077',
        logistics_data: {
            agreement_discount_pct: 10,
        },
        profile: {
            id: 'prof-1',
            company_name: 'CESAP - SEDE PRINCIPAL',
            nit: '830028714',
            role: 'b2b_client',
            remission_with_prices: true,
            crate_balance: 14,
            logistics_data: {
                billing_weight_unit: 'lb',
            },
        },
        order_items: [
            {
                id: 'it-1',
                quantity: 10,
                picked_quantity: 99,
                unit: 'Kg',
                unit_price: 10000,
                products: { id: 'p1', name: 'Tomate chonto', accounting_id: 129 },
            },
        ],
    };

    const meta = resolveOfficialRemissionMeta(order);
    assert.equal(meta.withPrices, true);
    assert.equal(meta.isClientInLb, true);
    assert.equal(meta.discountPct, 10);
    assert.equal(meta.subtotal, 100000);
    assert.equal(meta.discountAmount, 10000);
    assert.equal(meta.finalPrintTotal, 90000);
    assert.equal(meta.creditNoteTotal, 10000);
    assert.equal(meta.netTotal, 80000);
    assert.equal(meta.crateBalance, 14);
    assert.equal(meta.invoiceNumber, 'FV-71077');

    // Entrega a ciegas (REM-S/S) via clientProfileFallback
    const blindOrder: OfficialRemissionOrder = {
        id: 'ord-2',
        sequence_id: 2897,
        created_at: '2026-12-06T20:11:00-05:00',
        delivery_date: '2026-12-07',
        total: 50000,
        order_items: [{ id: 'it-2', quantity: 5, unit_price: 10000, products: { name: 'Papa' } }],
    };
    const blindMeta = resolveOfficialRemissionMeta(blindOrder, {
        company_name: 'Hotel Blind',
        remission_with_prices: false,
    });
    assert.equal(blindMeta.withPrices, false);
});

test('resolveOfficialRemissionMeta detecta Reposición, Obsequio y Fuera de Acuerdo $0', () => {
    const repMeta = resolveOfficialRemissionMeta({
        id: 'ord-rep',
        sequence_id: 3001,
        created_at: '2026-12-06T10:00:00-05:00',
        total: 25000,
        admin_notes: 'REPOSICIÓN DE GARANTÍA Pedido #2896',
        order_items: [{ id: '1', quantity: 2, unit_price: 5000, products: { name: 'Fresa' } }],
    });
    assert.equal(repMeta.isReposicion, true);
    assert.equal(repMeta.isZeroCostDoc, true);
    assert.equal(repMeta.withPrices, false);
    assert.equal(repMeta.finalPrintTotal, 0);
    assert.equal(repMeta.parentSeq, '2896');

    const giftMeta = resolveOfficialRemissionMeta({
        id: 'ord-gift',
        sequence_id: 3002,
        created_at: '2026-12-06T10:00:00-05:00',
        total: 0,
        special_notes: '[COMPRADOR / FACTURACIÓN: Juan] [DESTINATARIO / RECIBE EN PUERTA: Maria | Tel: 3001234567]',
        order_items: [{ id: '2', quantity: 1, unit_price: 0, products: { name: 'Mango' } }],
    });
    assert.equal(giftMeta.isObsequio, true);
    assert.equal(giftMeta.b2cGift.isB2CGift, true);
    assert.equal(giftMeta.b2cGift.recipientName, 'Maria');

    const unpricedMeta = resolveOfficialRemissionMeta({
        id: 'ord-unp',
        sequence_id: 3003,
        type: 'b2b',
        created_at: '2026-12-06T10:00:00-05:00',
        total: 0,
        logistics_data: { is_off_agreement_split: true },
        order_items: [{ id: '3', quantity: 1, unit_price: 0, products: { name: 'Kiwi' } }],
    });
    assert.equal(unpricedMeta.isUnpricedOffAgreement, true);
    assert.equal(unpricedMeta.isOffAgreementRemission, true);
    assert.equal(unpricedMeta.isZeroCostDoc, true);
});

test('normalizeRemissionUnit, paginateRemissionItems, cleanAddress y cleanPhoneNumber', () => {
    assert.equal(normalizeRemissionUnit('kilogramos'), 'Kg');
    assert.equal(normalizeRemissionUnit('unidades'), 'Und');
    assert.equal(normalizeRemissionUnit('cajas'), 'Caja');

    const smallList = Array.from({ length: 10 }, (_, idx) => ({
        id: String(idx),
        quantity: 1,
        products: { name: `Producto ${idx}` },
    }));
    assert.equal(paginateRemissionItems(smallList).length, 1);

    const largeList = Array.from({ length: 42 }, (_, idx) => ({
        id: String(idx),
        quantity: 1,
        products: { name: `Producto ${idx}` },
    }));
    assert.ok(paginateRemissionItems(largeList).length >= 2);

    assert.equal(cleanAddress('Diag 44 68 B 30, Bogotá, Cundinamarca, Colombia'), 'Diag 44 68 B 30');
    assert.equal(cleanPhoneNumber('No detectado'), '');
    assert.equal(cleanPhoneNumber('3015421761'), '3015421761');
});

test('GC-7: anti-anidamiento .order-remission-group y selector hijo directo para salto de página en lote', () => {
    const root = process.cwd();
    const docSrc = fs.readFileSync(path.join(root, 'src/components/print/OfficialRemissionDocument.tsx'), 'utf8');
    assert.match(docSrc, /if\s*\(\s*mode\s*===\s*'dock_duplicate'\s*\)\s*\{\s*return\s*<>\{folios\}<\/>;/);
    assert.match(docSrc, /return\s*<div className="order-remission-group">\{folios\}<\/div>;/);

    for (const relPath of [
        'src/components/print/printViaNewWindow.ts',
        'src/components/print/GoldenPrintStyles.tsx',
    ]) {
        const cssSrc = fs.readFileSync(path.join(root, relPath), 'utf8');
        assert.ok(
            cssSrc.includes('.print-doc-wrapper > .order-remission-group:last-of-type .page-break:last-of-type'),
            `${relPath} debe usar selector hijo directo .print-doc-wrapper > .order-remission-group:last-of-type`
        );
        assert.ok(
            cssSrc.includes('body > .order-remission-group:last-of-type .page-break:last-of-type'),
            `${relPath} debe usar selector hijo directo body > .order-remission-group:last-of-type`
        );
        assert.equal(
            /^\s*\.order-remission-group:last-of-type\s+\.page-break:last-of-type/m.test(cssSrc),
            false,
            `${relPath} no debe tener selector sin anclaje .order-remission-group:last-of-type`
        );
    }
});
