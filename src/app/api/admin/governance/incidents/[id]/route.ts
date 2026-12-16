import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';

export const dynamic = 'force-dynamic';

export async function PATCH(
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
                { error: 'Solo el responsable de Gobernanza puede actualizar el estado de alertas.' },
                { status: 403 }
            );
        }

        const { id } = await context.params;
        const body = await req.json();
        const nextStatus = body?.status;
        const applyToGroup = body?.applyToGroup !== false;

        if (!['open', 'acknowledged', 'resolved'].includes(nextStatus)) {
            return NextResponse.json({ error: 'Estado de alerta inválido.' }, { status: 400 });
        }

        const { data: targetRow, error: findErr } = await supabaseAdmin
            .from('system_telemetry_errors')
            .select('id, metadata')
            .eq('id', id)
            .maybeSingle();

        if (findErr || !targetRow) {
            return NextResponse.json({ error: 'Alerta no encontrada.' }, { status: 404 });
        }

        const updatePayload: Record<string, any> = {
            status: nextStatus,
            resolved_at: nextStatus === 'resolved' ? new Date().toISOString() : null,
            resolved_by: nextStatus === 'resolved' ? actor.userId : null,
        };

        const fingerprint = targetRow?.metadata?.fingerprint;
        if (applyToGroup && fingerprint) {
            const { error: updGroupErr } = await supabaseAdmin
                .from('system_telemetry_errors')
                .update(updatePayload)
                .eq('metadata->>fingerprint', String(fingerprint));
            if (updGroupErr) throw updGroupErr;
        } else {
            const { error: updOneErr } = await supabaseAdmin
                .from('system_telemetry_errors')
                .update(updatePayload)
                .eq('id', id);
            if (updOneErr) throw updOneErr;
        }

        const traceCode = targetRow?.metadata?.traceCode || `GF-${id.replace(/-/g, '').slice(0, 4).toUpperCase()}`;
        await insertAuditLogSafe(supabaseAdmin, {
            action: nextStatus === 'resolved' ? 'SYSTEM_INCIDENT_RESOLVED' : 'SYSTEM_INCIDENT_ACKNOWLEDGED',
            module: 'GOVERNANCE',
            collaboratorName: actor.actorName,
            collaboratorId: actor.userId,
            details: {
                incident_id: id,
                target_summary: `Código de caso: ${traceCode}`,
                status: nextStatus,
            },
        });

        return NextResponse.json({ success: true, status: nextStatus });
    } catch (err: any) {
        console.error('[Governance Incident PATCH] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error actualizando la alerta.' },
            { status: 500 }
        );
    }
}
