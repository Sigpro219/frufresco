import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { parsePayrollMovementAmountCop } from '@/lib/hr/payrollEngine';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const periodId = searchParams.get('periodId');
        let startDate = searchParams.get('startDate') || '';
        let endDate = searchParams.get('endDate') || '';

        if (periodId) {
            const { data: period } = await supabaseAdmin
                .from('payroll_periods')
                .select('period_start, period_end')
                .eq('id', periodId)
                .maybeSingle();
            if (!period) {
                return NextResponse.json({ success: false, error: 'Periodo no encontrado.' }, { status: 404 });
            }
            startDate = period.period_start;
            endDate = period.period_end;
        } else if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
            const today = getBogotaDateString();
            startDate = `${today.slice(0, 7)}-01`;
            endDate = today;
        }

        const { startUtcIso } = getBogotaDayRangeUtcIso(startDate);
        const { endUtcIso } = getBogotaDayRangeUtcIso(endDate);

        const [movRes, ordRes, segRes, rncRes, loanRes, novRes, legacyRes, cutoverRes] = await Promise.all([
            supabaseAdmin
                .from('inventory_movements')
                .select('id, collaborator_id, notes, payroll_amount_cop, reference_id, created_at, payroll_include_pre_cutover, applied_period_id, applied_settlement_id')
                .eq('reference_type', 'employee_sale')
                .not('collaborator_id', 'is', null)
                .is('applied_settlement_id', null)
                .or(`and(created_at.gte.${startUtcIso},created_at.lte.${endUtcIso}),payroll_include_pre_cutover.eq.true`),
            supabaseAdmin
                .from('orders')
                .select('id, delivery_fee, status, logistics_data')
                .eq('payment_method', 'payroll_deduction')
                .gte('delivery_date', startDate)
                .lte('delivery_date', endDate)
                .not('status', 'in', '("cancelled","rejected")'),
            supabaseAdmin
                .from('hr_segundas_sales')
                .select('id, collaborator_id, sale_date, product_name, quantity, unit, total_cop, applied_period_id, applied_settlement_id')
                .gte('sale_date', startDate)
                .lte('sale_date', endDate)
                .is('voided_at', null)
                .is('applied_settlement_id', null),
            supabaseAdmin
                .from('hr_rnc_deductions')
                .select('id, collaborator_id, incident_date, original_amount_cop, approved_amount_cop, status')
                .eq('status', 'approved_for_payroll'),
            supabaseAdmin
                .from('hr_loan_installments')
                .select('id, loan_id, installment_number, total_installment_cop, scheduled_period_start, hr_loans!inner(collaborator_id, status)')
                .eq('scheduled_period_start', startDate)
                .eq('status', 'pending')
                .eq('hr_loans.status', 'active'),
            supabaseAdmin
                .from('hr_novelties')
                .select('id, collaborator_id, novelty_type, start_date, end_date, amount_cop, notes')
                .eq('status', 'approved')
                .is('period_id', null)
                .is('applied_settlement_id', null)
                .lte('start_date', endDate)
                .gte('end_date', startDate)
                .in('novelty_type', ['payroll_advance', 'inventory_shortage_deduction', 'route_shortage_deduction', 'other_deduction']),
            supabaseAdmin
                .from('inventory_movements')
                .select('id', { count: 'exact', head: true })
                .eq('reference_type', 'employee_sale')
                .is('collaborator_id', null),
            supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'hr_payroll_cutover_date')
                .maybeSingle(),
        ]);

        const cutoverDate = String(cutoverRes.data?.value || '');
        const cutoverUtcIso = /^\d{4}-\d{2}-\d{2}$/.test(cutoverDate)
            ? getBogotaDayRangeUtcIso(cutoverDate).startUtcIso
            : null;

        const webStoreColN = (movRes.data || []).filter((m: any) => {
            if (String(m.notes || '').startsWith('[SIMULACIÓN]')) return false;
            if (periodId && m.applied_period_id && m.applied_period_id !== periodId) return false;
            if (cutoverUtcIso && String(m.created_at || '') < cutoverUtcIso && m.payroll_include_pre_cutover !== true) {
                return false;
            }
            return true;
        });
        const crates: Array<{ order_id: string; collaborator_id: string; amount_cop: number }> = [];
        const segundas = (segRes.data || []).filter((s: any) => !periodId || !s.applied_period_id || s.applied_period_id === periodId);
        const rnc = rncRes.data || [];
        const loanInstallments = loanRes.data || [];
        const novelties = novRes.data || [];

        const totalsByCollaborator: Record<string, { webStore: number; segundas: number; rnc: number; crates: number; loans: number; advances: number; inventoryShortage: number; routeShortage: number; otherDeductions: number; total: number }> = {};
        const ensure = (cid: string) => {
            if (!totalsByCollaborator[cid]) totalsByCollaborator[cid] = { webStore: 0, segundas: 0, rnc: 0, crates: 0, loans: 0, advances: 0, inventoryShortage: 0, routeShortage: 0, otherDeductions: 0, total: 0 };
            return totalsByCollaborator[cid];
        };

        const seenOrderIds = new Set<string>();
        for (const m of webStoreColN) {
            const t = ensure(m.collaborator_id);
            const amt = parsePayrollMovementAmountCop(m);
            t.webStore += amt;
            t.total += amt;
            if (m.reference_id) seenOrderIds.add(String(m.reference_id));
        }
        for (const ord of (ordRes.data || []) as any[]) {
            const cid = ord.logistics_data?.collaborator_id;
            if (!cid) continue;
            const fee = Math.max(0, Math.round(Number(ord.delivery_fee) || 0));
            const crateDep = Math.max(0, Math.round(Number(ord.logistics_data?.crates_deposit_cop) || 0));
            if (fee > 0 && (seenOrderIds.has(String(ord.id)) || cid)) {
                const t = ensure(cid);
                t.webStore += fee;
                t.total += fee;
            }
            if (crateDep > 0) {
                const t = ensure(cid);
                t.crates += crateDep;
                t.total += crateDep;
                crates.push({ order_id: ord.id, collaborator_id: cid, amount_cop: crateDep });
            }
        }
        for (const s of segundas) {
            const t = ensure(s.collaborator_id);
            const amt = Math.round(Number(s.total_cop) || 0);
            t.segundas += amt;
            t.total += amt;
        }
        for (const r of rnc) {
            if (!r.collaborator_id) continue;
            const t = ensure(r.collaborator_id);
            const amt = Math.round(Number(r.approved_amount_cop ?? r.original_amount_cop) || 0);
            t.rnc += amt;
            t.total += amt;
        }
        for (const l of loanInstallments as any[]) {
            const ln = Array.isArray(l.hr_loans) ? l.hr_loans[0] : l.hr_loans;
            if (!ln?.collaborator_id) continue;
            const t = ensure(ln.collaborator_id);
            const amt = Math.round(Number(l.total_installment_cop) || 0);
            t.loans += amt;
            t.total += amt;
        }
        for (const n of novelties as any[]) {
            if (!n?.collaborator_id) continue;
            const t = ensure(n.collaborator_id);
            const amt = Math.round(Number(n.amount_cop) || 0);
            if (amt <= 0) continue;
            if (n.novelty_type === 'payroll_advance') t.advances += amt;
            else if (n.novelty_type === 'inventory_shortage_deduction') t.inventoryShortage += amt;
            else if (n.novelty_type === 'route_shortage_deduction') t.routeShortage += amt;
            else t.otherDeductions += amt;
            t.total += amt;
        }

        return NextResponse.json({
            success: true,
            range: { startDate, endDate },
            webStoreColN,
            segundas,
            rnc,
            crates,
            loanInstallments,
            novelties,
            unassignedLegacyCount: legacyRes.count || 0,
            totalsByCollaborator,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/payroll-deductions', { module: 'hr/payroll-deductions' });
    }
}
