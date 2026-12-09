import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyDeliveryDateChangeSpaceReset,
    formatShortDeliveryDateLabel,
    hasNonWorkingDayJump,
    isOrderLockedForDeliveryDateRatification,
    LOCKED_STATUSES_FOR_DELIVERY_DATE_RATIFICATION,
    normalizeDateOnly,
    shouldPromptDeliveryDateRatificationOnPrint,
} from '../../src/lib/orders/deliveryDatePrintGuard';

test('GC-1: shouldPromptDeliveryDateRatificationOnPrint returns false for today, past dates, or post-19:00 COT UTC timestamps', () => {
    assert.equal(shouldPromptDeliveryDateRatificationOnPrint('2026-12-07', '2026-12-07'), false);
    assert.equal(shouldPromptDeliveryDateRatificationOnPrint('2026-12-06', '2026-12-07'), false);
    assert.equal(shouldPromptDeliveryDateRatificationOnPrint('2026-12-07T18:11:00Z', '2026-12-07'), false);
    // 2026-12-08T01:30:00.000Z === 2026-12-07 20:30 COT (mismo día en Bogotá, cero falso positivo nocturno)
    assert.equal(shouldPromptDeliveryDateRatificationOnPrint('2026-12-08T01:30:00.000Z', '2026-12-07'), false);
});

test('GC-1b: normalizeDateOnly rejects corrupt suffixes, timezone-less timestamps, and non-existent Gregorian dates without rollover', () => {
    assert.equal(normalizeDateOnly('2026-12-09'), '2026-12-09');
    assert.equal(normalizeDateOnly('2026-12-09T17:00:00.000Z'), '2026-12-09');
    assert.equal(normalizeDateOnly('2026-12-09T00:00:00-05:00'), '2026-12-09');
    assert.equal(normalizeDateOnly('2024-02-29'), '2024-02-29');
    assert.equal(normalizeDateOnly('2026-02-29'), null);
    assert.equal(normalizeDateOnly('2026-02-31'), null);
    assert.equal(normalizeDateOnly('2026-02-31T10:00:00Z'), null);
    assert.equal(normalizeDateOnly('2026-13-45'), null);
    assert.equal(normalizeDateOnly('2026-12-09-BASURA'), null);
    assert.equal(normalizeDateOnly('2026-12-09 10:00 (BASURA)'), null);
    assert.equal(normalizeDateOnly('2026-12-09T02:00:00'), null);
    assert.equal(normalizeDateOnly(null), null);
    assert.equal(normalizeDateOnly('invalid'), null);
    assert.equal(shouldPromptDeliveryDateRatificationOnPrint('2026-02-31T10:00:00Z', '2026-02-28'), false);
});

test('GC-2/GC-3: shouldPromptDeliveryDateRatificationOnPrint returns true for editable future delivery dates', () => {
    assert.equal(
        shouldPromptDeliveryDateRatificationOnPrint('2026-12-08', '2026-12-07', {
            status: 'para_compra',
            invoice_id: null,
            billing_cut_id: null,
        }),
        true
    );
    assert.equal(
        shouldPromptDeliveryDateRatificationOnPrint('2026-12-09', '2026-12-07', {
            status: 'approved',
        }),
        true
    );
});

test('GC-4: hasNonWorkingDayJump detects >= 2 day jumps and formatShortDeliveryDateLabel returns exact Mié 09 Dic format', () => {
    assert.equal(hasNonWorkingDayJump('2026-12-07', '2026-12-07'), false);
    assert.equal(hasNonWorkingDayJump('2026-12-08', '2026-12-07'), false);
    assert.equal(hasNonWorkingDayJump('2026-12-09', '2026-12-07'), true);
    assert.equal(hasNonWorkingDayJump('2026-12-10', '2026-12-07'), true);
    assert.equal(hasNonWorkingDayJump('', '2026-12-07'), false);

    const label = formatShortDeliveryDateLabel('2026-12-09');
    assert.match(label, /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+ 09 [A-ZÁÉÍÓÚÑ][a-záéíóúñ]+$/);
    assert.equal(label, 'Mié 09 Dic');
    assert.equal(formatShortDeliveryDateLabel(null), '');
});

test('GC-5: applyDeliveryDateChangeSpaceReset clears warehouse_spaces and lock keys while preserving dispatch_snapshot on merge', () => {
    const existingLogistics = {
        spaces_locked_at: '2026-12-09T04:00:00.000Z',
        spaces_locked_reason: 'cutoff',
        assigned_space_label: 'ESPACIO 12',
        dispatch_snapshot: { captured_at: '2026-12-07T18:00:00.000Z', items: [{ product_id: 'p1', quantity: 10 }] },
        route_zone: 'NORTE',
        collaborator_id: 'collab-uuid-1',
    };
    const reset = applyDeliveryDateChangeSpaceReset({ delivery_date: '2026-12-07' }, existingLogistics);
    assert.deepEqual(reset.warehouse_spaces, []);
    assert.equal(reset.delivery_date, '2026-12-07');
    assert.equal('spaces_locked_at' in reset.logistics_data, false);
    assert.equal('spaces_locked_reason' in reset.logistics_data, false);
    assert.equal('assigned_space_label' in reset.logistics_data, false);
    assert.deepEqual(reset.logistics_data.dispatch_snapshot, existingLogistics.dispatch_snapshot);
    assert.equal(reset.logistics_data.route_zone, 'NORTE');
    assert.equal(reset.logistics_data.collaborator_id, 'collab-uuid-1');

    // Rama destructiva: incoming effectiveUpdates.logistics_data presente NO debe borrar dispatch_snapshot ni route_zone/collaborator_id
    const mergedReset = applyDeliveryDateChangeSpaceReset(
        { delivery_date: '2026-12-07', logistics_data: { manual_note: 'Portería' } },
        existingLogistics
    );
    assert.deepEqual(mergedReset.warehouse_spaces, []);
    assert.equal(mergedReset.logistics_data.manual_note, 'Portería');
    assert.equal('spaces_locked_at' in mergedReset.logistics_data, false);
    assert.equal('spaces_locked_reason' in mergedReset.logistics_data, false);
    assert.equal('assigned_space_label' in mergedReset.logistics_data, false);
    assert.deepEqual(mergedReset.logistics_data.dispatch_snapshot, existingLogistics.dispatch_snapshot);
    assert.equal(mergedReset.logistics_data.route_zone, 'NORTE');
    assert.equal(mergedReset.logistics_data.collaborator_id, 'collab-uuid-1');
});

test('GC-6: fiscal and closed-status locks prevent prompt and report locked accurately', () => {
    for (const lockedStatus of LOCKED_STATUSES_FOR_DELIVERY_DATE_RATIFICATION) {
        assert.equal(isOrderLockedForDeliveryDateRatification({ status: lockedStatus }), true);
        assert.equal(
            shouldPromptDeliveryDateRatificationOnPrint('2026-12-09', '2026-12-07', { status: lockedStatus }),
            false
        );
    }
    assert.equal(
        isOrderLockedForDeliveryDateRatification({ status: 'approved', invoice_id: 'inv-123' }),
        true
    );
    assert.equal(
        shouldPromptDeliveryDateRatificationOnPrint('2026-12-09', '2026-12-07', {
            status: 'approved',
            invoice_id: 'inv-123',
        }),
        false
    );
    assert.equal(
        shouldPromptDeliveryDateRatificationOnPrint('2026-12-09', '2026-12-07', {
            status: 'approved',
            billing_cut_id: 'cut-456',
        }),
        false
    );
});
