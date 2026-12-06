import { NextResponse } from 'next/server';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    calculatePayslipTotals,
    DEFAULT_PAYROLL_PARAMS,
    parsePayrollMovementAmountCop,
} from '@/lib/hr/payrollEngine';

export const dynamic = 'force-dynamic';

async function loadPayrollSettings(supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const { data } = await supabaseAdmin
        .from('app_settings')
        .select('key, value')
        .in('key', [
            'hr_payroll_smlv',
            'hr_payroll_transport_allowance',
            'hr_payroll_health_employee_pct',
            'hr_payroll_pension_employee_pct',
            'hr_payroll_purchase_cap_pct',
        ]);
    const map = new Map<string, number>();
    (data || []).forEach((r: any) => map.set(r.key, Number(r.value)));

    return {
        smlv: map.get('hr_payroll_smlv') || DEFAULT_PAYROLL_PARAMS.smlv,
        transportAllowance: map.get('hr_payroll_transport_allowance') || DEFAULT_PAYROLL_PARAMS.transportAllowance,
        healthPct: map.get('hr_payroll_health_employee_pct') || DEFAULT_PAYROLL_PARAMS.healthPct,
        pensionPct: map.get('hr_payroll_pension_employee_pct') || DEFAULT_PAYROLL_PARAMS.pensionPct,
        purchaseCapPct: map.get('hr_payroll_purchase_cap_pct') || DEFAULT_PAYROLL_PARAMS.purchaseCapPct,
    };
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const { searchParams } = new URL(req.url);
        const periodId = searchParams.get('periodId');

        const periodsRes = await supabaseAdmin
            .from('payroll_periods')
            .select('*')
            .order('period_start', { ascending: false })
            .limit(24);

        if (periodsRes.error) {
            return NextResponse.json({
                success: true,
                periods: [],
                payslips: [],
                migrationPending: true,
                error: periodsRes.error.message,
            });
        }

        const periods = periodsRes.data || [];
        const targetPeriodId = periodId || periods[0]?.id || null;

        let payslips: any[] = [];
        if (targetPeriodId) {
            const { data: slips } = await supabaseAdmin
                .from('payroll_payslips')
                .select('*')
                .eq('period_id', targetPeriodId)
                .order('collaborator_name', { ascending: true });
            payslips = slips || [];
        }

        return NextResponse.json({ success: true, periods, payslips, activePeriodId: targetPeriodId });
    } catch (err: any) {
        console.error('[GET /api/hr/payslips]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const body = await req.json();
        const periodStart = String(body?.periodStart || '');
        const periodEnd = String(body?.periodEnd || '');
        const halfLabel = body?.halfLabel === '2Q' ? '2Q' : '1Q';

        if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
            return NextResponse.json({ success: false, error: 'Fechas de quincena inválidas.' }, { status: 400 });
        }

        const params = await loadPayrollSettings(supabaseAdmin);

        const { data: existingPeriod } = await supabaseAdmin
            .from('payroll_periods')
            .select('*')
            .eq('period_start', periodStart)
            .eq('period_end', periodEnd)
            .maybeSingle();

        if (existingPeriod?.status === 'closed') {
            return NextResponse.json(
                { success: false, error: 'Este periodo ya está cerrado e inmutable.' },
                { status: 409 }
            );
        }

        let periodRecord = existingPeriod;
        if (!periodRecord) {
            const { data: createdPeriod, error: pErr } = await supabaseAdmin
                .from('payroll_periods')
                .insert({
                    period_start: periodStart,
                    period_end: periodEnd,
                    half_label: halfLabel,
                    status: 'draft',
                    smlv_snapshot: params.smlv,
                    transport_allowance_snapshot: params.transportAllowance,
                    health_pct_snapshot: params.healthPct,
                    pension_pct_snapshot: params.pensionPct,
                })
                .select()
                .single();
            if (pErr) {
                return NextResponse.json({ success: false, error: pErr.message }, { status: 500 });
            }
            periodRecord = createdPeriod;
        }

        const { data: collabs } = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name, document_id, base_salary, has_transport_allowance, is_active')
            .eq('is_active', true)
            .order('contact_name', { ascending: true });

        const { startUtcIso } = getBogotaDayRangeUtcIso(periodStart);
        const { endUtcIso } = getBogotaDayRangeUtcIso(periodEnd);

        const { data: empMovs } = await supabaseAdmin
            .from('inventory_movements')
            .select('id, notes, payroll_amount_cop, collaborator_id, reference_id, created_at')
            .eq('reference_type', 'employee_sale')
            .gte('created_at', startUtcIso)
            .lte('created_at', endUtcIso);

        const { data: empOrders } = await supabaseAdmin
            .from('orders')
            .select('id, delivery_fee, status, logistics_data')
            .eq('payment_method', 'payroll_deduction')
            .gte('delivery_date', periodStart)
            .lte('delivery_date', periodEnd)
            .not('status', 'in', '("cancelled","rejected")');

        const { data: existingSlips } = await supabaseAdmin
            .from('payroll_payslips')
            .select('*')
            .eq('period_id', periodRecord.id);

        const existingMap = new Map<string, any>();
        (existingSlips || []).forEach((s: any) => existingMap.set(s.collaborator_id, s));

        const rowsToUpsert = (collabs || []).map((c: any) => {
            const cName = String(c.contact_name || '').trim();
            const cDoc = String(c.document_id || '').trim();
            const nameLower = cName.toLowerCase();
            const docLower = cDoc.toLowerCase();

            let ordinaryMovs = 0;
            const orderIds = new Set<string>();
            for (const m of (empMovs || []) as any[]) {
                const notesLower = String(m.notes || '').toLowerCase();
                const matchId = m.collaborator_id && m.collaborator_id === c.id;
                const matchDoc = docLower.length >= 4 && notesLower.includes(docLower);
                const matchName = nameLower.length >= 3 && notesLower.includes(nameLower);
                if (matchId || matchDoc || matchName) {
                    ordinaryMovs += parsePayrollMovementAmountCop(m);
                    if (m.reference_id) orderIds.add(String(m.reference_id));
                }
            }

            let deliveryFees = 0;
            for (const ord of (empOrders || []) as any[]) {
                const logId = ord.logistics_data?.collaborator_id;
                const logDoc = String(ord.logistics_data?.collaborator_document_id || '').trim().toLowerCase();
                if (orderIds.has(String(ord.id)) || logId === c.id || (docLower.length >= 4 && logDoc === docLower)) {
                    deliveryFees += Math.max(0, Math.round(Number(ord.delivery_fee) || 0));
                }
            }

            const prev = existingMap.get(c.id);
            const salaryMonth = Number(c.base_salary) || Number(prev?.salary_month) || 0;
            const daysWorked = prev ? Number(prev.days_worked) : 15;
            const incapacityAmount = prev ? Number(prev.incapacity_amount) : 0;
            const overtimeOrdinaryAmount = prev ? Number(prev.overtime_ordinary_amount) : 0;
            const salaryBonusesAmount = prev ? Number(prev.salary_bonuses_amount) : 0;
            const otherEarningsAmount = prev ? Number(prev.other_earnings_amount) : 0;
            const ordinaryDeductionsAmount = ordinaryMovs + deliveryFees;
            const cratesDeductionAmount = prev ? Number(prev.crates_deduction_amount) : 0;
            const payrollAdvancesAmount = prev ? Number(prev.payroll_advances_amount) : 0;
            const loanDeductionsAmount = prev ? Number(prev.loan_deductions_amount) : 0;

            const calc = calculatePayslipTotals({
                salaryMonth,
                daysWorked,
                hasTransportAllowance: c.has_transport_allowance !== false,
                incapacityAmount,
                overtimeOrdinaryAmount,
                salaryBonusesAmount,
                otherEarningsAmount,
                ordinaryDeductionsAmount,
                cratesDeductionAmount,
                payrollAdvancesAmount,
                loanDeductionsAmount,
                params: {
                    smlv: Number(periodRecord.smlv_snapshot),
                    transportAllowance: Number(periodRecord.transport_allowance_snapshot),
                    healthPct: Number(periodRecord.health_pct_snapshot),
                    pensionPct: Number(periodRecord.pension_pct_snapshot),
                },
            });

            return {
                period_id: periodRecord.id,
                collaborator_id: c.id,
                collaborator_name: cName,
                document_id: cDoc || null,
                salary_month: salaryMonth,
                days_worked: daysWorked,
                salary_period: calc.salaryPeriod,
                incapacity_amount: calc.incapacityAmount,
                overtime_ordinary_amount: calc.overtimeOrdinaryAmount,
                transport_allowance_amount: calc.transportAllowanceAmount,
                salary_bonuses_amount: calc.salaryBonusesAmount,
                other_earnings_amount: calc.otherEarningsAmount,
                total_earnings: calc.totalEarnings,
                ibc_base: calc.ibcBase,
                health_deduction: calc.healthDeduction,
                pension_deduction: calc.pensionDeduction,
                ordinary_deductions_amount: calc.ordinaryDeductionsAmount,
                crates_deduction_amount: calc.cratesDeductionAmount,
                payroll_advances_amount: calc.payrollAdvancesAmount,
                loan_deductions_amount: calc.loanDeductionsAmount,
                total_deductions: calc.totalDeductions,
                net_pay: calc.netPay,
                status: 'draft',
                updated_at: new Date().toISOString(),
            };
        });

        if (rowsToUpsert.length > 0) {
            const { error: upErr } = await supabaseAdmin
                .from('payroll_payslips')
                .upsert(rowsToUpsert, { onConflict: 'period_id,collaborator_id' });
            if (upErr) {
                return NextResponse.json({ success: false, error: upErr.message }, { status: 500 });
            }
        }

        const { data: finalSlips } = await supabaseAdmin
            .from('payroll_payslips')
            .select('*')
            .eq('period_id', periodRecord.id)
            .order('collaborator_name', { ascending: true });

        return NextResponse.json({ success: true, period: periodRecord, payslips: finalSlips || [] });
    } catch (err: any) {
        console.error('[POST /api/hr/payslips]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const body = await req.json();

        if (body?.action === 'close_period' && body?.periodId) {
            const periodId = String(body.periodId);
            const nowIso = new Date().toISOString();
            const { error: cpErr } = await supabaseAdmin
                .from('payroll_periods')
                .update({ status: 'closed', closed_at: nowIso, closed_by: auth.userId })
                .eq('id', periodId)
                .eq('status', 'draft');
            if (cpErr) return NextResponse.json({ success: false, error: cpErr.message }, { status: 500 });

            await supabaseAdmin
                .from('payroll_payslips')
                .update({ status: 'closed', updated_at: nowIso })
                .eq('period_id', periodId);

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_PAYROLL_PERIOD_CLOSED',
                module: 'HR',
                collaboratorId: auth.userId,
                collaboratorName: auth.actorName,
                details: { period_id: periodId },
            });

            return NextResponse.json({ success: true, status: 'closed' });
        }

        const payslipId = String(body?.payslipId || '');
        if (!payslipId) {
            return NextResponse.json({ success: false, error: 'Falta payslipId.' }, { status: 400 });
        }

        const { data: slip } = await supabaseAdmin
            .from('payroll_payslips')
            .select('*, payroll_periods(*), collaborators(has_transport_allowance)')
            .eq('id', payslipId)
            .maybeSingle();

        if (!slip) {
            return NextResponse.json({ success: false, error: 'Desprendible no encontrado.' }, { status: 404 });
        }
        if (slip.status === 'closed' || slip.payroll_periods?.status === 'closed') {
            return NextResponse.json({ success: false, error: 'Periodo cerrado; no admite cambios.' }, { status: 409 });
        }

        const period = slip.payroll_periods;
        const hasTransp = slip.collaborators?.has_transport_allowance !== false;
        const nextValues = {
            salaryMonth: body.salary_month !== undefined ? Number(body.salary_month) : Number(slip.salary_month),
            daysWorked: body.days_worked !== undefined ? Number(body.days_worked) : Number(slip.days_worked),
            incapacityAmount: body.incapacity_amount !== undefined ? Number(body.incapacity_amount) : Number(slip.incapacity_amount),
            overtimeOrdinaryAmount: body.overtime_ordinary_amount !== undefined ? Number(body.overtime_ordinary_amount) : Number(slip.overtime_ordinary_amount),
            salaryBonusesAmount: body.salary_bonuses_amount !== undefined ? Number(body.salary_bonuses_amount) : Number(slip.salary_bonuses_amount),
            otherEarningsAmount: body.other_earnings_amount !== undefined ? Number(body.other_earnings_amount) : Number(slip.other_earnings_amount),
            ordinaryDeductionsAmount: body.ordinary_deductions_amount !== undefined ? Number(body.ordinary_deductions_amount) : Number(slip.ordinary_deductions_amount),
            cratesDeductionAmount: body.crates_deduction_amount !== undefined ? Number(body.crates_deduction_amount) : Number(slip.crates_deduction_amount),
            payrollAdvancesAmount: body.payroll_advances_amount !== undefined ? Number(body.payroll_advances_amount) : Number(slip.payroll_advances_amount),
            loanDeductionsAmount: body.loan_deductions_amount !== undefined ? Number(body.loan_deductions_amount) : Number(slip.loan_deductions_amount),
        };

        const calc = calculatePayslipTotals({
            ...nextValues,
            hasTransportAllowance: hasTransp,
            params: {
                smlv: Number(period.smlv_snapshot),
                transportAllowance: Number(period.transport_allowance_snapshot),
                healthPct: Number(period.health_pct_snapshot),
                pensionPct: Number(period.pension_pct_snapshot),
            },
        });

        const { data: updated, error: uErr } = await supabaseAdmin
            .from('payroll_payslips')
            .update({
                salary_month: nextValues.salaryMonth,
                days_worked: nextValues.daysWorked,
                salary_period: calc.salaryPeriod,
                incapacity_amount: calc.incapacityAmount,
                overtime_ordinary_amount: calc.overtimeOrdinaryAmount,
                transport_allowance_amount: calc.transportAllowanceAmount,
                salary_bonuses_amount: calc.salaryBonusesAmount,
                other_earnings_amount: calc.otherEarningsAmount,
                total_earnings: calc.totalEarnings,
                ibc_base: calc.ibcBase,
                health_deduction: calc.healthDeduction,
                pension_deduction: calc.pensionDeduction,
                ordinary_deductions_amount: calc.ordinaryDeductionsAmount,
                crates_deduction_amount: calc.cratesDeductionAmount,
                payroll_advances_amount: calc.payrollAdvancesAmount,
                loan_deductions_amount: calc.loanDeductionsAmount,
                total_deductions: calc.totalDeductions,
                net_pay: calc.netPay,
                updated_at: new Date().toISOString(),
            })
            .eq('id', payslipId)
            .select()
            .single();

        if (uErr) return NextResponse.json({ success: false, error: uErr.message }, { status: 500 });

        return NextResponse.json({ success: true, payslip: updated });
    } catch (err: any) {
        console.error('[PATCH /api/hr/payslips]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}
