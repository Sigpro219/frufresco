import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AGREEMENT_SAME_DAY_CUTOFF_HOUR_BOGOTA,
    buildPostCutoffConfirmMessage,
    evaluateAgreementEffectiveWindow,
    getBogotaHourMinute,
} from '../../src/lib/commercial/agreementEffectiveGuard';

test('agreementEffectiveGuard: cutoff constant is 13 (1:00 PM COT)', () => {
    assert.equal(AGREEMENT_SAME_DAY_CUTOFF_HOUR_BOGOTA, 13);
});

test('agreementEffectiveGuard: future start_date never triggers post-cutoff warning', () => {
    const afterCutoff = new Date('2026-12-01T20:15:00.000Z'); // 15:15 COT
    const res = evaluateAgreementEffectiveWindow('2026-12-02', afterCutoff);
    assert.equal(res.status, 'future');
    assert.equal(res.requiresPostCutoffWarning, false);
    assert.equal(res.todayBogota, '2026-12-01');
});

test('agreementEffectiveGuard: same-day before 1:00 PM COT (08:30 and 12:59 COT) is allowed without warning', () => {
    const morning = new Date('2026-12-01T13:30:00.000Z'); // 08:30 COT
    const resMorning = evaluateAgreementEffectiveWindow('2026-12-01', morning);
    assert.equal(resMorning.status, 'same_day_morning');
    assert.equal(resMorning.requiresPostCutoffWarning, false);
    assert.equal(resMorning.bogotaHour, 8);

    const justBeforeCutoff = new Date('2026-12-01T17:59:00.000Z'); // 12:59 COT
    const resJustBefore = evaluateAgreementEffectiveWindow('2026-12-01', justBeforeCutoff);
    assert.equal(resJustBefore.status, 'same_day_morning');
    assert.equal(resJustBefore.requiresPostCutoffWarning, false);
    assert.equal(resJustBefore.bogotaHour, 12);
    assert.equal(resJustBefore.bogotaMinute, 59);
});

test('agreementEffectiveGuard: same-day at or after 1:00 PM COT (13:00 and 15:45 COT) triggers non-blocking warning', () => {
    const exactCutoff = new Date('2026-12-01T18:00:00.000Z'); // 13:00 COT
    const resExact = evaluateAgreementEffectiveWindow('2026-12-01', exactCutoff);
    assert.equal(resExact.status, 'same_day_after_cutoff');
    assert.equal(resExact.requiresPostCutoffWarning, true);
    assert.equal(resExact.bogotaHour, 13);

    const afternoon = new Date('2026-12-01T20:45:00.000Z'); // 15:45 COT
    const resAfternoon = evaluateAgreementEffectiveWindow('2026-12-01', afternoon);
    assert.equal(resAfternoon.status, 'same_day_after_cutoff');
    assert.equal(resAfternoon.requiresPostCutoffWarning, true);
    assert.equal(resAfternoon.bogotaHour, 15);
    assert.equal(resAfternoon.bogotaMinute, 45);
});

test('agreementEffectiveGuard: retroactive start_date respects 1:00 PM COT cutoff', () => {
    const morning = new Date('2026-12-01T15:00:00.000Z'); // 10:00 COT
    const resMorning = evaluateAgreementEffectiveWindow('2026-11-30', morning);
    assert.equal(resMorning.status, 'retroactive_morning');
    assert.equal(resMorning.requiresPostCutoffWarning, false);

    const afternoon = new Date('2026-12-01T19:00:00.000Z'); // 14:00 COT
    const resAfternoon = evaluateAgreementEffectiveWindow('2026-11-30', afternoon);
    assert.equal(resAfternoon.status, 'retroactive_after_cutoff');
    assert.equal(resAfternoon.requiresPostCutoffWarning, true);
});

test('agreementEffectiveGuard: getBogotaHourMinute formats 12h COT and buildPostCutoffConfirmMessage includes key warning', () => {
    const hm = getBogotaHourMinute(new Date('2026-12-01T19:05:00.000Z')); // 14:05 COT
    assert.equal(hm.hour, 14);
    assert.equal(hm.minute, 5);
    assert.equal(hm.formattedTime, '2:05 p. m. COT');

    const msg = buildPostCutoffConfirmMessage({
        agreementName: 'Lista General Quincenal',
        startDate: '2026-12-01',
        formattedTime: hm.formattedTime,
        openUnbilledOrdersCount: 7,
        affectedClientsCount: 12,
    });
    assert.match(msg, /Pedidos abiertos sin facturar detectados: 7/);
    assert.match(msg, /¿está seguro que quiere hacerlo\?/);
});
