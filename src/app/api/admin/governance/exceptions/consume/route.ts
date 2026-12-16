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
        const exceptionId = String(body?.exception_id || '').trim();
        const ruleCode = String(body?.rule_code || '').trim();
        const targetEntityId = body?.target_entity_id ? String(body.target_entity_id).trim() : null;

        if (!exceptionId || !ruleCode) {
            return NextResponse.json(
                { error: 'Falta identificar el permiso especial o la regla.' },
                { status: 400 }
            );
        }

        const { data, error } = await supabaseAdmin.rpc('consume_system_exception', {
            p_exception_id: exceptionId,
            p_actor_id: actor.userId,
            p_rule_code: ruleCode,
            p_target_entity_id: targetEntityId,
        });

        if (error) throw error;

        const row = Array.isArray(data) ? data[0] : data;
        if (!row?.consumed) {
            return NextResponse.json(
                { error: row?.message || 'No se pudo validar el permiso especial.' },
                { status: 403 }
            );
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'SYSTEM_EXCEPTION_CONSUMED',
            module: 'GOVERNANCE',
            collaboratorName: actor.actorName,
            collaboratorId: actor.userId,
            details: {
                exception_id: exceptionId,
                rule_code: ruleCode,
                target_entity_id: targetEntityId,
                scope_type: row.scope_type,
            },
        });

        return NextResponse.json({
            success: true,
            consumed: true,
            scopeType: row.scope_type,
        });
    } catch (err: any) {
        console.error('[Governance Exception Consume POST] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error validando el permiso especial.' },
            { status: 500 }
        );
    }
}
