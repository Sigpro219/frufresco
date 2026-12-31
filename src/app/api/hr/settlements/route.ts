import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { DEFAULT_PAYROLL_PARAMS, parsePayrollMovementAmountCop } from '@/lib/hr/payrollEngine';
import {
    calculateCommercial360Days,
    calculateSettlement,
    calculateVacationBalance,
    type SettlementType,
    type TerminationCause,
} from '@/lib/hr/settlementEngine';
import {
    buildWorldOfficeSettlementEntries,
    WorldOfficeMissingNitError,
} from '@/lib/hr/worldOfficePayrollExport';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const SettlementTypeSchema = z.enum([
    'final_termination',
    'prima_s1',
    'prima_s2',
    'cesantias_annual',
    'cesantias_interest',
]);

const TerminationCauseSchema = z.enum([
    'renuncia',
    'justa_causa',
    'sin_justa_causa',
    'mutuo_acuerdo',
    'fin_aprendizaje',
]);

const PostSettlementSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('generate_draft'),
        collaborator_id: z.string().uuid(),
        settlement_type: SettlementTypeSchema,
        period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        termination_cause: TerminationCauseSchema.optional().nullable(),
        pending_salary_cop: z.number().nonnegative().optional(),
        pending_vacation_days: z.number().nonnegative().optional(),
        deductions_other_cop: z.number().nonnegative().optional(),
    }),
    z.object({
        action: z.literal('generate_batch_draft'),
        settlement_type: z.enum(['prima_s1', 'prima_s2', 'cesantias_annual', 'cesantias_interest']),
        period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
]);

const PatchSettlementSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('update_draft'),
        settlement_id: z.string().uuid(),
        worked_days: z.number().nonnegative().optional(),
        variable_avg_cop: z.number().nonnegative().optional(),
        pending_salary_cop: z.number().nonnegative().optional(),
        vacation_days_settled: z.number().nonnegative().optional(),
        termination_cause: TerminationCauseSchema.optional().nullable(),
        deductions_loans_cop: z.number().nonnegative().optional(),
        deductions_store_web_cop: z.number().nonnegative().optional(),
        deductions_segundas_cop: z.number().nonnegative().optional(),
        deductions_rnc_cop: z.number().nonnegative().optional(),
        deductions_crates_cop: z.number().nonnegative().optional(),
        deductions_statutory_cop: z.number().nonnegative().optional(),
        deductions_other_cop: z.number().nonnegative().optional(),
    }),
    z.object({
        action: z.literal('close'),
        settlement_id: z.string().uuid(),
    }),
    z.object({
        action: z.literal('close_batch'),
        settlement_ids: z.array(z.string().uuid()).min(1).max(200),
    }),
    z.object({
        action: z.literal('void'),
        settlement_id: z.string().uuid(),
        void_reason: z.string().trim().min(3, 'Indica el motivo de anulación.').max(400),
    }),
]);

async function loadSettingsAndCatalogs(supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const [settingsRes, mapRes, ssRes] = await Promise.all([
        supabaseAdmin.from('app_settings').select('key, value').like('key', 'hr_payroll_%'),
        supabaseAdmin.from('hr_wo_account_map').select('*').eq('is_active', true),
        supabaseAdmin.from('hr_social_security_entities').select('entity_type, name, nit, pila_code').eq('is_active', true),
    ]);
    const m = new Map<string, string>();
    (settingsRes.data || []).forEach((r: any) => m.set(r.key, String(r.value || '')));
    const num = (k: string, def: number) => {
        if (!m.has(k)) return def;
        const p = Number(m.get(k));
        return Number.isFinite(p) ? p : def;
    };
    return {
        smlv: num('hr_payroll_smlv', DEFAULT_PAYROLL_PARAMS.smlv),
        transportAllowance: num('hr_payroll_transport_allowance', DEFAULT_PAYROLL_PARAMS.transportAllowance),
        cutoverDate: m.get('hr_payroll_cutover_date') || null,
        company: {
            name: m.get('hr_payroll_company_name') || 'INVESTMENTS CORTES SAS',
            nit: m.get('hr_payroll_company_nit') || '901393217-5',
        },
        wo: {
            docType: m.get('hr_payroll_wo_doc_type') || 'CC',
            prefix: m.get('hr_payroll_wo_prefix') || 'NOM',
            nextConsecutive: Math.max(1, num('hr_payroll_wo_next_consecutive', 1)),
        },
        accountMap: mapRes.data || [],
        ssEntities: ssRes.data || [],
    };
}

async function computeCollabSettlementDraft(params: {
    supabaseAdmin: ReturnType<typeof createAdminClient>;
    collab: any;
    settlementType: SettlementType;
    periodStart: string;
    periodEnd: string;
    terminationCause?: TerminationCause | null;
    overridePendingSalary?: number;
    overrideVacationDays?: number;
    overrideDeductionsOther?: number;
    cfg: Awaited<ReturnType<typeof loadSettingsAndCatalogs>>;
    actorId: string;
}) {
    const { supabaseAdmin, collab, settlementType, periodStart, periodEnd, cfg } = params;
    const isFinal = settlementType === 'final_termination';
    const effStart = collab.hire_date && collab.hire_date > periodStart ? collab.hire_date : periodStart;
    const workedDays = calculateCommercial360Days(effStart, periodEnd);

    const yearStart = `${periodEnd.slice(0, 4)}-01-01`;
    const cesStart = collab.hire_date && collab.hire_date > yearStart ? collab.hire_date : yearStart;
    const daysCesantias = calculateCommercial360Days(cesStart, periodEnd);
    const semStart = Number(periodEnd.slice(5, 7)) <= 6 ? `${periodEnd.slice(0, 4)}-01-01` : `${periodEnd.slice(0, 4)}-07-01`;
    const primaStart = collab.hire_date && collab.hire_date > semStart ? collab.hire_date : semStart;
    const daysSemester = calculateCommercial360Days(primaStart, periodEnd);

    const { startUtcIso } = getBogotaDayRangeUtcIso(cfg.cutoverDate && /^\d{4}-\d{2}-\d{2}$/.test(cfg.cutoverDate) ? cfg.cutoverDate : periodStart);

    const [slipsRes, novRes, vacRes, loansRes, rncRes, segRes, movRes, dedNovRes] = await Promise.all([
        supabaseAdmin
            .from('payroll_payslips')
            .select('overtime_ordinary_amount, surcharges_amount, salary_bonuses_amount, payroll_periods!inner(period_start, period_end, status)')
            .eq('collaborator_id', collab.id)
            .eq('payroll_periods.status', 'closed')
            .gte('payroll_periods.period_end', cesStart)
            .lte('payroll_periods.period_start', periodEnd),
        supabaseAdmin
            .from('hr_novelties')
            .select('novelty_type, start_date, end_date, days, status')
            .eq('collaborator_id', collab.id)
            .in('novelty_type', ['unpaid_leave', 'unjustified_absence'])
            .in('status', ['approved', 'applied']),
        supabaseAdmin
            .from('hr_vacation_ledger')
            .select('entry_type, direction, business_days, status')
            .eq('collaborator_id', collab.id),
        isFinal
            ? supabaseAdmin.from('hr_loans').select('id, remaining_balance_cop').eq('collaborator_id', collab.id).eq('status', 'active')
            : Promise.resolve({ data: [] }),
        isFinal
            ? supabaseAdmin.from('hr_rnc_deductions').select('id, approved_amount_cop, original_amount_cop').eq('collaborator_id', collab.id).eq('status', 'approved_for_payroll')
            : Promise.resolve({ data: [] }),
        isFinal
            ? supabaseAdmin.from('hr_segundas_sales').select('id, total_cop').eq('collaborator_id', collab.id).is('voided_at', null).is('applied_period_id', null).is('applied_settlement_id', null)
            : Promise.resolve({ data: [] }),
        isFinal
            ? supabaseAdmin.from('inventory_movements').select('id, payroll_amount_cop, notes, created_at, payroll_include_pre_cutover, applied_period_id, applied_settlement_id').eq('reference_type', 'employee_sale').eq('collaborator_id', collab.id).is('applied_period_id', null).is('applied_settlement_id', null).or(`created_at.gte.${startUtcIso},payroll_include_pre_cutover.eq.true`)
            : Promise.resolve({ data: [] }),
        isFinal
            ? supabaseAdmin
                .from('hr_novelties')
                .select('id, amount_cop')
                .eq('collaborator_id', collab.id)
                .eq('status', 'approved')
                .is('period_id', null)
                .is('applied_settlement_id', null)
                .in('novelty_type', ['payroll_advance', 'inventory_shortage_deduction', 'route_shortage_deduction', 'other_deduction'])
            : Promise.resolve({ data: [] }),
    ]);

    const closedSlips = slipsRes.data || [];
    const totalVar = closedSlips.reduce(
        (a: number, s: any) =>
            a + Number(s.overtime_ordinary_amount || 0) + Number(s.surcharges_amount || 0) + Number(s.salary_bonuses_amount || 0),
        0
    );
    const variableAvgCop = closedSlips.length > 0 ? Math.round((totalVar / closedSlips.length) * 2) : 0;

    const art53Novs = novRes.data || [];
    const sumArt53Since = (since: string) =>
        art53Novs
            .filter((n: any) => String(n.end_date) >= since && String(n.start_date) <= periodEnd)
            .reduce((a: number, n: any) => a + Math.max(0, Number(n.days) || 0), 0);

    const hasOpeningVac = (vacRes.data || []).some(
        (v: any) => v.entry_type === 'opening_balance' && v.status !== 'voided' && v.status !== 'rejected'
    );
    const vacAnchor = hasOpeningVac && cfg.cutoverDate ? cfg.cutoverDate : effStart;

    const vacBalance = calculateVacationBalance({
        contractType: collab.contract_type,
        hireDate: collab.hire_date,
        cutoverDate: cfg.cutoverDate,
        asOfDate: periodEnd,
        art53UnpaidDaysSinceAnchor: sumArt53Since(vacAnchor),
        entries: vacRes.data || [],
    });

    const pendingVacationDays = params.overrideVacationDays !== undefined
        ? params.overrideVacationDays
        : Math.max(0, vacBalance.consolidatedBalanceDays);

    const deductionsLoansCop = (loansRes.data || []).reduce((a: number, l: any) => a + Math.round(Number(l.remaining_balance_cop) || 0), 0);
    const deductionsRncCop = (rncRes.data || []).reduce((a: number, r: any) => a + Math.round(Number(r.approved_amount_cop ?? r.original_amount_cop) || 0), 0);
    const deductionsSegundasCop = (segRes.data || []).reduce((a: number, s: any) => a + Math.round(Number(s.total_cop) || 0), 0);
    const segundasIds = (segRes.data || []).map((s: any) => s.id);
    const filteredMovs = (movRes.data || []).filter((m: any) => !String(m.notes || '').startsWith('[SIMULACIÓN]'));
    const webMovementIds = filteredMovs.map((m: any) => m.id);
    const deductionsStoreWebCop = filteredMovs.reduce((a: number, m: any) => a + parsePayrollMovementAmountCop(m), 0);
    const dedNovRows = (dedNovRes.data || []) as Array<{ id: string; amount_cop: number }>;
    const deductionNoveltyIds = dedNovRows.map((n) => n.id);
    const deductionsNoveltiesCop = dedNovRows.reduce((a: number, n) => a + Math.max(0, Math.round(Number(n.amount_cop) || 0)), 0);

    const calc = calculateSettlement({
        settlementType,
        contractType: collab.contract_type,
        salaryModality: collab.salary_modality,
        baseSalaryCop: Number(collab.base_salary) || 0,
        variableAvgCop,
        hasTransportAllowance: collab.has_transport_allowance !== false,
        smlv: cfg.smlv,
        transportAllowance: cfg.transportAllowance,
        workedDays,
        daysCesantias,
        daysSemester,
        art53UnpaidDaysTotal: sumArt53Since(effStart),
        art53UnpaidDaysCesantias: sumArt53Since(cesStart),
        art53UnpaidDaysPrima: sumArt53Since(primaStart),
        pendingVacationDays,
        pendingSalaryCop: params.overridePendingSalary || 0,
        terminationCause: isFinal ? (params.terminationCause || 'renuncia') : null,
        deductionsLoansCop,
        deductionsStoreWebCop,
        deductionsSegundasCop,
        deductionsRncCop,
        deductionsOtherCop: params.overrideDeductionsOther !== undefined ? params.overrideDeductionsOther : deductionsNoveltiesCop,
    });

    return {
        collaborator_id: collab.id,
        settlement_type: settlementType,
        period_start: periodStart,
        period_end: periodEnd,
        worked_days: calc.workedDays,
        base_salary_cop: calc.baseSalaryCop,
        variable_avg_cop: calc.variableAvgCop,
        transport_allowance_cop: calc.transportAllowanceCop,
        prestacional_base_cop: calc.prestacionalBaseCop,
        pending_salary_cop: calc.pendingSalaryCop,
        cesantias_cop: calc.cesantiasCop,
        cesantias_interest_cop: calc.cesantiasInterestCop,
        prima_cop: calc.primaCop,
        vacation_cop: calc.vacationCop,
        vacation_days_settled: calc.vacationDaysSettled,
        indemnity_cop: calc.indemnityCop,
        termination_cause: isFinal ? (params.terminationCause || 'renuncia') : null,
        gross_total_cop: calc.grossTotalCop,
        deductions_loans_cop: calc.deductionsLoansCop,
        deductions_store_web_cop: calc.deductionsStoreWebCop,
        deductions_segundas_cop: calc.deductionsSegundasCop,
        deductions_rnc_cop: calc.deductionsRncCop,
        deductions_crates_cop: calc.deductionsCratesCop,
        deductions_statutory_cop: calc.deductionsStatutoryCop,
        deductions_other_cop: calc.deductionsOtherCop,
        deductions_total_cop: calc.deductionsTotalCop,
        net_payable_cop: calc.netPayableCop,
        status: 'draft',
        params_snapshot: {
            smlv: cfg.smlv,
            transportAllowance: cfg.transportAllowance,
            rawWorkedDays: workedDays,
            daysCesantias,
            daysSemester,
            art53UnpaidDaysCesantias: sumArt53Since(cesStart),
            art53UnpaidDaysPrima: sumArt53Since(primaStart),
            effectiveCesantiasDays: calc.effectiveCesantiasDays,
            effectivePrimaDays: calc.effectivePrimaDays,
            indemnityDays: calc.indemnityDays,
            art53UnpaidDaysTotal: sumArt53Since(effStart),
            segundasIds,
            webMovementIds,
            deductionNoveltyIds,
        },
        created_by: params.actorId,
    };
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        // Exclusivo admin | sys_admin | admin.hr.manager | admin.hr.auditor (excluye assistant)
        const auth = await verifyHrPermission(req, supabaseAdmin, 'payroll_read_sensitive');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { searchParams } = new URL(req.url);
        const typeFilter = searchParams.get('settlementType');
        const statusFilter = searchParams.get('status');

        let q = supabaseAdmin
            .from('hr_settlements')
            .select('*, collaborators(id, contact_name, document_id, document_type, contract_type, cost_center, hire_date, cesantias_fund, bank_name, bank_account_type, bank_account), hr_payroll_wo_batches(id, settlement_batch_key, status, prefix, consecutive)')
            .order('created_at', { ascending: false })
            .limit(400);

        if (typeFilter) q = q.eq('settlement_type', typeFilter);
        if (statusFilter) q = q.eq('status', statusFilter);

        const { data, error } = await q;
        if (error) {
            const isMissingTable = error.code === '42P01' || /does not exist|schema cache/i.test(String(error.message || ''));
            if (isMissingTable) {
                return NextResponse.json({ success: true, settlements: [], migrationPending: true, error: error.message });
            }
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, settlements: data || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/settlements', { module: 'hr/settlements' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PostSettlementSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        if (body.period_end < body.period_start) {
            return NextResponse.json({ success: false, error: 'period_end no puede ser anterior a period_start.' }, { status: 400 });
        }

        const cfg = await loadSettingsAndCatalogs(supabaseAdmin);

        if (body.action === 'generate_draft') {
            const { data: collab } = await supabaseAdmin
                .from('collaborators')
                .select('*')
                .eq('id', body.collaborator_id)
                .maybeSingle();
            if (!collab) return NextResponse.json({ success: false, error: 'Colaborador no encontrado.' }, { status: 404 });

            const { data: existing } = await supabaseAdmin
                .from('hr_settlements')
                .select('id, status')
                .eq('collaborator_id', collab.id)
                .eq('settlement_type', body.settlement_type)
                .eq('period_start', body.period_start)
                .eq('period_end', body.period_end)
                .neq('status', 'voided')
                .maybeSingle();
            if (existing?.status === 'closed') {
                return NextResponse.json({ success: false, error: 'Ya existe una liquidación cerrada para ese colaborador, tipo y periodo.' }, { status: 409 });
            }

            const draft = await computeCollabSettlementDraft({
                supabaseAdmin,
                collab,
                settlementType: body.settlement_type,
                periodStart: body.period_start,
                periodEnd: body.period_end,
                terminationCause: body.termination_cause,
                overridePendingSalary: body.pending_salary_cop,
                overrideVacationDays: body.pending_vacation_days,
                overrideDeductionsOther: body.deductions_other_cop,
                cfg,
                actorId: auth.userId!,
            });

            const res = existing
                ? await supabaseAdmin.from('hr_settlements').update(draft).eq('id', existing.id).select().single()
                : await supabaseAdmin.from('hr_settlements').insert(draft).select().single();

            if (res.error) return NextResponse.json({ success: false, error: res.error.message }, { status: 500 });

            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'HR_SETTLEMENT_DRAFT',
                module: 'PAYROLL',
                details: { settlement_id: res.data.id, type: body.settlement_type, net_payable_cop: res.data.net_payable_cop },
            });
            return NextResponse.json({ success: true, settlement: res.data });
        }

        // generate_batch_draft
        const { data: collabs } = await supabaseAdmin
            .from('collaborators')
            .select('*')
            .in('employment_status', ['active', 'incapacitated', 'vacation', 'retiro_en_proceso'])
            .eq('contract_type', 'termino_indefinido')
            .order('contact_name', { ascending: true });

        const created: any[] = [];
        const skippedClosed: string[] = [];
        const batchList = collabs || [];
        for (let i = 0; i < batchList.length; i += 6) {
            const chunk = batchList.slice(i, i + 6);
            await Promise.all(
                chunk.map(async (collab: any) => {
                    const { data: existing } = await supabaseAdmin
                        .from('hr_settlements')
                        .select('id, status')
                        .eq('collaborator_id', collab.id)
                        .eq('settlement_type', body.settlement_type)
                        .eq('period_start', body.period_start)
                        .eq('period_end', body.period_end)
                        .neq('status', 'voided')
                        .maybeSingle();
                    if (existing?.status === 'closed') {
                        skippedClosed.push(collab.contact_name);
                        return;
                    }
                    const draft = await computeCollabSettlementDraft({
                        supabaseAdmin,
                        collab,
                        settlementType: body.settlement_type,
                        periodStart: body.period_start,
                        periodEnd: body.period_end,
                        cfg,
                        actorId: auth.userId!,
                    });
                    const res = existing
                        ? await supabaseAdmin.from('hr_settlements').update(draft).eq('id', existing.id).select().single()
                        : await supabaseAdmin.from('hr_settlements').insert(draft).select().single();
                    if (res.data) created.push(res.data);
                })
            );
        }

        return NextResponse.json({ success: true, count: created.length, skippedClosed, settlements: created });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/settlements', { module: 'hr/settlements' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchSettlementSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const nowIso = new Date().toISOString();
        const cfg = await loadSettingsAndCatalogs(supabaseAdmin);

        if (body.action === 'update_draft') {
            const { data: existing } = await supabaseAdmin
                .from('hr_settlements')
                .select('*, collaborators(contract_type, salary_modality, has_transport_allowance)')
                .eq('id', body.settlement_id)
                .maybeSingle();
            if (!existing) return NextResponse.json({ success: false, error: 'Liquidación no encontrada.' }, { status: 404 });
            if (existing.status !== 'draft') {
                return NextResponse.json({ success: false, error: 'Solo se puede editar una liquidación en borrador.' }, { status: 409 });
            }
            const col = existing.collaborators || {};
            const snap = existing.params_snapshot || {};
            const hasManualWorkedDays = body.worked_days !== undefined;
            const hasRawSnapshot = snap.rawWorkedDays !== undefined;
            const inputWorkedDays = hasManualWorkedDays
                ? Number(body.worked_days)
                : hasRawSnapshot
                    ? Number(snap.rawWorkedDays)
                    : Number(existing.worked_days || 0);
            const inputArt53Total = hasManualWorkedDays
                ? 0
                : hasRawSnapshot
                    ? Number(snap.art53UnpaidDaysTotal || 0)
                    : 0;
            const calc = calculateSettlement({
                settlementType: existing.settlement_type,
                contractType: col.contract_type || 'termino_indefinido',
                salaryModality: col.salary_modality || 'ordinario',
                baseSalaryCop: Number(existing.base_salary_cop) || 0,
                variableAvgCop: body.variable_avg_cop ?? Number(existing.variable_avg_cop || 0),
                hasTransportAllowance: col.has_transport_allowance !== false,
                smlv: Number(snap.smlv) || cfg.smlv,
                transportAllowance: snap.transportAllowance !== undefined ? Number(snap.transportAllowance) : cfg.transportAllowance,
                workedDays: inputWorkedDays,
                daysCesantias: snap.daysCesantias !== undefined ? Number(snap.daysCesantias) : undefined,
                daysSemester: snap.daysSemester !== undefined ? Number(snap.daysSemester) : undefined,
                art53UnpaidDaysTotal: inputArt53Total,
                art53UnpaidDaysCesantias: Number(snap.art53UnpaidDaysCesantias || 0),
                art53UnpaidDaysPrima: Number(snap.art53UnpaidDaysPrima || 0),
                pendingVacationDays: body.vacation_days_settled ?? Number(existing.vacation_days_settled || 0),
                pendingSalaryCop: body.pending_salary_cop ?? Number(existing.pending_salary_cop || 0),
                terminationCause: body.termination_cause !== undefined ? body.termination_cause : existing.termination_cause,
                deductionsLoansCop: body.deductions_loans_cop ?? Number(existing.deductions_loans_cop || 0),
                deductionsStoreWebCop: body.deductions_store_web_cop ?? Number(existing.deductions_store_web_cop || 0),
                deductionsSegundasCop: body.deductions_segundas_cop ?? Number(existing.deductions_segundas_cop || 0),
                deductionsRncCop: body.deductions_rnc_cop ?? Number(existing.deductions_rnc_cop || 0),
                deductionsCratesCop: body.deductions_crates_cop ?? Number(existing.deductions_crates_cop || 0),
                deductionsStatutoryCop: body.deductions_statutory_cop ?? Number(existing.deductions_statutory_cop || 0),
                deductionsOtherCop: body.deductions_other_cop ?? Number(existing.deductions_other_cop || 0),
            });
            const nextSnapshot = hasManualWorkedDays
                ? { ...snap, rawWorkedDays: inputWorkedDays, art53UnpaidDaysTotal: 0, indemnityDays: calc.indemnityDays }
                : { ...snap, indemnityDays: calc.indemnityDays };

            const { data: updated, error } = await supabaseAdmin
                .from('hr_settlements')
                .update({
                    worked_days: calc.workedDays,
                    variable_avg_cop: calc.variableAvgCop,
                    transport_allowance_cop: calc.transportAllowanceCop,
                    prestacional_base_cop: calc.prestacionalBaseCop,
                    pending_salary_cop: calc.pendingSalaryCop,
                    cesantias_cop: calc.cesantiasCop,
                    cesantias_interest_cop: calc.cesantiasInterestCop,
                    prima_cop: calc.primaCop,
                    vacation_cop: calc.vacationCop,
                    vacation_days_settled: calc.vacationDaysSettled,
                    indemnity_cop: calc.indemnityCop,
                    termination_cause: body.termination_cause !== undefined ? body.termination_cause : existing.termination_cause,
                    gross_total_cop: calc.grossTotalCop,
                    deductions_loans_cop: calc.deductionsLoansCop,
                    deductions_store_web_cop: calc.deductionsStoreWebCop,
                    deductions_segundas_cop: calc.deductionsSegundasCop,
                    deductions_rnc_cop: calc.deductionsRncCop,
                    deductions_crates_cop: calc.deductionsCratesCop,
                    deductions_statutory_cop: calc.deductionsStatutoryCop,
                    deductions_other_cop: calc.deductionsOtherCop,
                    deductions_total_cop: calc.deductionsTotalCop,
                    net_payable_cop: calc.netPayableCop,
                    params_snapshot: nextSnapshot,
                })
                .eq('id', existing.id)
                .eq('status', 'draft')
                .select()
                .single();
            if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
            return NextResponse.json({ success: true, settlement: updated });
        }

        if (body.action === 'close' || body.action === 'close_batch') {
            const ids = body.action === 'close' ? [body.settlement_id] : Array.from(new Set(body.settlement_ids));
            const { data: rows } = await supabaseAdmin
                .from('hr_settlements')
                .select('*')
                .in('id', ids)
                .eq('status', 'draft');
            if (!rows || rows.length === 0) {
                return NextResponse.json({ success: false, error: 'No hay liquidaciones en borrador válidas para cerrar.' }, { status: 409 });
            }
            if (body.action === 'close_batch') {
                if (rows.length !== ids.length) {
                    return NextResponse.json({ success: false, error: 'Algunas liquidaciones del lote no existen o ya no están en borrador.' }, { status: 409 });
                }
                const ref = rows[0];
                const heterogeneous = rows.some(
                    (r: any) =>
                        r.settlement_type !== ref.settlement_type ||
                        r.period_start !== ref.period_start ||
                        r.period_end !== ref.period_end ||
                        r.settlement_type === 'final_termination'
                );
                if (heterogeneous) {
                    return NextResponse.json(
                        { success: false, error: 'close_batch exige liquidaciones homogéneas de prestaciones (mismo tipo y periodo; no final_termination).' },
                        { status: 422 }
                    );
                }
            }
            const negatives = rows.filter((r: any) => Number(r.net_payable_cop) < 0);
            if (negatives.length > 0) {
                return NextResponse.json(
                    { success: false, error: `Neto negativo detectado en ${negatives.length} liquidación(es). Ajusta deducciones antes de cerrar.` },
                    { status: 422 }
                );
            }

            const collabIds = Array.from(new Set(rows.map((r: any) => r.collaborator_id)));
            const { data: collabs } = await supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, document_id, contract_type, cost_center, eps_name, afp_name, arl_name, ccf_name, cesantias_fund')
                .in('id', collabIds);
            const cMap = new Map<string, any>();
            (collabs || []).forEach((c: any) => cMap.set(c.id, c));

            const batchKey = rows.length === 1
                ? `${rows[0].settlement_type}_${rows[0].id.slice(0, 8)}_${Date.now()}`
                : `${rows[0].settlement_type}_${rows[0].period_start}_${rows[0].period_end}_${Date.now()}`;

            // Pre-flight contable World Office (422 antes de mutar cualquier tabla)
            let woResult;
            try {
                woResult = buildWorldOfficeSettlementEntries({
                    settlements: rows,
                    collaboratorsById: cMap,
                    accountMap: cfg.accountMap as any[],
                    ssEntities: cfg.ssEntities as any[],
                    company: cfg.company,
                    batchLabel: batchKey,
                });
            } catch (err) {
                if (err instanceof WorldOfficeMissingNitError) {
                    return NextResponse.json(
                        { success: false, error: err.message, details: err.missingEntities },
                        { status: 422 }
                    );
                }
                throw err;
            }

            // Releer consecutivo fresco antes de insertar lote WO
            const { data: seqRow } = await supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'hr_payroll_wo_next_consecutive')
                .maybeSingle();
            const currentConsecutive = Math.max(1, Number(seqRow?.value) || cfg.wo.nextConsecutive);

            const { data: woBatch, error: wbErr } = await supabaseAdmin
                .from('hr_payroll_wo_batches')
                .insert({
                    source_type: 'settlement',
                    period_id: null,
                    settlement_batch_key: batchKey,
                    doc_type: cfg.wo.docType,
                    prefix: cfg.wo.prefix,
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
                const { error: weErr } = await supabaseAdmin
                    .from('hr_payroll_wo_entries')
                    .insert(woResult.entries.map((e) => ({ ...e, batch_id: woBatch.id })));
                if (weErr) {
                    await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                    return NextResponse.json({ success: false, error: weErr.message }, { status: 500 });
                }
            }
            // Bloquear atómicamente todas las liquidaciones destino antes de incrementar consecutivo o mutar tablas hijas
            const rowIds = rows.map((r: any) => r.id);
            const { data: lockedRows, error: stLockErr } = await supabaseAdmin
                .from('hr_settlements')
                .update({
                    status: 'closed',
                    wo_batch_id: woBatch.id,
                    closed_by: auth.userId!,
                    closed_at: nowIso,
                })
                .in('id', rowIds)
                .eq('status', 'draft')
                .select('id');

            if (stLockErr || !lockedRows || lockedRows.length !== rowIds.length) {
                if (lockedRows && lockedRows.length > 0) {
                    await supabaseAdmin
                        .from('hr_settlements')
                        .update({ status: 'draft', wo_batch_id: null, closed_by: null, closed_at: null })
                        .in('id', lockedRows.map((lr: any) => lr.id))
                        .eq('wo_batch_id', woBatch.id);
                }
                await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                return NextResponse.json(
                    {
                        success: false,
                        error: stLockErr?.message || 'Una o más liquidaciones cambiaron de estado durante el cierre.',
                    },
                    { status: stLockErr ? 500 : 409 }
                );
            }

            const { error: seqErr } = await supabaseAdmin
                .from('app_settings')
                .upsert({ key: 'hr_payroll_wo_next_consecutive', value: String(currentConsecutive + 1) }, { onConflict: 'key' });
            if (seqErr) {
                await supabaseAdmin
                    .from('hr_settlements')
                    .update({ status: 'draft', wo_batch_id: null, closed_by: null, closed_at: null })
                    .in('id', rowIds)
                    .eq('wo_batch_id', woBatch.id);
                await supabaseAdmin.from('hr_payroll_wo_batches').delete().eq('id', woBatch.id);
                return NextResponse.json({ success: false, error: seqErr.message }, { status: 500 });
            }

            for (const st of rows) {
                if (st.settlement_type === 'final_termination') {
                    // Cruce de préstamos activos únicamente
                    const { data: activeLoans } = await supabaseAdmin
                        .from('hr_loans')
                        .select('id')
                        .eq('collaborator_id', st.collaborator_id)
                        .eq('status', 'active');
                    if (activeLoans && activeLoans.length > 0 && Number(st.deductions_loans_cop || 0) > 0) {
                        const loanIds = activeLoans.map((l: any) => l.id);
                        const { data: pendingInsts } = await supabaseAdmin
                            .from('hr_loan_installments')
                            .select('id, total_installment_cop')
                            .in('loan_id', loanIds)
                            .eq('status', 'pending');
                        await Promise.all(
                            (pendingInsts || []).map((inst: any) =>
                                supabaseAdmin
                                    .from('hr_loan_installments')
                                    .update({
                                        status: 'paid',
                                        paid_amount_cop: Math.round(Number(inst.total_installment_cop) || 0),
                                        payment_channel: 'termination_settlement',
                                        applied_settlement_id: st.id,
                                        paid_at: nowIso,
                                    })
                                    .eq('id', inst.id)
                            )
                        );
                        await supabaseAdmin
                            .from('hr_loans')
                            .update({ status: 'settled_on_termination', remaining_balance_cop: 0 })
                            .in('id', loanIds);
                    }

                    // Cruce de RNC aprobados
                    if (Number(st.deductions_rnc_cop || 0) > 0) {
                        await supabaseAdmin
                            .from('hr_rnc_deductions')
                            .update({ status: 'applied', applied_settlement_id: st.id })
                            .eq('collaborator_id', st.collaborator_id)
                            .eq('status', 'approved_for_payroll');
                    }

                    // P0 Guard: marcar Segundas y Tienda Web Col. N consumidos en esta liquidación definitiva
                    const snap = st.params_snapshot || {};
                    const segIds: string[] = Array.isArray(snap.segundasIds) ? snap.segundasIds : [];
                    if (segIds.length > 0) {
                        await supabaseAdmin
                            .from('hr_segundas_sales')
                            .update({ applied_settlement_id: st.id })
                            .in('id', segIds)
                            .is('applied_period_id', null)
                            .is('applied_settlement_id', null);
                    }
                    const movIds: string[] = Array.isArray(snap.webMovementIds) ? snap.webMovementIds : [];
                    if (movIds.length > 0) {
                        await supabaseAdmin
                            .from('inventory_movements')
                            .update({ applied_settlement_id: st.id })
                            .in('id', movIds)
                            .is('applied_period_id', null)
                            .is('applied_settlement_id', null);
                    }
                    const dedNovIds: string[] = Array.isArray(snap.deductionNoveltyIds) ? snap.deductionNoveltyIds : [];
                    if (Number(st.deductions_other_cop || 0) > 0 && dedNovIds.length > 0) {
                        await supabaseAdmin
                            .from('hr_novelties')
                            .update({ status: 'applied', applied_settlement_id: st.id })
                            .in('id', dedNovIds)
                            .eq('status', 'approved')
                            .is('period_id', null)
                            .is('applied_settlement_id', null);
                    }

                    // Débito termination_payout en libro de vacaciones
                    if (Number(st.vacation_days_settled) > 0) {
                        await supabaseAdmin.from('hr_vacation_ledger').insert({
                            collaborator_id: st.collaborator_id,
                            entry_type: 'termination_payout',
                            direction: 'debit',
                            business_days: Number(st.vacation_days_settled),
                            calendar_days: null,
                            amount_cop: Math.round(Number(st.vacation_cop) || 0),
                            status: 'applied',
                            settlement_id: st.id,
                            notes: `Pago vacaciones en liquidación definitiva ${st.id.slice(0, 8)}`,
                            created_by: auth.userId!,
                            approved_by: auth.userId!,
                            approved_at: nowIso,
                        });
                    }
                }
            }

            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'HR_SETTLEMENT_CLOSED',
                module: 'PAYROLL',
                details: { settlement_ids: rowIds, wo_batch_id: woBatch.id, settlement_batch_key: batchKey },
            });

            return NextResponse.json({ success: true, status: 'closed', woBatchId: woBatch.id, settlementBatchKey: batchKey, count: rows.length });
        }

        // action === 'void' (claim optimista primero + reversión en cascada — SOLO payment_channel = 'termination_settlement')
        const { data: st } = await supabaseAdmin
            .from('hr_settlements')
            .select('*')
            .eq('id', body.settlement_id)
            .maybeSingle();
        if (!st) return NextResponse.json({ success: false, error: 'Liquidación no encontrada.' }, { status: 404 });
        if (st.status === 'voided') return NextResponse.json({ success: false, error: 'La liquidación ya está anulada.' }, { status: 409 });

        const { data: voided, error: vErr } = await supabaseAdmin
            .from('hr_settlements')
            .update({
                status: 'voided',
                void_reason: body.void_reason,
                voided_at: nowIso,
                voided_by: auth.userId!,
            })
            .eq('id', st.id)
            .neq('status', 'voided')
            .select()
            .maybeSingle();
        if (vErr) return NextResponse.json({ success: false, error: vErr.message }, { status: 500 });
        if (!voided) return NextResponse.json({ success: false, error: 'La liquidación ya fue anulada concurrentemente.' }, { status: 409 });

        // Solo marcar wo_batch como superseded si ninguna otra liquidación activa lo comparte
        let sharedBatchPreserved = false;
        if (st.wo_batch_id) {
            const { count: otherActiveCount } = await supabaseAdmin
                .from('hr_settlements')
                .select('id', { count: 'exact', head: true })
                .eq('wo_batch_id', st.wo_batch_id)
                .neq('id', st.id)
                .neq('status', 'voided');
            if ((otherActiveCount || 0) === 0) {
                await supabaseAdmin
                    .from('hr_payroll_wo_batches')
                    .update({ status: 'superseded' })
                    .eq('id', st.wo_batch_id);
            } else {
                sharedBatchPreserved = true;
            }
        }

        await supabaseAdmin
            .from('hr_vacation_ledger')
            .update({ status: 'voided', void_reason: body.void_reason, voided_at: nowIso, voided_by: auth.userId! })
            .eq('settlement_id', st.id)
            .eq('entry_type', 'termination_payout')
            .neq('status', 'voided');

        // Revertir Segundas y Tienda Web Col. N consumidos por esta liquidación
        await supabaseAdmin
            .from('hr_segundas_sales')
            .update({ applied_settlement_id: null })
            .eq('applied_settlement_id', st.id);
        await supabaseAdmin
            .from('inventory_movements')
            .update({ applied_settlement_id: null })
            .eq('applied_settlement_id', st.id);

        // Revertir ÚNICAMENTE cuotas pagadas por esta liquidación (canal 'termination_settlement')
        const { data: exactInsts } = await supabaseAdmin
            .from('hr_loan_installments')
            .select('id, loan_id, paid_amount_cop, total_installment_cop')
            .eq('applied_settlement_id', st.id)
            .eq('payment_channel', 'termination_settlement')
            .eq('status', 'paid');
        const termInsts: any[] = exactInsts || [];

        const restoreByLoan = new Map<string, number>();
        for (const inst of termInsts) {
            const paidVal = Math.round(Number(inst.paid_amount_cop) || Number(inst.total_installment_cop) || 0);
            restoreByLoan.set(inst.loan_id, (restoreByLoan.get(inst.loan_id) || 0) + paidVal);
        }
        await Promise.all(
            termInsts.map((inst: any) =>
                supabaseAdmin
                    .from('hr_loan_installments')
                    .update({
                        status: 'pending',
                        paid_amount_cop: 0,
                        payment_channel: null,
                        applied_settlement_id: null,
                        paid_at: null,
                    })
                    .eq('id', inst.id)
                    .eq('applied_settlement_id', st.id)
                    .eq('payment_channel', 'termination_settlement')
            )
        );
        await Promise.all(
            Array.from(restoreByLoan.entries()).map(async ([loanId, restoreAmt]) => {
                const { data: ln } = await supabaseAdmin
                    .from('hr_loans')
                    .select('remaining_balance_cop, status')
                    .eq('id', loanId)
                    .maybeSingle();
                if (ln) {
                    await supabaseAdmin
                        .from('hr_loans')
                        .update({
                            remaining_balance_cop: Math.round(Number(ln.remaining_balance_cop || 0) + restoreAmt),
                            status: ln.status === 'settled_on_termination' ? 'active' : ln.status,
                        })
                        .eq('id', loanId);
                }
            })
        );

        await supabaseAdmin
            .from('hr_rnc_deductions')
            .update({ status: 'approved_for_payroll', applied_settlement_id: null })
            .eq('applied_settlement_id', st.id)
            .eq('status', 'applied');

        await supabaseAdmin
            .from('hr_novelties')
            .update({ status: 'approved', applied_settlement_id: null })
            .eq('applied_settlement_id', st.id)
            .eq('status', 'applied');

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'HR_SETTLEMENT_VOIDED',
            module: 'PAYROLL',
            details: {
                settlement_id: st.id,
                void_reason: body.void_reason,
                reverted_installments: termInsts.length,
                shared_batch_preserved: sharedBatchPreserved,
            },
        });

        return NextResponse.json({
            success: true,
            status: 'voided',
            settlement: voided,
            revertedInstallments: termInsts.length,
            sharedBatchPreserved,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/settlements', { module: 'hr/settlements' });
    }
}
