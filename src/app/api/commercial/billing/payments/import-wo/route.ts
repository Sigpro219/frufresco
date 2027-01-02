import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { insertAuditLogSafe, verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';
import {
    hasBillingApiPermission,
    recalculateInvoicesAndOrdersStatus,
} from '@/lib/billing/billingPaymentsService';

export const dynamic = 'force-dynamic';

const ImportWoRowSchema = z.object({
    invoice_number: z.string().trim().min(1),
    payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amount_received: z.number().min(0),
    payment_method: z
        .enum(['transferencia', 'efectivo_ruta', 'wompi', 'cheque', 'consignacion', 'cruce_nc', 'otro'])
        .optional()
        .default('transferencia'),
    reference_number: z.string().max(120).optional().nullable(),
    retefuente_amount: z.number().min(0).optional().default(0),
    reteica_amount: z.number().min(0).optional().default(0),
    reteiva_amount: z.number().min(0).optional().default(0),
    cent_adjustment: z.number().min(-100).max(100).optional().default(0),
});

const ImportWoSchema = z.object({
    dryRun: z.boolean().default(true),
    rows: z.array(ImportWoRowSchema).min(1).max(2000),
});

export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const allowed = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.portfolio.ledger.edit',
        ]);
        if (!allowed) {
            return NextResponse.json(
                { error: 'Acceso denegado: requiere permiso admin.commercial.billing.portfolio.ledger.edit' },
                { status: 403 }
            );
        }

        const rawBody = await req.json().catch(() => ({}));
        const parsed = ImportWoSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                { error: 'Payload de importación World Office inválido', details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const { dryRun, rows } = parsed.data;
        const invoiceNumbers = Array.from(new Set(rows.map((r) => r.invoice_number.trim().toUpperCase())));

        const invoices: Array<{
            id: string;
            invoice_number: string | null;
            order_id: string | null;
            total_final: number | null;
            is_credit_note: boolean | null;
            orders: { profile_id: string | null } | Array<{ profile_id: string | null }> | null;
        }> = [];
        for (let i = 0; i < invoiceNumbers.length; i += 200) {
            const chunk = invoiceNumbers.slice(i, i + 200);
            const { data: invPage, error: invErr } = await supabaseAdmin
                .from('billing_invoices')
                .select('id, invoice_number, order_id, total_final, is_credit_note, orders:orders!billing_invoices_order_id_fkey(profile_id)')
                .in('invoice_number', chunk);
            if (invErr) return NextResponse.json({ error: invErr.message }, { status: 500 });
            if (invPage) invoices.push(...(invPage as typeof invoices));
        }

        const existingExtIds = new Set<string>();
        const candidateExtIds = Array.from(
            new Set(
                rows.map((r) => {
                    const key = r.invoice_number.trim().toUpperCase();
                    return r.reference_number?.trim() ? `${r.reference_number.trim()}::${key}` : `WO-${key}`;
                })
            )
        );
        for (let i = 0; i < candidateExtIds.length; i += 200) {
            const chunk = candidateExtIds.slice(i, i + 200);
            const { data: existingPays, error: existingErr } = await supabaseAdmin
                .from('billing_payments')
                .select('external_tx_id')
                .eq('origin', 'wo_import')
                .eq('status', 'posted')
                .in('external_tx_id', chunk);
            if (existingErr) return NextResponse.json({ error: existingErr.message }, { status: 500 });
            for (const p of existingPays || []) {
                if (p.external_tx_id) existingExtIds.add(p.external_tx_id);
            }
        }

        const invByNum = new Map<string, { id: string; order_id: string | null; profile_id: string | null }>();
        for (const inv of invoices || []) {
            if (inv.is_credit_note) continue;
            const orderObj = Array.isArray(inv.orders) ? inv.orders[0] : inv.orders;
            invByNum.set(String(inv.invoice_number || '').trim().toUpperCase(), {
                id: inv.id,
                order_id: inv.order_id,
                profile_id: (orderObj as { profile_id?: string | null } | null)?.profile_id ?? null,
            });
        }

        let matchedCount = 0;
        let skippedCount = 0;
        const unmatchedInvoices: string[] = [];
        const createdPaymentIds: string[] = [];
        const affectedInvoiceIds: string[] = [];

        let batchInsertError: string | null = null;
        try {
            for (const row of rows) {
                const key = row.invoice_number.trim().toUpperCase();
                const match = invByNum.get(key);
                if (!match) {
                    unmatchedInvoices.push(row.invoice_number);
                    continue;
                }
                if (!match.profile_id && !match.order_id) {
                    unmatchedInvoices.push(row.invoice_number);
                    continue;
                }
                const totalEffect =
                    row.amount_received +
                    row.retefuente_amount +
                    row.reteica_amount +
                    row.reteiva_amount +
                    row.cent_adjustment;
                if (totalEffect <= 0) {
                    skippedCount++;
                    continue;
                }

                const baseExtId = row.reference_number?.trim() ? `${row.reference_number.trim()}::${key}` : `WO-${key}`;
                if (existingExtIds.has(baseExtId)) {
                    skippedCount++;
                    continue;
                }

                matchedCount++;
                if (dryRun) {
                    existingExtIds.add(baseExtId);
                    continue;
                }
                const { data: payRow, error: payErr } = await supabaseAdmin
                    .from('billing_payments')
                    .insert({
                        profile_id: match.profile_id,
                        source_order_id: match.order_id,
                        payment_date: row.payment_date,
                        amount_received: Math.round(row.amount_received * 100) / 100,
                        payment_method: row.payment_method,
                        origin: 'wo_import',
                        reference_number: row.reference_number?.trim() || baseExtId,
                        external_tx_id: baseExtId,
                        status: 'posted',
                        created_by: auth.userId || null,
                    })
                    .select('id')
                    .single();

                if (payErr) {
                    if (payErr.code === '23505') {
                        matchedCount = Math.max(0, matchedCount - 1);
                        skippedCount++;
                        continue;
                    }
                    batchInsertError = payErr.message;
                    break;
                }

                const { error: allocErr } = await supabaseAdmin.from('billing_payment_allocations').insert({
                    payment_id: payRow.id,
                    invoice_id: match.id,
                    amount_applied: Math.round(row.amount_received * 100) / 100,
                    retefuente_amount: Math.round(row.retefuente_amount * 100) / 100,
                    reteica_amount: Math.round(row.reteica_amount * 100) / 100,
                    reteiva_amount: Math.round(row.reteiva_amount * 100) / 100,
                    cent_adjustment: Math.round(row.cent_adjustment * 100) / 100,
                });
                if (allocErr) {
                    await supabaseAdmin.from('billing_payments').delete().eq('id', payRow.id);
                    batchInsertError = allocErr.message;
                    break;
                }

                createdPaymentIds.push(payRow.id);
                affectedInvoiceIds.push(match.id);
            }
        } finally {
            if (!dryRun && affectedInvoiceIds.length > 0) {
                try {
                    await recalculateInvoicesAndOrdersStatus(supabaseAdmin, affectedInvoiceIds);
                } catch (recalcErr: unknown) {
                    const recalcMsg = recalcErr instanceof Error ? recalcErr.message : 'Error recalculando saldos';
                    batchInsertError = batchInsertError ? `${batchInsertError} | ${recalcMsg}` : recalcMsg;
                }
                await insertAuditLogSafe(supabaseAdmin, {
                    action: 'BILLING_PAYMENTS_IMPORT_WO',
                    module: 'billing_portfolio',
                    collaboratorName: auth.actorName || 'Staff Cartera',
                    collaboratorId: auth.collaboratorId,
                    details: {
                        matchedCount,
                        skippedCount,
                        createdCount: createdPaymentIds.length,
                        unmatchedCount: unmatchedInvoices.length,
                        partialError: batchInsertError,
                    },
                });
            }
        }

        if (batchInsertError) {
            return NextResponse.json({ error: batchInsertError }, { status: 500 });
        }

        return NextResponse.json({
            success: true,
            dryRun,
            matchedCount,
            skippedCount,
            unmatchedInvoices,
            createdPaymentIds,
        });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/commercial/billing/payments/import-wo', { module: 'billing' });
    }
}
