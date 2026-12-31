import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const MONETARY_DEDUCTION_NOVELTY_TYPES = new Set([
    'other_deduction',
    'payroll_advance',
    'inventory_shortage_deduction',
    'route_shortage_deduction',
]);

const PostNoveltySchema = z.object({
    collaborator_id: z.string().uuid(),
    novelty_type: z.enum([
        'incapacity_eps',
        'incapacity_arl',
        'paid_leave',
        'unpaid_leave',
        'bereavement_leave',
        'maternity_paternity_leave',
        'unjustified_absence',
        'vacation',
        'salaried_bonus',
        'non_salaried_bonus',
        'other_deduction',
        'payroll_advance',
        'inventory_shortage_deduction',
        'route_shortage_deduction',
    ]),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    days: z.number().min(0).max(30),
    amount_cop: z.number().min(0).default(0),
    continuous_prev_novelty_id: z.string().uuid().nullable().optional(),
    document_id: z.string().uuid().nullable().optional(),
    notes: z.string().max(500).optional(),
});

const PatchNoveltySchema = z.object({
    id: z.string().uuid(),
    status: z.enum(['approved', 'rejected']),
    notes: z.string().max(500).optional(),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { data, error } = await supabaseAdmin
            .from('hr_novelties')
            .select('*, collaborators(id, contact_name, document_id, base_salary)')
            .order('start_date', { ascending: false })
            .limit(300);

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        const rows =
            auth.hrRole === 'assistant'
                ? (data || []).map((n: any) => ({
                      ...n,
                      collaborators: n.collaborators ? { ...n.collaborators, base_salary: null } : n.collaborators,
                  }))
                : data || [];
        return NextResponse.json({ success: true, novelties: rows });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/novelties', { module: 'hr/novelties' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = PostNoveltySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Datos de novedad inválidos.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        if (body.end_date < body.start_date) {
            return NextResponse.json({ success: false, error: 'end_date no puede ser menor que start_date.' }, { status: 400 });
        }
        const isMonetaryDeduction = MONETARY_DEDUCTION_NOVELTY_TYPES.has(body.novelty_type);
        const roundedAmountCop = Math.round(body.amount_cop);
        if (isMonetaryDeduction && roundedAmountCop < 1) {
            return NextResponse.json(
                { success: false, error: 'Las deducciones monetarias requieren un monto entero mayor o igual a $1 COP.' },
                { status: 400 }
            );
        }
        const effectiveDays = isMonetaryDeduction ? 0 : body.days;

        const { data, error } = await supabaseAdmin
            .from('hr_novelties')
            .insert({
                collaborator_id: body.collaborator_id,
                novelty_type: body.novelty_type,
                start_date: body.start_date,
                end_date: body.end_date,
                days: effectiveDays,
                amount_cop: roundedAmountCop,
                continuous_prev_novelty_id: body.continuous_prev_novelty_id ?? null,
                document_id: body.document_id ?? null,
                status: 'pending',
                notes: body.notes ?? null,
                created_by: auth.userId!,
            })
            .select()
            .single();

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'NOVELTY_CREATE',
            module: 'PAYROLL',
            details: {
                novelty_id: data.id,
                target_collaborator_id: body.collaborator_id,
                novelty_type: body.novelty_type,
                days: effectiveDays,
                amount_cop: roundedAmountCop,
            },
        });

        return NextResponse.json({ success: true, novelty: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/novelties', { module: 'hr/novelties' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchNoveltySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        const { data, error } = await supabaseAdmin
            .from('hr_novelties')
            .update({
                status: body.status,
                approved_by: auth.userId!,
                ...(body.notes !== undefined ? { notes: body.notes } : {}),
            })
            .eq('id', body.id)
            .eq('status', 'pending')
            .select()
            .single();

        if (error || !data) {
            return NextResponse.json({ success: false, error: error?.message || 'Novedad no encontrada o ya procesada.' }, { status: 409 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'NOVELTY_DECISION',
            module: 'PAYROLL',
            details: { novelty_id: body.id, status: body.status },
        });

        return NextResponse.json({ success: true, novelty: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/novelties', { module: 'hr/novelties' });
    }
}
