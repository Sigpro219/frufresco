import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    calculatePayslipTotals,
    DEFAULT_PAYROLL_PARAMS,
    parsePayrollMovementAmountCop,
    type PayrollParamsSnapshot,
} from '@/lib/hr/payrollEngine';
import {
    buildWorldOfficePayrollEntries,
    WorldOfficeMissingAccountMapError,
    WorldOfficeMissingNitError,
} from '@/lib/hr/worldOfficePayrollExport';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

async function loadFullPayrollSettings(supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const { data } = await supabaseAdmin
        .from('app_settings')
        .select('key, value')
        .like('key', 'hr_payroll_%');
    const m = new Map<string, string>();
    (data || []).forEach((r: any) => m.set(r.key, String(r.value || '')));

    let arlRates = DEFAULT_PAYROLL_PARAMS.arlRates;
    try {
        const parsed = JSON.parse(m.get('hr_payroll_arl_rates_json') || '');
        if (parsed && typeof parsed === 'object') arlRates = parsed;
    } catch {
        // default
    }

    const num = (k: string, def: number) => {
        if (!m.has(k)) return def;
        const parsed = Number(m.get(k));
        return Number.isFinite(parsed) ? parsed : def;
    };

    const params: PayrollParamsSnapshot = {
        smlv: num('hr_payroll_smlv', DEFAULT_PAYROLL_PARAMS.smlv),
        transportAllowance: num('hr_payroll_transport_allowance', DEFAULT_PAYROLL_PARAMS.transportAllowance),
        healthPct: num('hr_payroll_health_employee_pct', DEFAULT_PAYROLL_PARAMS.healthPct),
        pensionPct: num('hr_payroll_pension_employee_pct', DEFAULT_PAYROLL_PARAMS.pensionPct),
        purchaseCapPct: num('hr_payroll_purchase_cap_pct', DEFAULT_PAYROLL_PARAMS.purchaseCapPct),
        senaLectivaPct: num('hr_payroll_sena_lectiva_pct', DEFAULT_PAYROLL_PARAMS.senaLectivaPct),
        senaPracticaPct: num('hr_payroll_sena_practica_pct', DEFAULT_PAYROLL_PARAMS.senaPracticaPct),
        senaEmployerHealthPct: num('hr_payroll_sena_employer_health_pct', DEFAULT_PAYROLL_PARAMS.senaEmployerHealthPct),
        ley1607Exonerated: m.get('hr_payroll_ley1607_exonerated') !== 'false',
        epsDays1_2Pct: num('hr_payroll_eps_days1_2_pct', DEFAULT_PAYROLL_PARAMS.epsDays1_2Pct),
        employerHealthPct: num('hr_payroll_employer_health_pct', DEFAULT_PAYROLL_PARAMS.employerHealthPct),
        employerPensionPct: num('hr_payroll_employer_pension_pct', DEFAULT_PAYROLL_PARAMS.employerPensionPct),
        ccfPct: num('hr_payroll_ccf_pct', DEFAULT_PAYROLL_PARAMS.ccfPct),
        senaParafiscalPct: num('hr_payroll_sena_parafiscal_pct', DEFAULT_PAYROLL_PARAMS.senaParafiscalPct),
        icbfParafiscalPct: num('hr_payroll_icbf_parafiscal_pct', DEFAULT_PAYROLL_PARAMS.icbfParafiscalPct),
        arlRates,
        primaPct: num('hr_payroll_prima_pct', DEFAULT_PAYROLL_PARAMS.primaPct),
        cesantiasPct: num('hr_payroll_cesantias_pct', DEFAULT_PAYROLL_PARAMS.cesantiasPct),
        intCesantiasPct: num('hr_payroll_int_cesantias_pct', DEFAULT_PAYROLL_PARAMS.intCesantiasPct),
        vacationsPct: num('hr_payroll_vacations_pct', DEFAULT_PAYROLL_PARAMS.vacationsPct),
        monthlyHoursDivisor: num('hr_payroll_monthly_hours_divisor', DEFAULT_PAYROLL_PARAMS.monthlyHoursDivisor),
        sundaySurchargePct: num('hr_payroll_sunday_surcharge_pct', DEFAULT_PAYROLL_PARAMS.sundaySurchargePct),
        multHed: num('hr_payroll_mult_hed', DEFAULT_PAYROLL_PARAMS.multHed),
        multHen: num('hr_payroll_mult_hen', DEFAULT_PAYROLL_PARAMS.multHen),
        multRn: num('hr_payroll_mult_rn', DEFAULT_PAYROLL_PARAMS.multRn),
        overtimeCapFortnight: num('hr_payroll_overtime_cap_fortnight', DEFAULT_PAYROLL_PARAMS.overtimeCapFortnight),
        overtimeExcessRateMode: m.get('hr_payroll_overtime_excess_rate_mode') === 'fixed_rate' ? 'fixed_rate' : 'same_overtime_rate',
        overtimeExcessFixedCop: num('hr_payroll_overtime_excess_fixed_cop', 0),
        minNetPayMode: m.get('hr_payroll_min_net_pay_mode') === 'cop' ? 'cop' : 'pct',
        minNetPayValue: num('hr_payroll_min_net_pay_value', DEFAULT_PAYROLL_PARAMS.minNetPayValue),
    };

    return {
        params,
        cutoverDate: m.get('hr_payroll_cutover_date') || null,
        company: {
            name: m.get('hr_payroll_company_name') || 'INVESTMENTS CORTES SAS',
            nit: m.get('hr_payroll_company_nit') || '901393217-5',
            phone: m.get('hr_payroll_company_phone') || '313 398 9069',
            address: m.get('hr_payroll_company_address') || '',
            logoUrl: m.get('hr_payroll_company_logo_url') || '',
        },
        wo: {
            docType: m.get('hr_payroll_wo_doc_type') || 'CC',
            prefix: m.get('hr_payroll_wo_prefix') || 'NOM',
            nextConsecutive: Math.max(1, Number(m.get('hr_payroll_wo_next_consecutive')) || 1),
        },
    };
}

const PostPayslipsSchema = z.object({
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de inicio inválida.'),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de fin inválida.'),
    halfLabel: z.enum(['1Q', '2Q']).optional().default('1Q'),
});

const PatchPayslipSlipSchema = z.object({
    payslipId: z.string().uuid('payslipId inválido.'),
    days_worked: z.number().finite().min(0).max(15).optional(),
    ugpp_include_excess_in_ibc: z.boolean().optional(),
    salary_month: z.number().finite().nonnegative().optional(),
    incapacity_amount: z.number().finite().nonnegative().optional(),
    overtime_ordinary_amount: z.number().finite().nonnegative().optional(),
    salary_bonuses_amount: z.number().finite().nonnegative().optional(),
    other_earnings_amount: z.number().finite().nonnegative().optional(),
    ordinary_deductions_amount: z.number().finite().nonnegative().optional(),
    crates_deduction_amount: z.number().finite().nonnegative().optional(),
    payroll_advances_amount: z.number().finite().nonnegative().optional(),
    loan_deductions_amount: z.number().finite().nonnegative().optional(),
    inventory_shortage_deduction_amount: z.number().finite().nonnegative().optional(),
    route_shortage_deduction_amount: z.number().finite().nonnegative().optional(),
});

async function runInChunks<T>(items: T[], chunkSize: number, fn: (item: T) => Promise<unknown>) {
    for (let i = 0; i < items.length; i += chunkSize) {
        await Promise.all(items.slice(i, i + chunkSize).map(fn));
    }
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'payroll_read_sensitive');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const periodId = searchParams.get('periodId');

        const periodsRes = await supabaseAdmin
            .from('payroll_periods')
            .select('*')
            .order('period_start', { ascending: false })
            .limit(24);

        if (periodsRes.error) {
            return NextResponse.json({ success: true, periods: [], payslips: [], migrationPending: true, error: periodsRes.error.message });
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
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payslips', { module: 'hr/payslips' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
        }

        const rawPost = await req.json().catch(() => null);
        const parsedPost = PostPayslipsSchema.safeParse(rawPost);
        if (!parsedPost.success) {
            return NextResponse.json(
                { success: false, error: parsedPost.error.issues[0]?.message || 'Fechas de quincena inválidas.' },
                { status: 400 }
            );
        }
        const { periodStart, periodEnd, halfLabel } = parsedPost.data;

        const { params, cutoverDate, company } = await loadFullPayrollSettings(supabaseAdmin);

        const { data: existingPeriod } = await supabaseAdmin
            .from('payroll_periods')
            .select('*')
            .eq('period_start', periodStart)
            .eq('period_end', periodEnd)
            .maybeSingle();

        if (existingPeriod?.status === 'closed' || existingPeriod?.status === 'voided') {
            return NextResponse.json({ success: false, error: 'Este periodo ya está cerrado o anulado.' }, { status: 409 });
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
                    params_snapshot: { params, company },
                })
                .select()
                .single();
            if (pErr) return NextResponse.json({ success: false, error: pErr.message }, { status: 500 });
            periodRecord = createdPeriod;
        }

        const { data: collabs } = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name, document_id, base_salary, has_transport_allowance, is_active, employment_status, contract_type, apprenticeship_stage, cost_center, salary_modality, mobility_allowance_monthly, arl_risk_class')
            .in('employment_status', ['active', 'incapacitated', 'vacation', 'retiro_en_proceso'])
            .order('contact_name', { ascending: true });

        const { startUtcIso } = getBogotaDayRangeUtcIso(periodStart);
        const { endUtcIso } = getBogotaDayRangeUtcIso(periodEnd);

        const [empMovRes, { data: empOrders }, { data: segundasRows }, { data: otRows }, { data: novRows }, { data: loanInstRows }, { data: rncRows }, { data: existingSlips }, vacCompRes] = await Promise.all([
            supabaseAdmin
                .from('inventory_movements')
                .select('id, notes, payroll_amount_cop, collaborator_id, reference_id, created_at, payroll_include_pre_cutover, applied_period_id, applied_settlement_id')
                .eq('reference_type', 'employee_sale')
                .not('collaborator_id', 'is', null)
                .is('applied_settlement_id', null)
                .or(`and(created_at.gte.${startUtcIso},created_at.lte.${endUtcIso}),payroll_include_pre_cutover.eq.true`),
            supabaseAdmin
                .from('orders')
                .select('id, delivery_fee, status, logistics_data')
                .eq('payment_method', 'payroll_deduction')
                .gte('delivery_date', periodStart)
                .lte('delivery_date', periodEnd)
                .not('status', 'in', '("cancelled","rejected")'),
            supabaseAdmin
                .from('hr_segundas_sales')
                .select('collaborator_id, total_cop, applied_period_id, applied_settlement_id')
                .gte('sale_date', periodStart)
                .lte('sale_date', periodEnd)
                .is('voided_at', null)
                .is('applied_settlement_id', null),
            supabaseAdmin
                .from('hr_overtime_records')
                .select('*')
                .eq('approval_status', 'approved')
                .gte('work_date', periodStart)
                .lte('work_date', periodEnd),
            supabaseAdmin
                .from('hr_novelties')
                .select('*')
                .eq('status', 'approved')
                .is('period_id', null)
                .is('applied_settlement_id', null)
                .lte('start_date', periodEnd)
                .gte('end_date', periodStart),
            supabaseAdmin
                .from('hr_loan_installments')
                .select('id, total_installment_cop, hr_loans!inner(collaborator_id, status)')
                .eq('scheduled_period_start', periodStart)
                .eq('status', 'pending')
                .eq('hr_loans.status', 'active'),
            supabaseAdmin
                .from('hr_rnc_deductions')
                .select('id, collaborator_id, approved_amount_cop, original_amount_cop')
                .eq('status', 'approved_for_payroll'),
            supabaseAdmin
                .from('payroll_payslips')
                .select('*')
                .eq('period_id', periodRecord.id),
            supabaseAdmin
                .from('hr_vacation_ledger')
                .select('id, collaborator_id, amount_cop, status, applied_period_id')
                .eq('entry_type', 'compensated')
                .in('status', ['approved', 'applied']),
        ]);

        const empMovs = empMovRes.data || [];
        const vacCompRows = (vacCompRes.error ? [] : (vacCompRes.data || [])).filter(
            (v: any) => v.status === 'approved' || v.applied_period_id === periodRecord.id
        );
        const cutoverUtcIso = cutoverDate && /^\d{4}-\d{2}-\d{2}$/.test(cutoverDate)
            ? getBogotaDayRangeUtcIso(cutoverDate).startUtcIso
            : null;
        const existingMap = new Map<string, any>();
        (existingSlips || []).forEach((s: any) => existingMap.set(s.collaborator_id, s));

        const rowsToUpsert = (collabs || []).map((c: any) => {
            const cName = String(c.contact_name || '').trim();
            const cDoc = String(c.document_id || '').trim();
            const prev = existingMap.get(c.id);
            const salaryMonth = Number(c.base_salary) || Number(prev?.salary_month) || 0;

            let webStoreMovs = 0;
            const orderIds = new Set<string>();
            for (const m of (empMovs || []) as any[]) {
                if (m.collaborator_id !== c.id) continue;
                if (String(m.notes || '').startsWith('[SIMULACIÓN]')) continue;
                if (m.applied_period_id && m.applied_period_id !== periodRecord.id) continue;
                if (cutoverUtcIso && String(m.created_at || '') < cutoverUtcIso && m.payroll_include_pre_cutover !== true) continue;
                webStoreMovs += parsePayrollMovementAmountCop(m);
                if (m.reference_id) orderIds.add(String(m.reference_id));
            }
            let cratesDepositTotal = 0;
            for (const ord of (empOrders || []) as any[]) {
                const logId = ord.logistics_data?.collaborator_id;
                if (orderIds.has(String(ord.id)) || logId === c.id) {
                    webStoreMovs += Math.max(0, Math.round(Number(ord.delivery_fee) || 0));
                    cratesDepositTotal += Math.max(0, Math.round(Number(ord.logistics_data?.crates_deposit_cop) || 0));
                }
            }

            const segundasTotal = (segundasRows || [])
                .filter((seg: any) => seg.collaborator_id === c.id && (!seg.applied_period_id || seg.applied_period_id === periodRecord.id))
                .reduce((acc: number, seg: any) => acc + Math.max(0, Math.round(Number(seg.total_cop) || 0)), 0);

            const rncTotal = (rncRows || [])
                .filter((r: any) => r.collaborator_id === c.id)
                .reduce((acc: number, r: any) => acc + Math.max(0, Math.round(Number(r.approved_amount_cop ?? r.original_amount_cop) || 0)), 0);

            const loanTotal = (loanInstRows || [])
                .filter((li: any) => {
                    const ln = Array.isArray(li.hr_loans) ? li.hr_loans[0] : li.hr_loans;
                    return ln?.collaborator_id === c.id;
                })
                .reduce((acc: number, li: any) => acc + Math.max(0, Math.round(Number(li.total_installment_cop) || 0)), 0);

            const cOts = (otRows || []).filter((o: any) => o.collaborator_id === c.id);
            const cNovs = (novRows || []).filter((n: any) => n.collaborator_id === c.id);

            let daysDeducted = 0;
            let paidNonPlantLeaveDays = 0;
            let incapacityAmount = 0;
            let salaryBonusesAmount = 0;
            let nonSalariedBonusesAmount = 0;
            let vacationEnjoyedAmount = 0;
            let otherEarningsAmount = 0;
            let ordinaryDeductionsAmount = 0;
            let payrollAdvancesAmount = 0;
            let inventoryShortageDeductionAmount = 0;
            let routeShortageDeductionAmount = 0;

            for (const n of cNovs) {
                const nDays = Number(n.days || 0);
                if (n.novelty_type === 'incapacity_eps') {
                    daysDeducted += nDays;
                    const daily = salaryMonth / 30;
                    const minDaily = params.smlv / 30;
                    if (n.continuous_prev_novelty_id) {
                        incapacityAmount += Math.round(Math.max(daily * 0.6667, minDaily) * nDays);
                    } else {
                        const d12 = Math.min(2, nDays);
                        const d3p = Math.max(0, nDays - 2);
                        incapacityAmount += Math.round(daily * (params.epsDays1_2Pct / 100) * d12 + Math.max(daily * 0.6667, minDaily) * d3p);
                    }
                } else if (n.novelty_type === 'incapacity_arl') {
                    daysDeducted += nDays;
                    incapacityAmount += Math.round((salaryMonth / 30) * nDays);
                } else if (n.novelty_type === 'maternity_paternity_leave') {
                    daysDeducted += nDays;
                    incapacityAmount += Math.round((salaryMonth / 30) * nDays);
                } else if (n.novelty_type === 'vacation') {
                    daysDeducted += nDays;
                    vacationEnjoyedAmount += Math.round((salaryMonth / 30) * nDays);
                } else if (n.novelty_type === 'unpaid_leave' || n.novelty_type === 'unjustified_absence') {
                    daysDeducted += nDays;
                } else if (n.novelty_type === 'paid_leave' || n.novelty_type === 'bereavement_leave') {
                    paidNonPlantLeaveDays += nDays;
                } else if (n.novelty_type === 'salaried_bonus') {
                    salaryBonusesAmount += Math.round(Number(n.amount_cop) || 0);
                } else if (n.novelty_type === 'non_salaried_bonus') {
                    nonSalariedBonusesAmount += Math.round(Number(n.amount_cop) || 0);
                } else if (n.novelty_type === 'other_deduction') {
                    ordinaryDeductionsAmount += Math.round(Number(n.amount_cop) || 0);
                } else if (n.novelty_type === 'payroll_advance') {
                    payrollAdvancesAmount += Math.round(Number(n.amount_cop) || 0);
                } else if (n.novelty_type === 'inventory_shortage_deduction') {
                    inventoryShortageDeductionAmount += Math.round(Number(n.amount_cop) || 0);
                } else if (n.novelty_type === 'route_shortage_deduction') {
                    routeShortageDeductionAmount += Math.round(Number(n.amount_cop) || 0);
                }
            }

            const vacationCompensatedFromLedger = vacCompRows
                .filter((v: any) => v.collaborator_id === c.id)
                .reduce((acc: number, v: any) => acc + Math.max(0, Math.round(Number(v.amount_cop) || 0)), 0);

            const baseDays = Math.max(0, Math.min(15, 15 - daysDeducted));
            const calc = calculatePayslipTotals({
                salaryMonth,
                daysWorked: baseDays,
                hasTransportAllowance: c.has_transport_allowance !== false,
                contractType: c.contract_type || 'termino_indefinido',
                apprenticeshipStage: c.apprenticeship_stage || null,
                salaryModality: c.salary_modality || 'ordinario',
                arlRiskClass: c.arl_risk_class || 1,
                mobilityAllowanceMonthly: Number(c.mobility_allowance_monthly) || 0,
                paidNonPlantLeaveDays,
                incapacityAmount,
                overtimeRecords: cOts,
                salaryBonusesAmount,
                nonSalariedBonusesAmount,
                otherEarningsAmount,
                vacationEnjoyedAmount,
                vacationCompensatedAmount: vacationCompensatedFromLedger,
                ugppIncludeExcessInIbc: Boolean(prev?.ugpp_include_excess_in_ibc),
                ordinaryDeductionsAmount,
                webStoreDeductionAmount: webStoreMovs,
                segundasDeductionAmount: segundasTotal,
                rncDeductionAmount: rncTotal,
                cratesDeductionAmount: cratesDepositTotal,
                payrollAdvancesAmount,
                loanDeductionsAmount: loanTotal,
                inventoryShortageDeductionAmount,
                routeShortageDeductionAmount,
                params,
            });

            return {
                period_id: periodRecord.id,
                collaborator_id: c.id,
                collaborator_name: cName,
                document_id: cDoc || null,
                contract_type: c.contract_type || 'termino_indefinido',
                apprenticeship_stage: c.apprenticeship_stage || null,
                cost_center: c.cost_center || 'OPERACIONES',
                salary_month: salaryMonth,
                days_worked: baseDays,
                salary_period: calc.salaryPeriod,
                incapacity_amount: calc.incapacityAmount,
                overtime_ordinary_amount: calc.overtimeOrdinaryAmount,
                surcharges_amount: calc.surchargesAmount,
                overtime_excess_bonus_amount: calc.overtimeExcessBonusAmount,
                transport_allowance_amount: calc.transportAllowanceAmount,
                mobility_allowance_amount: calc.mobilityAllowanceAmount,
                salary_bonuses_amount: calc.salaryBonusesAmount,
                non_salaried_bonuses_amount: calc.nonSalariedBonusesAmount,
                vacation_enjoyed_amount: calc.vacationEnjoyedAmount,
                vacation_compensated_amount: calc.vacationCompensatedAmount,
                other_earnings_amount: calc.otherEarningsAmount,
                total_earnings: calc.totalEarnings,
                ibc_base: calc.ibcBase,
                ugpp_non_salaried_pct: calc.ugppNonSalariedPct,
                ugpp_excess_40_cop: calc.ugppExcess40Cop,
                ugpp_include_excess_in_ibc: Boolean(prev?.ugpp_include_excess_in_ibc),
                health_deduction: calc.healthDeduction,
                pension_deduction: calc.pensionDeduction,
                fsp_deduction: calc.fspDeduction,
                web_store_deduction_amount: calc.webStoreDeductionAmount,
                segundas_deduction_amount: calc.segundasDeductionAmount,
                rnc_deduction_amount: calc.rncDeductionAmount,
                ordinary_deductions_amount: calc.ordinaryDeductionsAmount,
                crates_deduction_amount: calc.cratesDeductionAmount,
                payroll_advances_amount: calc.payrollAdvancesAmount,
                loan_deductions_amount: calc.loanDeductionsAmount,
                inventory_shortage_deduction_amount: calc.inventoryShortageDeductionAmount,
                route_shortage_deduction_amount: calc.routeShortageDeductionAmount,
                total_deductions: calc.totalDeductions,
                net_pay: calc.netPay,
                min_net_pay_protected_cop: calc.minNetPayProtectedCop,
                net_pay_violation: calc.netPayViolation,
                employer_health_cop: calc.employerHealthCop,
                employer_pension_cop: calc.employerPensionCop,
                employer_arl_cop: calc.employerArlCop,
                employer_ccf_cop: calc.employerCcfCop,
                employer_sena_cop: calc.employerSenaCop,
                employer_icbf_cop: calc.employerIcbfCop,
                provision_prima_cop: calc.provisionPrimaCop,
                provision_cesantias_cop: calc.provisionCesantiasCop,
                provision_int_cesantias_cop: calc.provisionIntCesantiasCop,
                provision_vacations_cop: calc.provisionVacationsCop,
                status: 'draft',
                updated_at: new Date().toISOString(),
            };
        });

        if (rowsToUpsert.length > 0) {
            const { error: upErr } = await supabaseAdmin
                .from('payroll_payslips')
                .upsert(rowsToUpsert, { onConflict: 'period_id,collaborator_id' });
            if (upErr) return NextResponse.json({ success: false, error: upErr.message }, { status: 500 });
        }

        const { data: finalSlips } = await supabaseAdmin
            .from('payroll_payslips')
            .select('*')
            .eq('period_id', periodRecord.id)
            .order('collaborator_name', { ascending: true });

        return NextResponse.json({ success: true, period: periodRecord, payslips: finalSlips || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payslips', { module: 'hr/payslips' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error || 'No autorizado' }, { status: auth.status || 403 });
        }

        const body = await req.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return NextResponse.json({ success: false, error: 'JSON inválido.' }, { status: 400 });
        }
        const action = (body as Record<string, any>).action;

        if (action === 'close_period' || action === 'reopen_period' || action === 'void_period') {

            const periodId = String(body?.periodId || '');
            if (!periodId) return NextResponse.json({ success: false, error: 'Falta periodId.' }, { status: 400 });
            const nowIso = new Date().toISOString();

            const { data: period } = await supabaseAdmin.from('payroll_periods').select('*').eq('id', periodId).maybeSingle();
            if (!period) return NextResponse.json({ success: false, error: 'Periodo no encontrado.' }, { status: 404 });

            if (action === 'void_period') {
                if (period.status === 'closed') {
                    return NextResponse.json({ success: false, error: 'No se puede anular un periodo cerrado; reabre primero.' }, { status: 409 });
                }
                const voidReason = String(body?.voidReason || body?.reason || '').trim();
                if (voidReason.length < 3) return NextResponse.json({ success: false, error: 'Indique voidReason.' }, { status: 400 });
                await supabaseAdmin.from('payroll_periods').update({ status: 'voided', voided_at: nowIso, voided_by: auth.userId, void_reason: voidReason }).eq('id', periodId).neq('status', 'closed');
                await supabaseAdmin.from('payroll_payslips').update({ status: 'voided', updated_at: nowIso }).eq('period_id', periodId);
                await insertAuditLogSafe(supabaseAdmin, { action: 'HR_PAYROLL_PERIOD_VOIDED', module: 'PAYROLL', collaboratorId: auth.actorCollaboratorId || null, collaboratorName: auth.actorName || 'RH', details: { period_id: periodId, void_reason: voidReason } });
                return NextResponse.json({ success: true, status: 'voided' });
            }

            if (action === 'reopen_period') {
                if (period.status !== 'closed') return NextResponse.json({ success: false, error: 'Solo se puede reabrir un periodo cerrado.' }, { status: 409 });
                const reopenReason = String(body?.reopenReason || body?.reason || '').trim();
                if (reopenReason.length < 3) return NextResponse.json({ success: false, error: 'Indique reopenReason.' }, { status: 400 });

                // Lock optimista primero para evitar doble reversión concurrente
                const { data: reopenedRow, error: reopenLockErr } = await supabaseAdmin
                    .from('payroll_periods')
                    .update({
                        status: 'reopened',
                        reopened_at: nowIso,
                        reopened_by: auth.userId,
                        reopen_reason: reopenReason,
                        revision_number: Number(period.revision_number || 1) + 1,
                    })
                    .eq('id', periodId)
                    .eq('status', 'closed')
                    .select('id')
                    .maybeSingle();
                if (reopenLockErr) return NextResponse.json({ success: false, error: reopenLockErr.message }, { status: 500 });
                if (!reopenedRow) return NextResponse.json({ success: false, error: 'El periodo ya fue reabierto concurrentemente.' }, { status: 409 });

                // Reversión atómica de 5 pasos (SPEC.md §6)
                const { data: paidInsts } = await supabaseAdmin
                    .from('hr_loan_installments')
                    .select('id, loan_id, paid_amount_cop')
                    .eq('applied_period_id', periodId)
                    .eq('status', 'paid');

                const deltaByLoan = new Map<string, number>();
                for (const inst of paidInsts || []) {
                    deltaByLoan.set(inst.loan_id, (deltaByLoan.get(inst.loan_id) || 0) + Number(inst.paid_amount_cop || 0));
                }
                if ((paidInsts || []).length > 0) {
                    await supabaseAdmin
                        .from('hr_loan_installments')
                        .update({ status: 'pending', paid_amount_cop: 0, applied_period_id: null, applied_payslip_id: null, paid_at: null, payment_channel: null })
                        .eq('applied_period_id', periodId)
                        .eq('status', 'paid');
                }
                await runInChunks(Array.from(deltaByLoan.entries()), 8, async ([loanId, restoreAmt]) => {
                    const { data: ln } = await supabaseAdmin.from('hr_loans').select('remaining_balance_cop, status').eq('id', loanId).single();
                    if (ln) {
                        await supabaseAdmin
                            .from('hr_loans')
                            .update({
                                remaining_balance_cop: Math.round(Number(ln.remaining_balance_cop || 0) + restoreAmt),
                                status: ln.status === 'paid' ? 'active' : ln.status,
                            })
                            .eq('id', loanId);
                    }
                });

                await supabaseAdmin.from('hr_rnc_deductions').update({ status: 'approved_for_payroll', applied_period_id: null, applied_payslip_id: null }).eq('applied_period_id', periodId).eq('status', 'applied');
                await supabaseAdmin.from('hr_payroll_wo_batches').update({ status: 'superseded' }).eq('period_id', periodId).neq('status', 'superseded');
                await supabaseAdmin.from('hr_novelties').update({ status: 'approved', period_id: null }).eq('period_id', periodId).eq('status', 'applied');
                await supabaseAdmin.from('hr_overtime_records').update({ period_id: null }).eq('period_id', periodId);
                await supabaseAdmin.from('inventory_movements').update({ applied_period_id: null }).eq('applied_period_id', periodId);
                await supabaseAdmin.from('hr_segundas_sales').update({ applied_period_id: null }).eq('applied_period_id', periodId);
                await supabaseAdmin
                    .from('hr_vacation_ledger')
                    .update({ status: 'approved', applied_period_id: null })
                    .eq('applied_period_id', periodId)
                    .in('entry_type', ['compensated', 'taken'])
                    .eq('status', 'applied');

                await supabaseAdmin.from('payroll_payslips').update({ status: 'reopened', updated_at: nowIso }).eq('period_id', periodId);

                await insertAuditLogSafe(supabaseAdmin, { action: 'HR_PAYROLL_PERIOD_REOPENED', module: 'PAYROLL', collaboratorId: auth.actorCollaboratorId || null, collaboratorName: auth.actorName || 'RH', details: { period_id: periodId, reopen_reason: reopenReason } });
                return NextResponse.json({ success: true, status: 'reopened' });
            }

            // close_period con compuertas duras 422
            if (!['draft', 'reopened'].includes(period.status)) {
                return NextResponse.json({ success: false, error: 'El periodo debe estar en draft o reopened para cerrar.' }, { status: 409 });
            }
            const { data: slips } = await supabaseAdmin.from('payroll_payslips').select('*').eq('period_id', periodId);
            if (!slips || slips.length === 0) {
                return NextResponse.json({ success: false, error: 'No hay desprendibles calculados en este periodo.' }, { status: 422 });
            }
            const { data: oddPunches } = await supabaseAdmin
                .from('hr_attendance_punches')
                .select('id, collaborator_id')
                .eq('is_odd_unresolved', true)
                .gte('work_date', period.period_start)
                .lte('work_date', period.period_end);

            const blockers: Array<{ collaborator: string; reason: string }> = [];
            for (const s of slips || []) {
                if ((s.contract_type || 'termino_indefinido') === 'termino_indefinido' && Number(s.salary_month) <= 0) {
                    blockers.push({ collaborator: s.collaborator_name, reason: 'Salario mensual <= $0' });
                }
                if (Number(s.net_pay) < 0) {
                    blockers.push({ collaborator: s.collaborator_name, reason: `Neto negativo ($${s.net_pay})` });
                } else if (s.net_pay_violation) {
                    blockers.push({ collaborator: s.collaborator_name, reason: `Neto ($${s.net_pay}) debajo del mínimo protegido ($${s.min_net_pay_protected_cop})` });
                }
            }
            if ((oddPunches || []).length > 0 && !body?.confirmOddOnlyOrdinary) {
                blockers.push({ collaborator: 'Asistencia', reason: `${oddPunches!.length} marcación(es) impares sin salida (confirma cierre solo-ordinario o regulariza)` });
            }
            if (blockers.length > 0) {
                return NextResponse.json({ success: false, error: 'Bloqueo de cierre (422): revisa los casos reportados.', blockers }, { status: 422 });
            }

            // Pre-flight contable World Office (422 antes de mutar préstamos, RNC o periodo)
            const { params: closeParams, cutoverDate: closeCutover, company, wo } = await loadFullPayrollSettings(supabaseAdmin);
            const [{ data: collabsAll }, { data: accountMap }, { data: ssEntities }] = await Promise.all([
                supabaseAdmin.from('collaborators').select('id, contact_name, document_id, cost_center, eps_name, afp_name, arl_name, ccf_name, cesantias_fund'),
                supabaseAdmin.from('hr_wo_account_map').select('*').eq('is_active', true),
                supabaseAdmin.from('hr_social_security_entities').select('entity_type, name, nit').eq('is_active', true),
            ]);
            const cMap = new Map<string, any>();
            (collabsAll || []).forEach((c: any) => cMap.set(c.id, c));

            let woResult;
            try {
                woResult = buildWorldOfficePayrollEntries({
                    slips: slips || [],
                    collaboratorsById: cMap,
                    accountMap: (accountMap || []) as any[],
                    ssEntities: (ssEntities || []) as any[],
                    company,
                    periodLabel: `${period.period_start} a ${period.period_end}`,
                });
            } catch (err) {
                if (err instanceof WorldOfficeMissingAccountMapError) {
                    return NextResponse.json(
                        {
                            success: false,
                            error: err.message,
                            details: err.missingConcepts,
                            blockers: err.missingConcepts.map((c) => ({ collaborator: 'Contabilidad WO', reason: `Falta cuenta PUC para ${c}` })),
                        },
                        { status: 422 }
                    );
                }
                if (err instanceof WorldOfficeMissingNitError) {
                    return NextResponse.json(
                        {
                            success: false,
                            error: err.message,
                            details: err.missingEntities,
                            blockers: err.missingEntities.map((m) => ({ collaborator: 'Seguridad Social', reason: m })),
                        },
                        { status: 422 }
                    );
                }
                throw err;
            }

            // Releer consecutivo fresco, crear lote WO y reclamar periodo atómicamente ANTES de mutar tablas hijas
            const { data: seqRow } = await supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'hr_payroll_wo_next_consecutive')
                .maybeSingle();
            const currentConsecutive = Math.max(1, Number(seqRow?.value) || wo.nextConsecutive);

            const { data: woBatch, error: wbErr } = await supabaseAdmin
                .from('hr_payroll_wo_batches')
                .insert({
                    source_type: 'payroll_period',
                    period_id: periodId,
                    doc_type: wo.docType,
                    prefix: wo.prefix,
                    consecutive: currentConsecutive,
                    batch_date: getBogotaDateString(),
                    total_debit: woResult.totalDebit,
                    total_credit: woResult.totalCredit,
                    status: 'generated',
                    created_by: auth.userId!,
                })
                .select()
                .single();
            if (wbErr || !woBatch) {
                return NextResponse.json({ success: false, error: wbErr?.message || 'Error creando lote World Office.' }, { status: 500 });
            }

            if (woResult.entries.length > 0) {
                const { error: weErr } = await supabaseAdmin.from('hr_payroll_wo_entries').insert(woResult.entries.map((e) => ({ ...e, batch_id: woBatch.id })));
                if (weErr) {
                    await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                    return NextResponse.json({ success: false, error: weErr.message }, { status: 500 });
                }
            }

            const { data: claimedPeriod, error: pCloseErr } = await supabaseAdmin
                .from('payroll_periods')
                .update({ status: 'closed', closed_at: nowIso, closed_by: auth.userId, params_snapshot: { params: closeParams, company } })
                .eq('id', periodId)
                .in('status', ['draft', 'reopened'])
                .select('id')
                .maybeSingle();
            if (pCloseErr || !claimedPeriod) {
                await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                return NextResponse.json(
                    { success: false, error: pCloseErr?.message || 'El periodo ya fue cerrado concurrentemente.' },
                    { status: pCloseErr ? 500 : 409 }
                );
            }

            const { error: seqErr } = await supabaseAdmin
                .from('app_settings')
                .upsert({ key: 'hr_payroll_wo_next_consecutive', value: String(currentConsecutive + 1) }, { onConflict: 'key' });
            if (seqErr) {
                await supabaseAdmin.from('payroll_periods').update({ status: period.status, closed_at: null, closed_by: null }).eq('id', periodId).eq('status', 'closed');
                await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                return NextResponse.json({ success: false, error: seqErr.message }, { status: 500 });
            }

            const { error: slipsCloseErr } = await supabaseAdmin
                .from('payroll_payslips')
                .update({ status: 'closed', updated_at: nowIso })
                .eq('period_id', periodId);
            if (slipsCloseErr) {
                return NextResponse.json({ success: false, error: slipsCloseErr.message }, { status: 500 });
            }

            // Aplicar cuotas de préstamos, RNC, novedades, extras, movimientos Col. N, Segundas y vacaciones (taken + compensated)
            const slipByCollab = new Map<string, any>();
            (slips || []).forEach((s: any) => slipByCollab.set(s.collaborator_id, s));
            const collabIdsInPeriod = Array.from(slipByCollab.keys());

            const { data: dueInsts } = await supabaseAdmin
                .from('hr_loan_installments')
                .select('id, loan_id, total_installment_cop, hr_loans!inner(collaborator_id, status)')
                .eq('scheduled_period_start', period.period_start)
                .eq('status', 'pending')
                .eq('hr_loans.status', 'active');

            const paidByLoan = new Map<string, number>();
            const instUpdates: Array<{ id: string; amt: number; slipId: string }> = [];
            for (const inst of (dueInsts || []) as any[]) {
                const ln = Array.isArray(inst.hr_loans) ? inst.hr_loans[0] : inst.hr_loans;
                const slip = slipByCollab.get(ln?.collaborator_id);
                if (!slip || Number(slip.loan_deductions_amount || 0) <= 0) continue;
                const amt = Math.round(Number(inst.total_installment_cop) || 0);
                instUpdates.push({ id: inst.id, amt, slipId: slip.id });
                paidByLoan.set(inst.loan_id, (paidByLoan.get(inst.loan_id) || 0) + amt);
            }
            await runInChunks(instUpdates, 6, async (u) => {
                await supabaseAdmin.from('hr_loan_installments').update({
                    status: 'paid',
                    paid_amount_cop: u.amt,
                    applied_period_id: periodId,
                    applied_payslip_id: u.slipId,
                    paid_at: nowIso,
                    payment_channel: 'payroll',
                }).eq('id', u.id);
            });
            await runInChunks(Array.from(paidByLoan.entries()), 6, async ([loanId, paidAmt]) => {
                const { data: ln } = await supabaseAdmin.from('hr_loans').select('remaining_balance_cop').eq('id', loanId).single();
                if (ln) {
                    const nextBal = Math.max(0, Math.round(Number(ln.remaining_balance_cop || 0) - paidAmt));
                    await supabaseAdmin.from('hr_loans').update({ remaining_balance_cop: nextBal, status: nextBal === 0 ? 'paid' : 'active' }).eq('id', loanId);
                }
            });

            const { data: approvedRncs } = await supabaseAdmin.from('hr_rnc_deductions').select('id, collaborator_id').eq('status', 'approved_for_payroll');
            const rncUpdates = (approvedRncs || [])
                .map((rnc: any) => {
                    const slip = rnc.collaborator_id ? slipByCollab.get(rnc.collaborator_id) : null;
                    return slip && Number(slip.rnc_deduction_amount || 0) > 0 ? { id: rnc.id, slipId: slip.id } : null;
                })
                .filter(Boolean) as Array<{ id: string; slipId: string }>;
            await runInChunks(rncUpdates, 6, async (u) => {
                await supabaseAdmin.from('hr_rnc_deductions').update({ status: 'applied', applied_period_id: periodId, applied_payslip_id: u.slipId }).eq('id', u.id);
            });

            const { data: appliedNovs } = await supabaseAdmin
                .from('hr_novelties')
                .update({ status: 'applied', period_id: periodId })
                .eq('status', 'approved')
                .is('period_id', null)
                .is('applied_settlement_id', null)
                .not('novelty_type', 'in', '("other_deduction","payroll_advance","inventory_shortage_deduction","route_shortage_deduction")')
                .in('collaborator_id', collabIdsInPeriod)
                .lte('start_date', period.period_end)
                .gte('end_date', period.period_start)
                .select('id, collaborator_id, novelty_type, notes');

            const deductionNoveltyFieldMap: Array<{ noveltyType: string; slipField: string }> = [
                { noveltyType: 'other_deduction', slipField: 'ordinary_deductions_amount' },
                { noveltyType: 'payroll_advance', slipField: 'payroll_advances_amount' },
                { noveltyType: 'inventory_shortage_deduction', slipField: 'inventory_shortage_deduction_amount' },
                { noveltyType: 'route_shortage_deduction', slipField: 'route_shortage_deduction_amount' },
            ];
            for (const { noveltyType, slipField } of deductionNoveltyFieldMap) {
                const cIds = (slips || [])
                    .filter((s: any) => Number(s[slipField] || 0) > 0)
                    .map((s: any) => s.collaborator_id);
                if (cIds.length > 0) {
                    await supabaseAdmin
                        .from('hr_novelties')
                        .update({ status: 'applied', period_id: periodId })
                        .eq('status', 'approved')
                        .eq('novelty_type', noveltyType)
                        .is('period_id', null)
                        .is('applied_settlement_id', null)
                        .in('collaborator_id', cIds)
                        .lte('start_date', period.period_end)
                        .gte('end_date', period.period_start);
                }
            }

            // P0 Guard: marcar hr_vacation_ledger (taken) como 'applied' para que no pueda anularse tras cierre
            const appliedVacLedgerIds = new Set<string>();
            const appliedVacNovIds: string[] = [];
            for (const nov of appliedNovs || []) {
                if (nov.novelty_type === 'vacation') {
                    appliedVacNovIds.push(nov.id);
                    const m = String(nov.notes || '').match(/\[vac_ledger:([0-9a-f-]{36})\]/i);
                    if (m?.[1]) appliedVacLedgerIds.add(m[1]);
                }
            }
            if (appliedVacLedgerIds.size > 0) {
                await supabaseAdmin
                    .from('hr_vacation_ledger')
                    .update({ status: 'applied', applied_period_id: periodId })
                    .in('id', Array.from(appliedVacLedgerIds))
                    .eq('status', 'approved');
            }
            if (appliedVacNovIds.length > 0) {
                await supabaseAdmin
                    .from('hr_vacation_ledger')
                    .update({ status: 'applied', applied_period_id: periodId })
                    .in('novelty_id', appliedVacNovIds)
                    .eq('status', 'approved');
            }

            const collabsWithOt = (slips || [])
                .filter((s: any) => Number(s.overtime_ordinary_amount || 0) + Number(s.surcharges_amount || 0) + Number(s.overtime_excess_bonus_amount || 0) > 0)
                .map((s: any) => s.collaborator_id);
            if (collabsWithOt.length > 0) {
                await supabaseAdmin
                    .from('hr_overtime_records')
                    .update({ period_id: periodId })
                    .eq('approval_status', 'approved')
                    .is('period_id', null)
                    .in('collaborator_id', collabsWithOt)
                    .gte('work_date', period.period_start)
                    .lte('work_date', period.period_end);
            }

            // Marcar movimientos Col. N / pre-cutover y Segundas estrictamente para colaboradores incluidos (excluye [SIMULACIÓN])
            const { startUtcIso: pStartUtc } = getBogotaDayRangeUtcIso(period.period_start);
            const { endUtcIso: pEndUtc } = getBogotaDayRangeUtcIso(period.period_end);
            const cutoverUtcIso = closeCutover && /^\d{4}-\d{2}-\d{2}$/.test(closeCutover)
                ? getBogotaDayRangeUtcIso(closeCutover).startUtcIso
                : null;
            const collabsWithWeb = (slips || [])
                .filter((s: any) => Number(s.web_store_deduction_amount || 0) > 0)
                .map((s: any) => s.collaborator_id);
            if (collabsWithWeb.length > 0) {
                const { data: candMovs } = await supabaseAdmin
                    .from('inventory_movements')
                    .select('id, notes, created_at, payroll_include_pre_cutover')
                    .eq('reference_type', 'employee_sale')
                    .in('collaborator_id', collabsWithWeb)
                    .is('applied_period_id', null)
                    .is('applied_settlement_id', null)
                    .or(`and(created_at.gte.${pStartUtc},created_at.lte.${pEndUtc}),payroll_include_pre_cutover.eq.true`);
                const movIdsToStamp = (candMovs || [])
                    .filter((m: any) => {
                        if (String(m.notes || '').startsWith('[SIMULACIÓN]')) return false;
                        if (cutoverUtcIso && String(m.created_at || '') < cutoverUtcIso && m.payroll_include_pre_cutover !== true) return false;
                        return true;
                    })
                    .map((m: any) => m.id);
                if (movIdsToStamp.length > 0) {
                    await supabaseAdmin
                        .from('inventory_movements')
                        .update({ applied_period_id: periodId })
                        .in('id', movIdsToStamp);
                }
            }

            const collabsWithSeg = (slips || [])
                .filter((s: any) => Number(s.segundas_deduction_amount || 0) > 0)
                .map((s: any) => s.collaborator_id);
            if (collabsWithSeg.length > 0) {
                await supabaseAdmin
                    .from('hr_segundas_sales')
                    .update({ applied_period_id: periodId })
                    .in('collaborator_id', collabsWithSeg)
                    .gte('sale_date', period.period_start)
                    .lte('sale_date', period.period_end)
                    .is('voided_at', null)
                    .is('applied_period_id', null)
                    .is('applied_settlement_id', null);
            }

            const collabsWithVacComp = (slips || [])
                .filter((s: any) => Number(s.vacation_compensated_amount || 0) > 0)
                .map((s: any) => s.collaborator_id);
            if (collabsWithVacComp.length > 0) {
                await supabaseAdmin
                    .from('hr_vacation_ledger')
                    .update({ status: 'applied', applied_period_id: periodId })
                    .eq('entry_type', 'compensated')
                    .eq('status', 'approved')
                    .in('collaborator_id', collabsWithVacComp);
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_PAYROLL_PERIOD_CLOSED',
                module: 'PAYROLL',
                collaboratorId: auth.actorCollaboratorId || null,
                collaboratorName: auth.actorName || 'RH',
                details: { period_id: periodId, wo_batch_id: woBatch.id, total_debit: woResult.totalDebit },
            });

            return NextResponse.json({ success: true, status: 'closed', woBatchId: woBatch.id });
        }

        // update_slip individual (auth ya validado al inicio de PATCH)
        const parsedSlip = PatchPayslipSlipSchema.safeParse(body);
        if (!parsedSlip.success) {
            return NextResponse.json(
                { success: false, error: parsedSlip.error.issues[0]?.message || 'Montos o campos de nómina inválidos.' },
                { status: 400 }
            );
        }
        const slipInput = parsedSlip.data;
        const payslipId = slipInput.payslipId;

        const { data: slip } = await supabaseAdmin
            .from('payroll_payslips')
            .select('*, payroll_periods(*), collaborators(has_transport_allowance, contract_type, apprenticeship_stage, salary_modality, mobility_allowance_monthly, arl_risk_class)')
            .eq('id', payslipId)
            .maybeSingle();

        if (!slip) return NextResponse.json({ success: false, error: 'Desprendible no encontrado.' }, { status: 404 });
        if (slip.status === 'closed' || slip.payroll_periods?.status === 'closed' || slip.payroll_periods?.status === 'voided') {
            return NextResponse.json({ success: false, error: 'Periodo cerrado o anulado; no admite cambios.' }, { status: 409 });
        }

        const { params } = await loadFullPayrollSettings(supabaseAdmin);
        const col = slip.collaborators || {};
        if (body.ugpp_include_excess_in_ibc !== undefined && auth.hrRole !== 'admin' && auth.hrRole !== 'manager') {
            return NextResponse.json({ success: false, error: 'Solo Jefe TH puede decidir inclusión de exceso UGPP en IBC.' }, { status: 403 });
        }
        const rawDays = slipInput.days_worked !== undefined ? slipInput.days_worked : Number(slip.days_worked);
        const ugppIncludeExcessInIbc = slipInput.ugpp_include_excess_in_ibc !== undefined
            ? slipInput.ugpp_include_excess_in_ibc
            : Boolean(slip.ugpp_include_excess_in_ibc);

        let paidNonPlantLeaveDays = 0;
        if (slip.payroll_periods?.period_start && slip.payroll_periods?.period_end) {
            const { data: leaveNovs } = await supabaseAdmin
                .from('hr_novelties')
                .select('days')
                .eq('collaborator_id', slip.collaborator_id)
                .in('novelty_type', ['paid_leave', 'bereavement_leave'])
                .in('status', ['approved', 'applied'])
                .lte('start_date', slip.payroll_periods.period_end)
                .gte('end_date', slip.payroll_periods.period_start);
            paidNonPlantLeaveDays = (leaveNovs || []).reduce((acc: number, n: any) => acc + Math.max(0, Number(n.days || 0)), 0);
        }

        const calc = calculatePayslipTotals({
            salaryMonth: slipInput.salary_month !== undefined ? slipInput.salary_month : Number(slip.salary_month),
            daysWorked: rawDays,
            hasTransportAllowance: col.has_transport_allowance !== false,
            contractType: col.contract_type || slip.contract_type || 'termino_indefinido',
            apprenticeshipStage: col.apprenticeship_stage || slip.apprenticeship_stage || null,
            salaryModality: col.salary_modality || 'ordinario',
            arlRiskClass: col.arl_risk_class || 1,
            mobilityAllowanceMonthly: Number(col.mobility_allowance_monthly) || 0,
            paidNonPlantLeaveDays,
            incapacityAmount: slipInput.incapacity_amount !== undefined ? slipInput.incapacity_amount : Number(slip.incapacity_amount),
            overtimeOrdinaryAmount: slipInput.overtime_ordinary_amount !== undefined ? slipInput.overtime_ordinary_amount : Number(slip.overtime_ordinary_amount),
            surchargesAmount: Number(slip.surcharges_amount || 0),
            overtimeExcessBonusAmount: Number(slip.overtime_excess_bonus_amount || 0),
            salaryBonusesAmount: slipInput.salary_bonuses_amount !== undefined ? slipInput.salary_bonuses_amount : Number(slip.salary_bonuses_amount),
            nonSalariedBonusesAmount: Number(slip.non_salaried_bonuses_amount || 0),
            vacationEnjoyedAmount: Number(slip.vacation_enjoyed_amount || 0),
            vacationCompensatedAmount: Number(slip.vacation_compensated_amount || 0),
            otherEarningsAmount: slipInput.other_earnings_amount !== undefined ? slipInput.other_earnings_amount : Number(slip.other_earnings_amount),
            ugppIncludeExcessInIbc,
            ordinaryDeductionsAmount: slipInput.ordinary_deductions_amount !== undefined ? slipInput.ordinary_deductions_amount : Number(slip.ordinary_deductions_amount),
            webStoreDeductionAmount: Number(slip.web_store_deduction_amount || 0),
            segundasDeductionAmount: Number(slip.segundas_deduction_amount || 0),
            rncDeductionAmount: Number(slip.rnc_deduction_amount || 0),
            cratesDeductionAmount: slipInput.crates_deduction_amount !== undefined ? slipInput.crates_deduction_amount : Number(slip.crates_deduction_amount),
            payrollAdvancesAmount: slipInput.payroll_advances_amount !== undefined ? slipInput.payroll_advances_amount : Number(slip.payroll_advances_amount),
            loanDeductionsAmount: slipInput.loan_deductions_amount !== undefined ? slipInput.loan_deductions_amount : Number(slip.loan_deductions_amount),
            inventoryShortageDeductionAmount: slipInput.inventory_shortage_deduction_amount !== undefined ? slipInput.inventory_shortage_deduction_amount : Number(slip.inventory_shortage_deduction_amount),
            routeShortageDeductionAmount: slipInput.route_shortage_deduction_amount !== undefined ? slipInput.route_shortage_deduction_amount : Number(slip.route_shortage_deduction_amount),
            params,
        });

        const { data: updated, error: uErr } = await supabaseAdmin
            .from('payroll_payslips')
            .update({
                salary_month: slipInput.salary_month !== undefined ? slipInput.salary_month : Number(slip.salary_month),
                days_worked: rawDays,
                salary_period: calc.salaryPeriod,
                incapacity_amount: calc.incapacityAmount,
                overtime_ordinary_amount: calc.overtimeOrdinaryAmount,
                overtime_excess_bonus_amount: calc.overtimeExcessBonusAmount,
                transport_allowance_amount: calc.transportAllowanceAmount,
                mobility_allowance_amount: calc.mobilityAllowanceAmount,
                salary_bonuses_amount: calc.salaryBonusesAmount,
                vacation_enjoyed_amount: calc.vacationEnjoyedAmount,
                vacation_compensated_amount: calc.vacationCompensatedAmount,
                other_earnings_amount: calc.otherEarningsAmount,
                total_earnings: calc.totalEarnings,
                ibc_base: calc.ibcBase,
                ugpp_non_salaried_pct: calc.ugppNonSalariedPct,
                ugpp_excess_40_cop: calc.ugppExcess40Cop,
                ugpp_include_excess_in_ibc: ugppIncludeExcessInIbc,
                health_deduction: calc.healthDeduction,
                pension_deduction: calc.pensionDeduction,
                fsp_deduction: calc.fspDeduction,
                ordinary_deductions_amount: calc.ordinaryDeductionsAmount,
                crates_deduction_amount: calc.cratesDeductionAmount,
                payroll_advances_amount: calc.payrollAdvancesAmount,
                loan_deductions_amount: calc.loanDeductionsAmount,
                inventory_shortage_deduction_amount: calc.inventoryShortageDeductionAmount,
                route_shortage_deduction_amount: calc.routeShortageDeductionAmount,
                total_deductions: calc.totalDeductions,
                net_pay: calc.netPay,
                min_net_pay_protected_cop: calc.minNetPayProtectedCop,
                net_pay_violation: calc.netPayViolation,
                employer_health_cop: calc.employerHealthCop,
                employer_pension_cop: calc.employerPensionCop,
                employer_arl_cop: calc.employerArlCop,
                employer_ccf_cop: calc.employerCcfCop,
                employer_sena_cop: calc.employerSenaCop,
                employer_icbf_cop: calc.employerIcbfCop,
                provision_prima_cop: calc.provisionPrimaCop,
                provision_cesantias_cop: calc.provisionCesantiasCop,
                provision_int_cesantias_cop: calc.provisionIntCesantiasCop,
                provision_vacations_cop: calc.provisionVacationsCop,
                updated_at: new Date().toISOString(),
            })
            .eq('id', payslipId)
            .select()
            .single();

        if (uErr) return NextResponse.json({ success: false, error: uErr.message }, { status: 500 });
        return NextResponse.json({ success: true, payslip: updated });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payslips', { module: 'hr/payslips' });
    }
}
