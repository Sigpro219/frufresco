import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { parsePayrollMovementAmountCop } from '@/lib/hr/payrollEngine';
import { getBogotaDateString } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PatchLegacySchema = z.object({
    movementIds: z.array(z.string().uuid()).min(1),
    collaboratorId: z.string().uuid(),
    payrollAmountCop: z.number().nonnegative().optional(),
    includeInNextPayroll: z.boolean().optional(),
});

function extractEmployeeLabel(notes?: string | null): string {
    const raw = String(notes || '');
    const m = raw.match(/Empleado:\s*([^|\n]+)/i);
    if (m && m[1]?.trim()) return m[1].trim();
    return raw.slice(0, 60).trim() || 'Sin nombre';
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { data: rows, error } = await supabaseAdmin
            .from('inventory_movements')
            .select('id, product_id, quantity, notes, payroll_amount_cop, created_at, products(name, accounting_id)')
            .eq('reference_type', 'employee_sale')
            .is('collaborator_id', null)
            .order('created_at', { ascending: false })
            .limit(300);

        if (error) {
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        const groupsMap = new Map<string, {
            rawLabel: string;
            count: number;
            estimatedTotalCop: number;
            movementIds: string[];
            sampleDate: string;
        }>();

        for (const r of (rows || []) as any[]) {
            if (String(r.notes || '').startsWith('[SIMULACIÓN]')) continue;
            const label = extractEmployeeLabel(r.notes);
            const key = label.toLowerCase();
            const existing = groupsMap.get(key) || {
                rawLabel: label,
                count: 0,
                estimatedTotalCop: 0,
                movementIds: [],
                sampleDate: r.created_at ? getBogotaDateString(r.created_at) : '',
            };
            existing.count += 1;
            existing.estimatedTotalCop += parsePayrollMovementAmountCop(r);
            existing.movementIds.push(r.id);
            groupsMap.set(key, existing);
        }

        const groups = Array.from(groupsMap.values()).sort((a, b) => b.count - a.count);
        return NextResponse.json({
            success: true,
            totalUnassigned: groups.reduce((s, g) => s + g.count, 0),
            groups,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/legacy-movements', {
            module: 'hr/day-zero/legacy-movements',
        });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const body = await req.json();
        const parsed = PatchLegacySchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
        }

        const { movementIds, collaboratorId, payrollAmountCop, includeInNextPayroll } = parsed.data;

        const { data: collab } = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name')
            .eq('id', collaboratorId)
            .maybeSingle();

        if (!collab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }

        const updateFields: Record<string, unknown> = {
            collaborator_id: collaboratorId,
        };
        if (typeof payrollAmountCop === 'number') {
            updateFields.payroll_amount_cop = Math.round(payrollAmountCop);
        }
        if (typeof includeInNextPayroll === 'boolean') {
            updateFields.payroll_include_pre_cutover = includeInNextPayroll;
        }

        // Jamás altera quantity, product_id ni created_at
        const { data: updated, error: updErr } = await supabaseAdmin
            .from('inventory_movements')
            .update(updateFields)
            .in('id', movementIds)
            .eq('reference_type', 'employee_sale')
            .is('collaborator_id', null)
            .select('id');

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_DAY_ZERO_LEGACY_NORMALIZED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: collaboratorId,
                normalized_count: updated?.length || 0,
                include_in_next_payroll: Boolean(includeInNextPayroll),
            },
        });

        return NextResponse.json({ success: true, updatedCount: updated?.length || 0 });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/legacy-movements', {
            module: 'hr/day-zero/legacy-movements',
        });
    }
}
