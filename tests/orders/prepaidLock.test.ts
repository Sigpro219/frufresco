import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isOrderMonetarilyLocked,
    validatePrepaidOrderUpdate,
} from '../../src/lib/orders/prepaidLock';

test('GC-4: isOrderMonetarilyLocked locks Pagado/paid/approved and leaves Pendiente/Rechazado/payroll_authorized unlocked', () => {
    assert.equal(isOrderMonetarilyLocked({ payment_status: 'Pagado' }), true);
    assert.equal(isOrderMonetarilyLocked({ payment_status: ' paid ' }), true);
    assert.equal(isOrderMonetarilyLocked({ payment_status: 'APPROVED' }), true);

    assert.equal(isOrderMonetarilyLocked({ payment_status: 'Pendiente' }), false);
    assert.equal(isOrderMonetarilyLocked({ payment_status: 'Rechazado' }), false);
    assert.equal(isOrderMonetarilyLocked({ payment_status: 'payroll_authorized' }), false);
    assert.equal(isOrderMonetarilyLocked({ payment_status: 'Exonerado' }), false);
    assert.equal(isOrderMonetarilyLocked(null), false);
});

test('GC-1: Prepaid order (#2595) allows pure logistics updates without monetary fields', () => {
    const res = validatePrepaidOrderUpdate({
        previousOrder: {
            payment_status: 'Pagado',
            profile_id: 'client-1',
            logistics_data: { is_replacement: false },
        },
        updates: {
            delivery_date: '2026-12-06',
            shipping_address: 'CL 100 # 15-20',
            status: 'para_compra',
            admin_notes: 'Reprogramado por cliente',
        },
        idsToDelete: [],
        itemsToUpsert: [],
    });

    assert.deepEqual(res, { allowed: true });
});

test('GC-2: Prepaid order rejects item deletion, item upsert, total/subtotal/tax, cancelled, profile_id change, and replacement override', () => {
    const basePrev = {
        payment_status: 'Pagado',
        profile_id: 'client-1',
        logistics_data: { is_replacement: false },
    };

    const rDel = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: { delivery_date: '2026-12-06' },
        idsToDelete: ['item-1'],
        itemsToUpsert: [],
    });
    assert.equal(rDel.allowed, false);
    if (!rDel.allowed) assert.equal(rDel.code, 'PREPAID_ITEMS_LOCKED');

    const rUpsert = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: {},
        idsToDelete: [],
        itemsToUpsert: [{ id: 'item-1', quantity: 5 }],
    });
    assert.equal(rUpsert.allowed, false);
    if (!rUpsert.allowed) assert.equal(rUpsert.code, 'PREPAID_ITEMS_LOCKED');

    const rTotal = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: { total: 173800 },
        idsToDelete: [],
        itemsToUpsert: [],
    });
    assert.equal(rTotal.allowed, false);
    if (!rTotal.allowed) assert.equal(rTotal.code, 'PREPAID_TOTALS_LOCKED');

    const rCancel = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: { status: 'cancelled' },
        idsToDelete: [],
        itemsToUpsert: [],
    });
    assert.equal(rCancel.allowed, false);
    if (!rCancel.allowed) assert.equal(rCancel.code, 'PREPAID_CANCEL_LOCKED');

    const rClient = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: { profile_id: 'client-2' },
        idsToDelete: [],
        itemsToUpsert: [],
    });
    assert.equal(rClient.allowed, false);
    if (!rClient.allowed) assert.equal(rClient.code, 'PREPAID_CLIENT_LOCKED');

    const rRep = validatePrepaidOrderUpdate({
        previousOrder: basePrev,
        updates: { logistics_data: { is_replacement: true } },
        idsToDelete: [],
        itemsToUpsert: [],
    });
    assert.equal(rRep.allowed, false);
    if (!rRep.allowed) assert.equal(rRep.code, 'PREPAID_REPLACEMENT_LOCKED');
});

test('GC-4b: Unpaid order allows full item and total modifications', () => {
    const res = validatePrepaidOrderUpdate({
        previousOrder: {
            payment_status: 'Pendiente',
            profile_id: 'client-1',
            logistics_data: {},
        },
        updates: { total: 200000, subtotal: 200000, tax: 0 },
        idsToDelete: ['item-1'],
        itemsToUpsert: [{ product_id: 'p1', quantity: 2 }],
    });
    assert.deepEqual(res, { allowed: true });
});
