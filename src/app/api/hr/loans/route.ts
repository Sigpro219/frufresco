import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { buildLoanSchedule } from '@/lib/hr/loanCalculator';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PostLoanSchema = z.object({
    collaborator_id: z.string().uuid(),
    principal_cop: z.number().positive(),
    interest_rate_pct: z.number().min(0).max(100).default(0),
    interest_basis: z.enum(['none', 'monthly_flat', 'fortnightly_flat', 'total_flat']).default('monthly_flat'),
    installments_count: z.number().int().min(1).max(60),
    disbursement_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    disbursement_method: z.enum(['cash_box', 'bank_transfer', 'digital_wallet']),
    first_period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    notes: z.string().max(400).optional(),
});

const PatchLoanSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('approve_disburse'), loan_id: z.string().uuid(), receipt_document_id: z.string().uuid().optional() }),
    z.object({ action: z.literal('cancel'), loan_id: z.string().uuid(), notes: z.string().min(3).max(400) }),
    z.object({ action: z.literal('prepay_cash'), loan_id: z.string().uuid(), amount_cop: z.number().positive() }),
]);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { data: loans, error } = await supabaseAdmin
            .from('hr_loans')
            .select('*, collaborators(id, contact_name, document_id, role), hr_loan_installments(*)')
            .order('created_at', { ascending: false })
            .limit(200);

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        return NextResponse.json({ success: true, loans: loans || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/loans', { module: 'hr/loans' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = PostLoanSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Datos de préstamo inválidos.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const schedule = buildLoanSchedule({
            principalCop: body.principal_cop,
            interestRatePct: body.interest_rate_pct,
            interestBasis: body.interest_basis,
            installmentsCount: body.installments_count,
            firstPeriodStart: body.first_period_start,
        });

        const { data: loan, error: lErr } = await supabaseAdmin
            .from('hr_loans')
            .insert({
                collaborator_id: body.collaborator_id,
                principal_cop: schedule.principalCop,
                interest_rate_pct: body.interest_rate_pct,
                interest_basis: body.interest_basis,
                installments_count: body.installments_count,
                total_payable_cop: schedule.totalPayableCop,
                remaining_balance_cop: schedule.totalPayableCop,
                disbursement_date: body.disbursement_date,
                disbursement_method: body.disbursement_method,
                first_period_start: body.first_period_start,
                status: 'pending_approval',
                created_by: auth.userId!,
                notes: body.notes ?? null,
            })
            .select()
            .single();

        if (lErr || !loan) {
            return NextResponse.json({ success: false, error: lErr?.message || 'Error creando préstamo.' }, { status: 500 });
        }

        const instRows = schedule.installments.map((inst) => ({
            loan_id: loan.id,
            installment_number: inst.installmentNumber,
            scheduled_period_start: inst.scheduledPeriodStart,
            principal_part_cop: inst.principalPartCop,
            interest_part_cop: inst.interestPartCop,
            total_installment_cop: inst.totalInstallmentCop,
            status: 'pending',
        }));

        const { error: iErr } = await supabaseAdmin.from('hr_loan_installments').insert(instRows);
        if (iErr) {
            await supabaseAdmin.from('hr_loans').delete().eq('id', loan.id);
            return NextResponse.json({ success: false, error: iErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'LOAN_CREATE',
            module: 'PAYROLL',
            details: {
                loan_id: loan.id,
                target_collaborator_id: body.collaborator_id,
                principal_cop: schedule.principalCop,
                total_payable_cop: schedule.totalPayableCop,
                installments_count: body.installments_count,
            },
        });

        return NextResponse.json({ success: true, loan, installments: instRows });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/loans', { module: 'hr/loans' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchLoanSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        if (body.action === 'approve_disburse') {
            const { data, error } = await supabaseAdmin
                .from('hr_loans')
                .update({
                    status: 'active',
                    approved_by: auth.userId!,
                    approved_at: new Date().toISOString(),
                    ...(body.receipt_document_id ? { receipt_document_id: body.receipt_document_id } : {}),
                })
                .eq('id', body.loan_id)
                .eq('status', 'pending_approval')
                .select()
                .single();

            if (error || !data) {
                return NextResponse.json({ success: false, error: error?.message || 'Préstamo no está pendiente.' }, { status: 409 });
            }
            return NextResponse.json({ success: true, loan: data });
        }

        if (body.action === 'cancel') {
            const { data, error } = await supabaseAdmin
                .from('hr_loans')
                .update({ status: 'cancelled', notes: body.notes })
                .eq('id', body.loan_id)
                .in('status', ['pending_approval', 'active'])
                .select()
                .single();
            if (error || !data) return NextResponse.json({ success: false, error: error?.message || 'No cancelable.' }, { status: 409 });
            await supabaseAdmin
                .from('hr_loan_installments')
                .update({ status: 'reversed' })
                .eq('loan_id', body.loan_id)
                .eq('status', 'pending');
            return NextResponse.json({ success: true, loan: data });
        }

        // prepay_cash: abono extraordinario en caja sobre cuotas pendientes en orden
        const { data: loan } = await supabaseAdmin
            .from('hr_loans')
            .select('id, remaining_balance_cop, status')
            .eq('id', body.loan_id)
            .eq('status', 'active')
            .single();

        if (!loan) return NextResponse.json({ success: false, error: 'Préstamo no activo.' }, { status: 404 });

        const { data: pendingInsts } = await supabaseAdmin
            .from('hr_loan_installments')
            .select('*')
            .eq('loan_id', body.loan_id)
            .eq('status', 'pending')
            .order('installment_number', { ascending: true });

        let budget = Math.round(body.amount_cop);
        const nowIso = new Date().toISOString();
        let appliedTotal = 0;

        for (const inst of pendingInsts || []) {
            if (budget <= 0) break;
            const due = Math.round(Number(inst.total_installment_cop) - Number(inst.paid_amount_cop || 0));
            if (due <= 0) continue;
            const payNow = Math.min(budget, due);
            const newPaid = Number(inst.paid_amount_cop || 0) + payNow;
            const full = newPaid >= Number(inst.total_installment_cop);
            await supabaseAdmin
                .from('hr_loan_installments')
                .update({
                    paid_amount_cop: newPaid,
                    status: full ? 'prepaid_cash' : 'pending',
                    paid_at: full ? nowIso : null,
                    payment_channel: 'cash_extraordinary',
                })
                .eq('id', inst.id);
            budget -= payNow;
            appliedTotal += payNow;
        }

        const newRemaining = Math.max(0, Math.round(Number(loan.remaining_balance_cop) - appliedTotal));
        const { data: updatedLoan } = await supabaseAdmin
            .from('hr_loans')
            .update({
                remaining_balance_cop: newRemaining,
                status: newRemaining === 0 ? 'paid' : 'active',
            })
            .eq('id', body.loan_id)
            .select()
            .single();

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'LOAN_PREPAY_CASH',
            module: 'PAYROLL',
            details: { loan_id: body.loan_id, applied_cop: appliedTotal, remaining_balance_cop: newRemaining },
        });

        return NextResponse.json({ success: true, loan: updatedLoan, applied_cop: appliedTotal });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/loans', { module: 'hr/loans' });
    }
}
