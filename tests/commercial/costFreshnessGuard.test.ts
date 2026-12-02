import test from 'node:test';
import assert from 'node:assert/strict';
import {
    COST_CRITICAL_MAX_DAYS,
    COST_WARNING_MIN_DAYS,
    evaluateCostAndonStatus,
    isSafePurchaseForCost
} from '../../src/lib/commercial/costFreshnessGuard';

test('evaluateCostAndonStatus marks <= 0 or missing cost as CRITICAL_NO_COST', () => {
    const ref = new Date('2026-12-01T15:00:00Z').getTime();
    assert.equal(evaluateCostAndonStatus(0, '2026-12-01T10:00:00Z', ref).status, 'CRITICAL_NO_COST');
    assert.equal(evaluateCostAndonStatus(null, '2026-12-01T10:00:00Z', ref).isBlocked, true);
    assert.equal(evaluateCostAndonStatus(-100, '2026-12-01T10:00:00Z', ref).isBlocked, true);
});

test('evaluateCostAndonStatus enforces 11-15d WARNING_DUE_SOON and >15d CRITICAL_EXPIRED', () => {
    const ref = new Date('2026-12-01T15:00:00Z').getTime();
    const fresh = evaluateCostAndonStatus(2500, '2026-11-24T15:00:00Z', ref); // 7d
    assert.equal(fresh.status, 'FRESH');
    assert.equal(fresh.isBlocked, false);
    assert.equal(fresh.isWarning, false);

    const warn = evaluateCostAndonStatus(2500, '2026-11-20T15:00:00Z', ref); // 11d
    assert.equal(warn.status, 'WARNING_DUE_SOON');
    assert.equal(warn.daysOld, COST_WARNING_MIN_DAYS);
    assert.equal(warn.isWarning, true);
    assert.equal(warn.isBlocked, false);

    const boundary15 = evaluateCostAndonStatus(2500, '2026-11-16T15:00:00Z', ref); // 15d
    assert.equal(boundary15.status, 'WARNING_DUE_SOON');
    assert.equal(boundary15.daysOld, COST_CRITICAL_MAX_DAYS);
    assert.equal(boundary15.isBlocked, false);

    const expired16 = evaluateCostAndonStatus(2500, '2026-11-15T15:00:00Z', ref); // 16d
    assert.equal(expired16.status, 'CRITICAL_EXPIRED');
    assert.equal(expired16.isBlocked, true);
});

test('GC-1: isSafePurchaseForCost blocks pre-digital 2025 imports and unitless Kg bulk entries', () => {
    assert.equal(
        isSafePurchaseForCost({ is_pre_digital_entry: true, purchase_unit: 'Kg' }, 'Kg'),
        false
    );
    assert.equal(
        isSafePurchaseForCost({ is_pre_digital_entry: false, purchase_unit: null }, 'Kg'),
        false
    );
    assert.equal(
        isSafePurchaseForCost({ is_pre_digital_entry: false, purchase_unit: '' }, 'Kilo'),
        false
    );
    assert.equal(
        isSafePurchaseForCost({ is_pre_digital_entry: false, purchase_unit: 'Kg' }, 'Kg'),
        true
    );
    assert.equal(
        isSafePurchaseForCost({ is_pre_digital_entry: false, purchase_unit: null }, 'Unidad'),
        true
    );
});
