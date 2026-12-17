import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { fetchAuditLogsSmart, type AuditModuleFilter } from '@/lib/audit/auditOmnibox';
import { translateAuditLogToHuman } from '@/lib/audit/governanceEngine';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canViewAudit) {
            return NextResponse.json(
                { error: 'No tienes permiso para consultar la actividad de operación.' },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const rawQuery = searchParams.get('q') || '';
        const moduleFilter = (searchParams.get('module') || 'all') as AuditModuleFilter;
        const dateRange = searchParams.get('dateRange') || 'week';
        const actionType = searchParams.get('actionType') || 'all';
        const priorityFilter = searchParams.get('priority') || 'all';
        const includeTechnicalNoise = searchParams.get('includeNoise') === 'true';
        const beforeCreatedAt = searchParams.get('before') || null;
        const limit = Math.min(Math.max(Number(searchParams.get('limit') || 50), 10), 100);

        const result = await fetchAuditLogsSmart({
            supabase: supabaseAdmin,
            rawQuery,
            moduleFilter,
            dateRange,
            actionType,
            limit,
            beforeCreatedAt,
            includeTechnicalNoise,
            selectColumns: 'id, created_at, action, module, collaborator_id, collaborator_name, details',
            getExtraTexts: (row) => {
                const tr = translateAuditLogToHuman(row);
                return [
                    tr.shortCode,
                    tr.actionLabel,
                    tr.moduleLabel,
                    tr.entityLabel,
                    tr.narrative,
                    tr.impactSummary,
                ];
            },
        });

        const allEvents = result.logs.map((row) => translateAuditLogToHuman(row));
        const counts = {
            total: allEvents.length,
            action_required: allEvents.filter((ev) => ev.priority === 'action_required').length,
            control_alert: allEvents.filter((ev) => ev.priority === 'control_alert').length,
            normal: allEvents.filter((ev) => ev.priority === 'normal').length,
        };

        const events =
            priorityFilter !== 'all'
                ? allEvents.filter((ev) => ev.priority === priorityFilter)
                : allEvents;

        return NextResponse.json({
            events,
            counts,
            hasMore: result.hasMore,
            canManageGovernance: actor.canManageGovernance,
        });
    } catch (err: any) {
        console.error('[Governance Logs API] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error consultando la actividad de operación.' },
            { status: 500 }
        );
    }
}
