import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';

export const dynamic = 'force-dynamic';

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canManageGovernance) {
            return NextResponse.json(
                { error: 'Solo el perfil de Gobernanza puede aprobar o rechazar permisos especiales.' },
                { status: 403 }
            );
        }

        const { id } = await context.params;
        const body = await req.json();
        const decision = body?.decision === 'reject' ? 'rejected' : 'approved';
        const scopeType: 'single_use' | 'time_window' =
            body?.scope_type === 'time_window' ? 'time_window' : 'single_use';
        const windowMinutes = Math.min(Math.max(Number(body?.window_minutes || 30), 5), 240);
        const reviewNote = body?.review_note ? String(body.review_note).trim() : null;

        const { data: existing, error: findErr } = await supabaseAdmin
            .from('system_exceptions')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (findErr || !existing) {
            return NextResponse.json({ error: 'Solicitud no encontrada.' }, { status: 404 });
        }
        if (existing.status !== 'pending') {
            return NextResponse.json(
                { error: 'Esta solicitud ya fue atendida previamente.' },
                { status: 409 }
            );
        }

        const now = new Date();
        // Always set expires_at NOT NULL when approved: +24h for single_use, +30min (configurable) for time_window
        const expiresAtIso =
            decision === 'approved'
                ? new Date(
                      now.getTime() +
                          (scopeType === 'time_window' ? windowMinutes * 60_000 : 24 * 60 * 60_000)
                  ).toISOString()
                : null;

        const { data: updated, error: updErr } = await supabaseAdmin
            .from('system_exceptions')
            .update({
                status: decision,
                scope_type: scopeType,
                expires_at: expiresAtIso,
                reviewed_by: actor.userId,
                reviewed_by_name: actor.actorName,
                reviewed_at: now.toISOString(),
                review_note: reviewNote,
            })
            .eq('id', id)
            .select()
            .single();

        if (updErr) throw updErr;

        await insertAuditLogSafe(supabaseAdmin, {
            action: decision === 'approved' ? 'SYSTEM_EXCEPTION_APPROVED' : 'SYSTEM_EXCEPTION_REJECTED',
            module: 'GOVERNANCE',
            collaboratorName: actor.actorName,
            collaboratorId: actor.userId,
            details: {
                exception_id: id,
                requester_name: existing.requester_name,
                target_summary: existing.target_summary,
                scope_type: scopeType,
                expires_at: expiresAtIso,
                review_note: reviewNote,
            },
        });

        return NextResponse.json({ success: true, exception: updated });
    } catch (err: any) {
        console.error('[Governance Exception Review POST] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error procesando la decisión del permiso.' },
            { status: 500 }
        );
    }
}
