import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildB2BLineKey,
    computeB2BOrderEditDiff,
    evaluateB2BSelfServiceEditability,
    formatEditWindowDeadlineLabel,
    formatHour12,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
    type B2BSelfServiceContext,
    type B2BSelfServiceOrderInput,
} from '@/lib/b2b/b2bSelfServiceEditGuard';

function makeOrder(overrides: Partial<B2BSelfServiceOrderInput> = {}): B2BSelfServiceOrderInput {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        sequence_id: 3810,
        status: 'pending_approval',
        origin_source: 'web_b2b',
        delivery_date: '2026-12-30',
        created_at: '2026-12-29T15:00:00Z',
        invoice_id: null,
        billing_cut_id: null,
        assigned_route_id: null,
        payment_method: 'credit_b2b',
        payment_status: 'pending',
        logistics_data: null,
        ...overrides,
    };
}

function makeContext(overrides: Partial<B2BSelfServiceContext> = {}): B2BSelfServiceContext {
    return {
        canOrder: true,
        isStaffInspector: false,
        todayBogota: '2026-12-29',
        minDeliveryDate: '2026-12-30',
        cutoffEnabled: true,
        cutoffHour: 17,
        allowSundays: false,
        allowHolidays: false,
        vacationConfig: null,
        hasOperationalLaunchCutoff: false,
        hasLinkedSplitOrder: false,
        ...overrides,
    };
}

test('parseB2BCutoffHour maneja vacíos, strings, 0 y límites [0..23]', () => {
    assert.equal(parseB2BCutoffHour(undefined), 17);
    assert.equal(parseB2BCutoffHour(null), 17);
    assert.equal(parseB2BCutoffHour(''), 17);
    assert.equal(parseB2BCutoffHour('   '), 17);
    assert.equal(parseB2BCutoffHour('abc'), 17);
    assert.equal(parseB2BCutoffHour(-1), 17);
    assert.equal(parseB2BCutoffHour(24), 17);
    assert.equal(parseB2BCutoffHour('0'), 0);
    assert.equal(parseB2BCutoffHour(0), 0);
    assert.equal(parseB2BCutoffHour('17'), 17);
    assert.equal(parseB2BCutoffHour(23), 23);
});

test('isOperationalLaunchCutoffActive exige JSON con launched_at no vacío', () => {
    assert.equal(isOperationalLaunchCutoffActive(null), false);
    assert.equal(isOperationalLaunchCutoffActive(''), false);
    assert.equal(isOperationalLaunchCutoffActive('{bad json'), false);
    assert.equal(isOperationalLaunchCutoffActive(JSON.stringify({ launched_at: '' })), false);
    assert.equal(
        isOperationalLaunchCutoffActive(JSON.stringify({ launched_at: '2026-12-29T18:00:00Z' })),
        true
    );
});

test('formatHour12 formatea horas clave en español 12h', () => {
    assert.equal(formatHour12(0), '12:00 a. m.');
    assert.equal(formatHour12(9), '9:00 a. m.');
    assert.equal(formatHour12(12), '12:00 p. m.');
    assert.equal(formatHour12(17), '5:00 p. m.');
    assert.equal(formatHour12(23), '11:00 p. m.');
});

test('evaluateB2BSelfServiceEditability respeta las 9 compuertas y su precedencia', () => {
    const ok = evaluateB2BSelfServiceEditability(makeOrder(), makeContext());
    assert.equal(ok.canEdit, true);
    assert.equal(ok.canCancel, true);
    assert.equal(ok.uiVisibility, 'editable');
    assert.equal(ok.lockReasonCode, null);
    assert.equal(ok.deadlineLabel, 'hoy 5:00 p. m.');

    // 1. STAFF_INSPECTOR gana sobre NOT_AUTHORIZED y demás
    const staff = evaluateB2BSelfServiceEditability(
        makeOrder({ origin_source: 'admin_manual' }),
        makeContext({ isStaffInspector: true, canOrder: false })
    );
    assert.equal(staff.lockReasonCode, 'STAFF_INSPECTOR');
    assert.equal(staff.uiVisibility, 'historical');

    // 2. NOT_AUTHORIZED excluye locked_recent
    const noAuth = evaluateB2BSelfServiceEditability(
        makeOrder(),
        makeContext({ canOrder: false })
    );
    assert.equal(noAuth.lockReasonCode, 'NOT_AUTHORIZED');
    assert.equal(noAuth.uiVisibility, 'historical');

    // 3. NOT_WEB_B2B
    const notWeb = evaluateB2BSelfServiceEditability(
        makeOrder({ origin_source: 'email_ingestion' }),
        makeContext()
    );
    assert.equal(notWeb.lockReasonCode, 'NOT_WEB_B2B');
    assert.equal(notWeb.uiVisibility, 'historical');

    // 4. SPLIT_ORDER_SUPPORT_ONLY (por flag o hijo vinculado)
    const splitChild = evaluateB2BSelfServiceEditability(
        makeOrder({ logistics_data: { is_off_agreement_split: true } }),
        makeContext()
    );
    assert.equal(splitChild.lockReasonCode, 'SPLIT_ORDER_SUPPORT_ONLY');
    assert.equal(splitChild.uiVisibility, 'locked_recent');

    const splitParent = evaluateB2BSelfServiceEditability(
        makeOrder(),
        makeContext({ hasLinkedSplitOrder: true })
    );
    assert.equal(splitParent.lockReasonCode, 'SPLIT_ORDER_SUPPORT_ONLY');
    assert.equal(splitParent.uiVisibility, 'locked_recent');

    // 5. STATUS_LOCKED
    const statusLocked = evaluateB2BSelfServiceEditability(
        makeOrder({ status: 'para_compra' }),
        makeContext()
    );
    assert.equal(statusLocked.lockReasonCode, 'STATUS_LOCKED');
    assert.equal(statusLocked.uiVisibility, 'locked_recent');

    // 6. ROUTE_ASSIGNED
    const routeAssigned = evaluateB2BSelfServiceEditability(
        makeOrder({ assigned_route_id: 'route-1' }),
        makeContext()
    );
    assert.equal(routeAssigned.lockReasonCode, 'ROUTE_ASSIGNED');

    // 7. OPERATIONAL_LAUNCHED (por cutoff o dispatch_snapshot)
    const launchCutoff = evaluateB2BSelfServiceEditability(
        makeOrder(),
        makeContext({ hasOperationalLaunchCutoff: true })
    );
    assert.equal(launchCutoff.lockReasonCode, 'OPERATIONAL_LAUNCHED');

    // 8. unified_invoice_id / billing_cut_id -> OPERATIONAL_LAUNCHED y historical
    const unifiedInv = evaluateB2BSelfServiceEditability(
        makeOrder({ logistics_data: { unified_invoice_id: 'fv-1' } }),
        makeContext()
    );
    assert.equal(unifiedInv.lockReasonCode, 'OPERATIONAL_LAUNCHED');
    assert.equal(unifiedInv.uiVisibility, 'historical');

    const billingCut = evaluateB2BSelfServiceEditability(
        makeOrder({ billing_cut_id: 'cut-1' }),
        makeContext()
    );
    assert.equal(billingCut.lockReasonCode, 'OPERATIONAL_LAUNCHED');
    assert.equal(billingCut.uiVisibility, 'historical');

    // 8b. Prepago bloqueado -> MONETARILY_LOCKED
    const prepaid = evaluateB2BSelfServiceEditability(
        makeOrder({ payment_method: 'wompi', payment_status: 'paid' }),
        makeContext()
    );
    assert.equal(prepaid.lockReasonCode, 'MONETARILY_LOCKED');

    // 9. CUTOFF_PASSED
    const cutoffPassed = evaluateB2BSelfServiceEditability(
        makeOrder({ delivery_date: '2026-12-29' }),
        makeContext({ todayBogota: '2026-12-29', minDeliveryDate: '2026-12-30' })
    );
    assert.equal(cutoffPassed.lockReasonCode, 'CUTOFF_PASSED');
    assert.equal(cutoffPassed.uiVisibility, 'locked_recent');
});

test('formatEditWindowDeadlineLabel maneja cutoff deshabilitado, hoy y días futuros', () => {
    const noCutoff = formatEditWindowDeadlineLabel(
        '2026-12-31',
        makeContext({ cutoffEnabled: false })
    );
    assert.ok(noCutoff.startsWith('antes del despacho ('));

    const futureLabel = formatEditWindowDeadlineLabel(
        '2027-01-05',
        makeContext({ todayBogota: '2026-12-29', cutoffHour: 17 })
    );
    assert.ok(futureLabel.includes('5:00 p. m.'));
    assert.ok(!futureLabel.startsWith('hoy'));
});

test('computeB2BOrderEditDiff separa agregados, ajustados, quitados y variantes por lineKey', () => {
    assert.equal(buildB2BLineKey('p1', 'Madura'), 'p1::Madura');
    const diff = computeB2BOrderEditDiff(
        [
            { product_id: 'p1', name: 'Tomate', quantity: 10, unit: 'Kg', unit_price: 5000, variant_label: 'Madura' },
            { product_id: 'p2', name: 'Cebolla', quantity: 5, unit: 'Kg', unit_price: 3000 },
        ],
        [
            { product_id: 'p1', name: 'Tomate', quantity: 12, unit: 'Kg', unit_price: 5000, variant_label: 'Madura' },
            { product_id: 'p1', name: 'Tomate', quantity: 4, unit: 'Kg', unit_price: 5000, variant_label: 'Verde' },
        ]
    );
    assert.equal(diff.added.length, 1);
    assert.equal(diff.added[0].variant_label, 'Verde');
    assert.equal(diff.adjusted.length, 1);
    assert.equal(diff.adjusted[0].previousQty, 10);
    assert.equal(diff.adjusted[0].nextQty, 12);
    assert.equal(diff.removed.length, 1);
    assert.equal(diff.removed[0].product_id, 'p2');
    assert.equal(diff.hasItemChanges, true);
    assert.equal(diff.previousTotal, 65000);
    assert.equal(diff.nextTotal, 80000);
    assert.equal(diff.deltaTotal, 15000);
});
