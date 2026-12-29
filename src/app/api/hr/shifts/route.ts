import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { addBogotaDays } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PostShiftSchema = z.discriminatedUnion('action', [
    z.object({
        action: z.literal('assign_shift'),
        collaborator_id: z.string().uuid(),
        shift_id: z.string().uuid(),
        effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        rest_days: z.array(z.number().int().min(0).max(6)).min(1).default([0]),
    }),
    z.object({
        action: z.literal('add_holiday'),
        holiday_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        name: z.string().min(2).max(120),
    }),
]);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const [{ data: shifts }, { data: assignments }, { data: holidays }] = await Promise.all([
            supabaseAdmin.from('hr_shifts').select('*').eq('is_active', true).order('modality', { ascending: true }),
            supabaseAdmin
                .from('hr_shift_assignments')
                .select('*, collaborators(id, contact_name, document_id, role), hr_shifts(id, code, name, modality, start_time, end_time, crosses_midnight)')
                .order('effective_from', { ascending: false })
                .limit(300),
            supabaseAdmin.from('hr_colombia_holidays').select('*').order('holiday_date', { ascending: true }),
        ]);

        return NextResponse.json({
            success: true,
            shifts: shifts || [],
            assignments: assignments || [],
            holidays: holidays || [],
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/shifts', { module: 'hr/shifts' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = PostShiftSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        if (body.action === 'add_holiday') {
            if (auth.hrRole !== 'admin' && auth.hrRole !== 'manager') {
                return NextResponse.json(
                    { success: false, error: 'Solo Jefe TH o Admin puede agregar festivos.' },
                    { status: 403 }
                );
            }
            const { data, error } = await supabaseAdmin
                .from('hr_colombia_holidays')
                .upsert({ holiday_date: body.holiday_date, name: body.name.trim() }, { onConflict: 'holiday_date' })
                .select()
                .single();
            if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
            return NextResponse.json({ success: true, holiday: data });
        }

        // Cerrar asignación abierta anterior con effective_from - 1 día (sin traslape)
        const prevEnd = addBogotaDays(body.effective_from, -1);
        await supabaseAdmin
            .from('hr_shift_assignments')
            .update({ effective_to: prevEnd })
            .eq('collaborator_id', body.collaborator_id)
            .is('effective_to', null)
            .lt('effective_from', body.effective_from);

        const { data: created, error } = await supabaseAdmin
            .from('hr_shift_assignments')
            .insert({
                collaborator_id: body.collaborator_id,
                shift_id: body.shift_id,
                effective_from: body.effective_from,
                effective_to: body.effective_to ?? null,
                rest_days: body.rest_days,
                assigned_by: auth.userId!,
            })
            .select()
            .single();

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'SHIFT_ASSIGN',
            module: 'HR',
            details: {
                assignment_id: created.id,
                target_collaborator_id: body.collaborator_id,
                shift_id: body.shift_id,
                effective_from: body.effective_from,
            },
        });

        return NextResponse.json({ success: true, assignment: created });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/shifts', { module: 'hr/shifts' });
    }
}

const PatchShiftSchema = z.object({
    assignment_id: z.string().uuid(),
    effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    rest_days: z.array(z.number().int().min(0).max(6)).min(1).optional(),
});

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }
        const parsed = PatchShiftSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: 'Payload inválido.', details: parsed.error.issues }, { status: 400 });
        }
        const { assignment_id, effective_to, rest_days } = parsed.data;
        const updateData: Record<string, any> = {};
        if (effective_to !== undefined) updateData.effective_to = effective_to;
        if (rest_days !== undefined) updateData.rest_days = rest_days;

        const { data, error } = await supabaseAdmin
            .from('hr_shift_assignments')
            .update(updateData)
            .eq('id', assignment_id)
            .select()
            .maybeSingle();
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        if (!data) return NextResponse.json({ success: false, error: 'Asignación no encontrada.' }, { status: 404 });
        return NextResponse.json({ success: true, assignment: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/shifts', { module: 'hr/shifts' });
    }
}
