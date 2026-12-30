import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPaymentStatusPayload } from '../../src/lib/payments/statusResponse';
import {
    classifyB2BDocumentKind,
    computeOrderCreditNotesAndNet,
    fetchInvoiceBalancesStrict,
} from '../../src/lib/b2b/b2bInvoiceStatus';
import { buildWorldOfficeRcCsv, escapeHtmlText, parseWorldOfficeImportCsv } from '../../src/lib/billing/worldOfficeExport';

test('Escenario 709 Ola 3 — Minimización Status, Portal B2B & World Office CSV', async (t) => {
    await t.test('formatPaymentStatusPayload minimiza Branch A y Branch B sin sesión autenticada', () => {
        const anon = formatPaymentStatusPayload(
            {
                status: 'APPROVED',
                payment_status: 'Pagado',
                amount_in_cents: 45000000,
                currency: 'COP',
                reference: 'order-uuid-123',
                order_id: 'order-uuid-123',
                order_sequence: 9012,
                order_created_at: '2026-12-30T10:00:00Z',
                delivery_date: '2026-12-31',
                payment_method_type: 'NEQUI',
            },
            false
        );
        assert.deepEqual(anon, {
            status: 'APPROVED',
            payment_status: 'Pagado',
            order_sequence: 9012,
        });
        assert.equal('amount_in_cents' in anon, false);
        assert.equal('delivery_date' in anon, false);

        const authed = formatPaymentStatusPayload(
            {
                status: 'APPROVED',
                payment_status: 'Pagado',
                amount_in_cents: 45000000,
                currency: 'COP',
                reference: 'order-uuid-123',
                order_id: 'order-uuid-123',
                order_sequence: 9012,
                delivery_date: '2026-12-31',
                payment_method_type: 'NEQUI',
            },
            true
        );
        assert.equal(authed.amount_in_cents, 45000000);
        assert.equal(authed.delivery_date, '2026-12-31');
    });

    await t.test('classifyB2BDocumentKind y computeOrderCreditNotesAndNet calculan documento y neto sin doble descuento', () => {
        const inv = classifyB2BDocumentKind({ id: 'ord-1', total: 500000 }, 'FV-70001');
        assert.equal(inv.documentKind, 'invoice');
        assert.equal(inv.isUnpricedOffAgreement, false);

        const rem = classifyB2BDocumentKind({ id: 'ord-2', total: 500000 }, null);
        assert.equal(rem.documentKind, 'remission');

        const net = computeOrderCreditNotesAndNet(
            1000000,
            [{ id: 'nc-1', invoice_number: 'NC-100', total_final: 200000 }],
            [{ status: 'approved', credit_note_number: 'NC-100', calculated_amount: 200000 }]
        );
        assert.equal(net.creditNoteTotal, 200000);
        assert.equal(net.netTotal, 800000);
    });

    await t.test('parseWorldOfficeImportCsv y buildWorldOfficeRcCsv procesan filas exactamente', () => {
        const parsed = parseWorldOfficeImportCsv(
            'FV-1001,2026-12-28,450000,RC-901\nFV-1002;2026-12-29;120000;',
            '2026-12-30'
        );
        assert.equal(parsed.length, 2);
        assert.equal(parsed[0].invoice_number, 'FV-1001');
        assert.equal(parsed[0].amount_received, 450000);
        assert.equal(parsed[0].reference_number, 'RC-901');
        assert.equal(parsed[1].reference_number, null);

        const csv = buildWorldOfficeRcCsv([
            {
                id: '12345678-abcd-ef00-1111-222233334444',
                payment_date: '2026-12-30',
                origin: 'manual',
                payment_method: 'transferencia',
                reference_number: '=SUM(A1)',
                bank_name: '+Bancolombia',
                amount_received: 750000,
                status: 'posted',
            },
        ]);
        assert.match(csv, /^Fecha,Recibo_ID,Origen,Metodo,Banco,Referencia,Monto_COP,Estado/);
        assert.match(csv, /2026-12-30,RC-12345678,manual,transferencia,'\+Bancolombia,'=SUM\(A1\),750000,Aplicado/);
    });

    await t.test('escapeHtmlText neutraliza XSS almacenado en Estado de Cuenta', () => {
        const escaped = escapeHtmlText('<img src=x onerror="alert(1)"> & \'test\'');
        assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;test&#39;');
    });

    await t.test('fetchInvoiceBalancesStrict propaga error PostgREST en vez de degradar silenciosamente', async () => {
        await assert.rejects(
            () =>
                fetchInvoiceBalancesStrict(
                    async () => ({
                        data: null,
                        error: { code: '42501', message: 'permission denied' },
                    }),
                    ['inv-1', 'inv-2']
                ),
            /\[v_billing_invoice_balances\] 42501: permission denied/
        );

        const rows = await fetchInvoiceBalancesStrict(
            async (ids: string[]) => ({
                data: ids.map((id) => ({
                    id,
                    net_balance: 1000,
                    derived_payment_status: 'partial',
                })),
                error: null,
            }),
            ['inv-1', 'inv-2', 'inv-3'],
            2
        );
        assert.equal(rows.length, 3);
        assert.equal(rows[2].id, 'inv-3');
    });
});
