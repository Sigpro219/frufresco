import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { DEFAULT_PAYROLL_PARAMS } from '@/lib/hr/payrollEngine';
import { getMonthLastDay } from '@/lib/hr/settlementEngine';
import {
    calculatePilaContributorRow,
    generatePilaFlatTxt,
    generatePilaWorkbookBuffer,
    validatePilaReadiness,
    type PilaAportanteConfig,
} from '@/lib/hr/pilaExport';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        // Exclusivo admin | sys_admin | admin.hr.manager | admin.hr.auditor (excluye assistant)
        const auth = await verifyHrPermission(req, supabaseAdmin, 'payroll_read_sensitive');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { searchParams } = new URL(req.url);
        const month = String(searchParams.get('month') || '').trim();
        const format = String(searchParams.get('format') || 'xlsx').toLowerCase();

        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            return NextResponse.json({ success: false, error: 'Parámetro month inválido (formato requerido: YYYY-MM).' }, { status: 400 });
        }
        if (!['xlsx', 'txt', 'preview'].includes(format)) {
            return NextResponse.json({ success: false, error: 'format debe ser xlsx, txt o preview.' }, { status: 400 });
        }

        const monthStart = `${month}-01`;
        const monthEnd = getMonthLastDay(month);

        const [periodsRes, settingsRes, ssRes] = await Promise.all([
            supabaseAdmin
                .from('payroll_periods')
                .select('id, half_label, period_start, period_end, status')
                .gte('period_start', monthStart)
                .lte('period_end', monthEnd)
                .neq('status', 'voided'),
            supabaseAdmin.from('app_settings').select('key, value').like('key', 'hr_payroll_%'),
            supabaseAdmin.from('hr_social_security_entities').select('entity_type, name, nit, pila_code').eq('is_active', true),
        ]);

        const cfg = new Map<string, string>();
        (settingsRes.data || []).forEach((r: any) => cfg.set(r.key, String(r.value || '')));
        const cutoverDate = cfg.get('hr_payroll_cutover_date') || '';
        const isCutoverMidMonth = cutoverDate.startsWith(`${month}-`) && Number(cutoverDate.slice(8, 10)) > 1;

        const closedPeriods = (periodsRes.data || []).filter((p: any) => p.status === 'closed');
        const has1Q = closedPeriods.some((p: any) => p.half_label === '1Q');
        const has2Q = closedPeriods.some((p: any) => p.half_label === '2Q');

        if (isCutoverMidMonth ? !has2Q : (!has1Q || !has2Q)) {
            const msg = isCutoverMidMonth
                ? `Mes de corte inicial (${cutoverDate}): se requiere al menos 2Q de ${month} cerrada.`
                : `Para exportar PILA de ${month}, tanto 1Q como 2Q deben estar en estado closed.`;
            return NextResponse.json({ success: false, error: msg }, { status: 422 });
        }

        const closedIds = closedPeriods.map((p: any) => p.id);
        const [slipsRes, collabsRes, novRes, histRes] = await Promise.all([
            supabaseAdmin
                .from('payroll_payslips')
                .select('*')
                .in('period_id', closedIds),
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, first_names, last_names, document_type, document_id, dane_dept_code, dane_city_code, contract_type, apprenticeship_stage, salary_modality, base_salary, arl_risk_class, eps_name, afp_name, arl_name, ccf_name'),
            supabaseAdmin
                .from('hr_novelties')
                .select('collaborator_id, novelty_type')
                .in('status', ['approved', 'applied'])
                .lte('start_date', monthEnd)
                .gte('end_date', monthStart),
            supabaseAdmin
                .from('hr_employment_history')
                .select('collaborator_id, event_type, event_date')
                .gte('event_date', monthStart)
                .lte('event_date', monthEnd),
        ]);

        const cMap = new Map<string, any>();
        (collabsRes.data || []).forEach((c: any) => cMap.set(c.id, c));

        const lookupPilaCode = (type: string, name?: string | null): string => {
            if (!name) return '';
            const hit = (ssRes.data || []).find(
                (e: any) => e.entity_type === type && String(e.name).toLowerCase() === String(name).trim().toLowerCase()
            );
            return String(hit?.pila_code || '').trim();
        };

        let arlRates = DEFAULT_PAYROLL_PARAMS.arlRates;
        try {
            const parsed = JSON.parse(cfg.get('hr_payroll_arl_rates_json') || '');
            if (parsed && typeof parsed === 'object') arlRates = parsed;
        } catch {
            // default
        }

        const smlv = Number(cfg.get('hr_payroll_smlv')) || DEFAULT_PAYROLL_PARAMS.smlv;
        const ley1607Exonerated = cfg.get('hr_payroll_ley1607_exonerated') !== 'false';

        // Agrupar slips por colaborador para consolidar 1Q + 2Q
        const slipAgg = new Map<string, { days: number; ibc: number; vacComp: number; hasVar: boolean; salaryMonth: number }>();
        for (const s of slipsRes.data || []) {
            const prev = slipAgg.get(s.collaborator_id) || { days: 0, ibc: 0, vacComp: 0, hasVar: false, salaryMonth: 0 };
            prev.days += Number(s.days_worked || 0);
            prev.ibc += Number(s.ibc_base || 0);
            prev.vacComp += Number(s.vacation_compensated_amount || 0);
            if (Number(s.overtime_ordinary_amount || 0) + Number(s.surcharges_amount || 0) + Number(s.salary_bonuses_amount || 0) > 0) {
                prev.hasVar = true;
            }
            prev.salaryMonth = Math.max(prev.salaryMonth, Number(s.salary_month || 0));
            slipAgg.set(s.collaborator_id, prev);
        }

        const rows = Array.from(slipAgg.entries()).map(([collabId, agg]) => {
            const c = cMap.get(collabId) || { id: collabId, contact_name: collabId, document_type: 'CC', document_id: '' };
            const cNovs = (novRes.data || []).filter((n: any) => n.collaborator_id === collabId);
            const cHist = (histRes.data || []).filter((h: any) => h.collaborator_id === collabId);
            return calculatePilaContributorRow({
                collaboratorId: collabId,
                documentType: c.document_type || 'CC',
                documentId: String(c.document_id || ''),
                contactName: String(c.contact_name || ''),
                firstNames: c.first_names,
                lastNames: c.last_names,
                daneDeptCode: c.dane_dept_code || cfg.get('hr_payroll_pila_dane_dept') || '11',
                daneCityCode: c.dane_city_code || cfg.get('hr_payroll_pila_dane_city') || '001',
                contractType: c.contract_type || 'termino_indefinido',
                apprenticeshipStage: c.apprenticeship_stage,
                salaryModality: c.salary_modality || 'ordinario',
                salaryMonth: agg.salaryMonth || Number(c.base_salary || 0),
                daysWorked: Math.min(30, Math.max(0, agg.days)),
                ibcBase: agg.ibc,
                vacationCompensatedAmount: agg.vacComp,
                arlRiskClass: c.arl_risk_class || 1,
                ley1607Exonerated,
                smlv,
                arlRates,
                afpCode: lookupPilaCode('afp', c.afp_name),
                epsCode: lookupPilaCode('eps', c.eps_name),
                arlCode: lookupPilaCode('arl', c.arl_name),
                ccfCode: lookupPilaCode('ccf', c.ccf_name),
                novelties: {
                    ing: cHist.some((h: any) => h.event_type === 'hire' || h.event_type === 'rehire'),
                    ret: cHist.some((h: any) => h.event_type === 'termination_phase2'),
                    vsp: cHist.some((h: any) => h.event_type === 'salary_change'),
                    vst: agg.hasVar,
                    sln: cNovs.some((n: any) => n.novelty_type === 'unpaid_leave' || n.novelty_type === 'unjustified_absence'),
                    ige: cNovs.some((n: any) => n.novelty_type === 'incapacity_eps'),
                    lma: cNovs.some((n: any) => n.novelty_type === 'maternity_paternity_leave'),
                    irl: cNovs.some((n: any) => n.novelty_type === 'incapacity_arl'),
                    vac: cNovs.some((n: any) => n.novelty_type === 'vacation'),
                },
            });
        });

        const aportante: PilaAportanteConfig = {
            companyName: cfg.get('hr_payroll_company_name') || '',
            companyNit: cfg.get('hr_payroll_company_nit') || '',
            pilaOperator: cfg.get('hr_payroll_pila_operator') || 'soi',
            pilaEmail: cfg.get('hr_payroll_pila_email') || '',
            daneDept: cfg.get('hr_payroll_pila_dane_dept') || '11',
            daneCity: cfg.get('hr_payroll_pila_dane_city') || '001',
            aportanteClass: cfg.get('hr_payroll_pila_aportante_class') || 'A',
            legalNature: cfg.get('hr_payroll_pila_legal_nature') || '2',
            branchCode: cfg.get('hr_payroll_pila_branch_code') || '',
            arlCode: cfg.get('hr_payroll_pila_arl_code') || '',
            paymentDate: getBogotaDateString(),
        };

        const readinessErrors = validatePilaReadiness(rows, aportante);

        if (format === 'preview') {
            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'PILA_PREVIEW',
                module: 'PAYROLL',
                details: { month, count: rows.length, total_cop: rows.reduce((a, r) => a + r.totalCop, 0) },
            });
            return NextResponse.json({
                success: true,
                month,
                readinessErrors,
                contributors: rows,
                totals: {
                    count: rows.length,
                    pensionCop: rows.reduce((a, r) => a + r.pensionCop + r.fspCop, 0),
                    saludCop: rows.reduce((a, r) => a + r.saludCop, 0),
                    arlCop: rows.reduce((a, r) => a + r.arlCop, 0),
                    ccfCop: rows.reduce((a, r) => a + r.ccfCop, 0),
                    senaCop: rows.reduce((a, r) => a + r.senaCop, 0),
                    icbfCop: rows.reduce((a, r) => a + r.icbfCop, 0),
                    parafiscalesCop: rows.reduce((a, r) => a + r.senaCop + r.icbfCop, 0),
                    totalCop: rows.reduce((a, r) => a + r.totalCop, 0),
                },
            });
        }

        if (readinessErrors.length > 0) {
            return NextResponse.json(
                { success: false, error: 'Datos incompletos para exportar Planilla PILA.', details: readinessErrors },
                { status: 422 }
            );
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'PILA_EXPORT',
            module: 'PAYROLL',
            details: { month, format, count: rows.length, total_cop: rows.reduce((a, r) => a + r.totalCop, 0) },
        });

        if (format === 'txt') {
            const flat = generatePilaFlatTxt(aportante, rows, month);
            return new NextResponse(flat.data, {
                status: 200,
                headers: {
                    'Content-Type': flat.contentType,
                    'Content-Disposition': `attachment; filename="${flat.filename}"`,
                },
            });
        }

        const buf = generatePilaWorkbookBuffer(aportante, rows, month);
        return new NextResponse(new Uint8Array(buf), {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="PILA_Control_${month.replace('-', '')}.xlsx"`,
            },
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/pila-export', { module: 'hr/pila-export' });
    }
}
