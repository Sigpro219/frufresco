import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PostOvertimeSchema = z.object({
    collaborator_id: z.string().uuid(),
    work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    overtime_type: z.enum(['HED', 'HEN', 'HEDF', 'HENF', 'RN', 'RDF', 'RNF']),
    minutes: z.number().int().min(1).max(720),
    approval_notes: z.string().max(400).optional(),
});

const PatchOvertimeSchema = z.object({
    id: z.string().uuid(),
    approval_status: z.enum(['approved', 'rejected']),
    approval_notes: z.string().max(400).optional(),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const startDate = searchParams.get('startDate');
        const endDate = searchParams.get('endDate');

        let q = supabaseAdmin
            .from('hr_overtime_records')
            .select('*, collaborators(id, contact_name, document_id, base_salary)')
            .order('work_date', { ascending: false })
            .limit(400);

        if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) q = q.gte('work_date', startDate);
        if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) q = q.lte('work_date', endDate);

        const { data, error } = await q;
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        const approveAuth = await verifyHrPermission(req, supabaseAdmin, 'overtime_approve');
        const rows =
            auth.hrRole === 'assistant'
                ? (data || []).map((r: any) => ({
                      ...r,
                      collaborators: r.collaborators ? { ...r.collaborators, base_salary: null } : r.collaborators,
                  }))
                : data || [];
        return NextResponse.json({
            success: true,
            records: rows,
            canApproveOvertime: Boolean(approveAuth.ok),
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/overtime', { module: 'hr/overtime' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = PostOvertimeSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Datos inválidos.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        const { data, error } = await supabaseAdmin
            .from('hr_overtime_records')
            .insert({
                collaborator_id: body.collaborator_id,
                work_date: body.work_date,
                overtime_type: body.overtime_type,
                minutes: body.minutes,
                approval_status: 'suggested',
                approval_notes: body.approval_notes ?? null,
            })
            .select()
            .single();

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'OVERTIME_SUGGEST',
            module: 'PAYROLL',
            details: {
                overtime_id: data.id,
                target_collaborator_id: body.collaborator_id,
                overtime_type: body.overtime_type,
                minutes: body.minutes,
                work_date: body.work_date,
            },
        });

        return NextResponse.json({ success: true, record: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/overtime', { module: 'hr/overtime' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'overtime_approve');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'Requiere Jefe TH o delegación temporal vigente.' },
                { status: auth.status || 403 }
            );
        }

        const parsed = PatchOvertimeSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const isExceptional = Boolean(auth.isExceptionalOvertimeDelegation);

        const { data, error } = await supabaseAdmin
            .from('hr_overtime_records')
            .update({
                approval_status: body.approval_status,
                approved_by: auth.userId,
                approved_at: new Date().toISOString(),
                is_exceptional_delegation: isExceptional,
                approval_notes: body.approval_notes ?? null,
            })
            .eq('id', body.id)
            .eq('approval_status', 'suggested')
            .is('period_id', null)
            .select()
            .maybeSingle();

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        if (!data) return NextResponse.json({ success: false, error: 'Registro ya procesado o ligado a un periodo.' }, { status: 409 });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: isExceptional ? 'OVERTIME_APPROVE_EXCEPTIONAL' : 'OVERTIME_APPROVE',
            module: 'PAYROLL',
            details: {
                overtime_id: body.id,
                approval_status: body.approval_status,
                is_exceptional_delegation: isExceptional,
                note: isExceptional ? 'Aprobación excepcional' : 'Aprobación estándar Jefe TH',
            },
        });

        return NextResponse.json({ success: true, record: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/overtime', { module: 'hr/overtime' });
    }
}
