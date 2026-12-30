import test from 'node:test';
import assert from 'node:assert/strict';
import {
    computeAgingSummaryFromBalances,
    consolidatePaymentAllocations,
    deriveInvoicePaymentStatus,
    isBillingPermissionRuleActive,
    mapRouteStopMethodToPaymentMethod,
    recalculateInvoicesAndOrdersStatusWithDeps,
    validatePaymentConservation,
} from '../../src/lib/billing/billingPaymentsService';

test('Escenario 709 Ola 2 — Libro Mayor, Conservación & Aging Neto', async (t) => {
    await t.test('validatePaymentConservation exige tolerancia 0.00, ABS(cent_adjustment) <= 100 y efecto > 0', () => {
        const exact = validatePaymentConservation(500000, [
            { invoice_id: 'inv-1', amount_applied: 300000 },
            { invoice_id: 'inv-2', amount_applied: 200000, retefuente_amount: 12500 },
        ]);
        assert.equal(exact.ok, true);
        if (exact.ok) {
            assert.equal(exact.totalApplied, 500000);
            assert.equal(exact.totalWithholdings, 12500);
        }

        // Borde crítico: 500000.01 debe ser rechazado (tolerancia 0.00)
        const overOneCent = validatePaymentConservation(500000, [
            { invoice_id: 'inv-1', amount_applied: 500000.01 },
        ]);
        assert.equal(overOneCent.ok, false);

        // Borde crítico: cent_adjustment negativo fuera de [-100, 100] debe ser rechazado
        const badCentAdj = validatePaymentConservation(500000, [
            { invoice_id: 'inv-1', amount_applied: 500000, cent_adjustment: -101 },
        ]);
        assert.equal(badCentAdj.ok, false);

        const validCentAdj = validatePaymentConservation(500000, [
            { invoice_id: 'inv-1', amount_applied: 500000, cent_adjustment: -100 },
        ]);
        assert.equal(validCentAdj.ok, true);

        // Cierre 100% por retenciones con 0 efectivo permitido
        const retentionOnly = validatePaymentConservation(0, [
            { invoice_id: 'inv-1', amount_applied: 0, retefuente_amount: 25000 },
        ]);
        assert.equal(retentionOnly.ok, true);

        // Pago en 0 sin efecto financiero rechazado
        const zeroAll = validatePaymentConservation(0, [
            { invoice_id: 'inv-1', amount_applied: 0, retefuente_amount: 0, cent_adjustment: 0 },
        ]);
        assert.equal(zeroAll.ok, false);
    });

    await t.test('deriveInvoicePaymentStatus descuenta NC, abonos y retenciones', () => {
        const partial = deriveInvoicePaymentStatus(1000000, 200000, 300000, 25000);
        assert.equal(partial.netBalance, 475000);
        assert.equal(partial.status, 'partial');

        const paid = deriveInvoicePaymentStatus(1000000, 200000, 775000, 25000);
        assert.equal(paid.netBalance, 0);
        assert.equal(paid.status, 'paid');

        const pending = deriveInvoicePaymentStatus(1000000, 0, 0, 0);
        assert.equal(pending.netBalance, 1000000);
        assert.equal(pending.status, 'pending');
    });

    await t.test('mapRouteStopMethodToPaymentMethod normaliza efectivo/none/null a efectivo_ruta', () => {
        assert.equal(mapRouteStopMethodToPaymentMethod('transferencia'), 'transferencia');
        assert.equal(mapRouteStopMethodToPaymentMethod('efectivo'), 'efectivo_ruta');
        assert.equal(mapRouteStopMethodToPaymentMethod('none'), 'efectivo_ruta');
        assert.equal(mapRouteStopMethodToPaymentMethod(null), 'efectivo_ruta');
    });

    await t.test('computeAgingSummaryFromBalances agrupa saldos netos sin inflar facturas pagadas', () => {
        const summary = computeAgingSummaryFromBalances(
            [
                { due_date: '2026-12-30', net_balance: 500000, derived_payment_status: 'partial' }, // Al día
                { due_date: '2026-12-20', net_balance: 200000, derived_payment_status: 'pending' }, // 10d -> 1-15
                { due_date: '2026-12-05', net_balance: 300000, derived_payment_status: 'pending' }, // 25d -> 16-30
                { due_date: '2026-11-15', net_balance: 400000, derived_payment_status: 'pending' }, // 45d -> >30
                { due_date: '2026-11-01', net_balance: 999999, derived_payment_status: 'paid' }, // Ignorada
            ],
            '2026-12-30'
        );
        assert.equal(summary.totalNetPortfolio, 1400000);
        assert.equal(summary.alDia, 500000);
        assert.equal(summary.countAlDia, 1);
        assert.equal(summary.vencido1_15, 200000);
        assert.equal(summary.vencido16_30, 300000);
        assert.equal(summary.vencido30Mas, 400000);
    });

    await t.test('isBillingPermissionRuleActive falla cerrado en ALLOW malformado y mantiene DENY activo', () => {
        const now = Date.parse('2026-12-30T12:00:00Z');
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:2026-12-31T00:00:00Z', false, now), true);
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:2026-12-29T00:00:00Z', false, now), false);
        // Fecha malformada o imposible (rollover V8) en ALLOW -> fail-closed (false)
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:2026-99-99', false, now), false);
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:2026-02-31', false, now), false);
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:2027-02-31', false, now), false);
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:INVALID', false, now), false);
        assert.equal(isBillingPermissionRuleActive('billing_portfolio_access#until:', false, now), false);
        // Fecha malformada o imposible en DENY -> fail-closed (true, sigue bloqueando)
        assert.equal(isBillingPermissionRuleActive('-billing_portfolio_access#until:2026-99-99', true, now), true);
        assert.equal(isBillingPermissionRuleActive('-billing_portfolio_access#until:2026-02-31', true, now), true);
        assert.equal(isBillingPermissionRuleActive('-billing_portfolio_access#until:INVALID', true, now), true);
        assert.equal(isBillingPermissionRuleActive('-billing_portfolio_access#until:', true, now), true);
    });

    await t.test('consolidatePaymentAllocations agrupa duplicados, ordena por invoice_id y valida cent_adjustment consolidado', () => {
        const consolidated = consolidatePaymentAllocations([
            { invoice_id: 'inv-b', amount_applied: 50000, cent_adjustment: 60 },
            { invoice_id: 'inv-a', amount_applied: 100000 },
            { invoice_id: 'inv-b', amount_applied: 25000, retefuente_amount: 3500, cent_adjustment: 60 },
        ]);
        assert.equal(consolidated.length, 2);
        assert.equal(consolidated[0].invoice_id, 'inv-a');
        assert.equal(consolidated[1].invoice_id, 'inv-b');
        assert.equal(consolidated[1].amount_applied, 75000);
        assert.equal(consolidated[1].retefuente_amount, 3500);
        assert.equal(consolidated[1].cent_adjustment, 120);

        const conservation = validatePaymentConservation(175000, consolidated);
        assert.equal(conservation.ok, false);
    });

    await t.test('recalculateInvoicesAndOrdersStatusWithDeps falla cerrado ante error PostgREST sin mutar facturas pagadas', async () => {
        let updateCalled = false;

        await assert.rejects(
            () =>
                recalculateInvoicesAndOrdersStatusWithDeps(
                    {
                        fetchInvoices: async () => ({
                            data: [
                                {
                                    id: 'inv-1',
                                    order_id: 'ord-1',
                                    total_final: 500000,
                                    payment_status: 'paid',
                                    paid_at: '2026-12-30T12:00:00Z',
                                    payment_method: 'transferencia',
                                    is_credit_note: false,
                                },
                            ],
                            error: null,
                        }),
                        fetchCreditNotes: async () => ({ data: [], error: null }),
                        fetchPostedAllocations: async () => ({
                            data: null,
                            error: { message: 'statement timeout' },
                        }),
                        updateInvoice: async () => {
                            updateCalled = true;
                            return { error: null };
                        },
                        fetchOrderInvoices: async () => ({ data: [], error: null }),
                        updateOrder: async () => {
                            updateCalled = true;
                            return { error: null };
                        },
                    },
                    ['inv-1']
                ),
            /statement timeout/
        );
        assert.equal(updateCalled, false);
    });
});
