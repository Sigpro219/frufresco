import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }

        const body = await req.json();
        const ruleCode = String(body?.rule_code || '').trim();
        const targetEntityType = String(body?.target_entity_type || 'agreement').trim();
        const targetEntityId = body?.target_entity_id ? String(body.target_entity_id).trim() : null;
        const targetSummary = String(body?.target_summary || '').trim();
        const reason = String(body?.reason || '').trim();
        const impactSnapshot =
            body?.impact_snapshot && typeof body.impact_snapshot === 'object'
                ? body.impact_snapshot
                : {};

        if (!ruleCode || !targetSummary || reason.length < 5) {
            return NextResponse.json(
                { error: 'Debes indicar la entidad y un motivo claro (mínimo 5 caracteres).' },
                { status: 400 }
            );
        }

        const { data, error } = await supabaseAdmin
            .from('system_exceptions')
            .insert({
                rule_code: ruleCode,
                requester_id: actor.userId,
                requester_name: actor.actorName,
                target_entity_type: targetEntityType,
                target_entity_id: targetEntityId,
                target_summary: targetSummary,
                reason,
                impact_snapshot: impactSnapshot,
                status: 'pending',
                scope_type: 'single_use',
            })
            .select()
            .single();

        if (error) throw error;

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'SYSTEM_EXCEPTION_REQUESTED',
            module: 'GOVERNANCE',
            collaboratorName: actor.actorName,
            collaboratorId: actor.userId,
            details: {
                exception_id: data.id,
                rule_code: ruleCode,
                target_summary: targetSummary,
                reason,
            },
        });

        return NextResponse.json({ success: true, exception: data });
    } catch (err: any) {
        console.error('[Governance Exceptions Request POST] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error registrando la solicitud de permiso especial.' },
            { status: 500 }
        );
    }
}
