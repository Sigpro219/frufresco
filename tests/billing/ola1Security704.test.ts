import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWompiApprovalPayload } from '../../src/lib/payments/wompiValidation';

test('Escenario 709 Ola 1 — Validación P0 Wompi (RED-CAR-04)', async (t) => {
    await t.test('aprueba pago Wompi APPROVED en COP con coincidencia exacta y borde <= 100 centavos', () => {
        const exact = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: 15000000,
            orderTotalCop: 150000,
        });
        assert.equal(exact.ok, true);

        const plus100 = validateWompiApprovalPayload({
            currency: 'cop',
            amountInCents: 15000100,
            orderTotalCop: 150000,
        });
        assert.equal(plus100.ok, true);

        const minus100 = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: 14999900,
            orderTotalCop: 150000,
        });
        assert.equal(minus100.ok, true);
    });

    await t.test('rechaza Wompi APPROVED cuando cambia moneda o excede tolerancia de 100 centavos', () => {
        const badCurrency = validateWompiApprovalPayload({
            currency: 'USD',
            amountInCents: 15000000,
            orderTotalCop: 150000,
        });
        assert.equal(badCurrency.ok, false);
        if (!badCurrency.ok) assert.equal(badCurrency.reason, 'invalid_currency');

        const overTolerance = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: 15000101,
            orderTotalCop: 150000,
        });
        assert.equal(overTolerance.ok, false);
        if (!overTolerance.ok) assert.equal(overTolerance.reason, 'amount_mismatch');

        const negativeAmount = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: -100,
            orderTotalCop: 150000,
        });
        assert.equal(negativeAmount.ok, false);
        if (!negativeAmount.ok) assert.equal(negativeAmount.reason, 'invalid_amount');

        const zeroAmount = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: 0,
            orderTotalCop: 150000,
        });
        assert.equal(zeroAmount.ok, false);
        if (!zeroAmount.ok) assert.equal(zeroAmount.reason, 'invalid_amount');

        const nanAmount = validateWompiApprovalPayload({
            currency: 'COP',
            amountInCents: Number.NaN,
            orderTotalCop: 150000,
        });
        assert.equal(nanAmount.ok, false);
        if (!nanAmount.ok) assert.equal(nanAmount.reason, 'invalid_amount');
    });
});
