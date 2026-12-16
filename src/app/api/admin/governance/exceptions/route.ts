import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }

        const { searchParams } = new URL(req.url);
        const statusFilter = searchParams.get('status') || 'all';
        const ruleCode = searchParams.get('rule_code');
        const targetEntityId = searchParams.get('target_entity_id');
        const checkActive = searchParams.get('check_active') === 'true';

        // Fast active-pass lookup for commercial users blocked at cutoff
        if (checkActive && ruleCode) {
            if (actor.canManageGovernance) {
                return NextResponse.json({
                    canBypassDirectly: true,
                    activeException: null,
                    pendingException: null,
                });
            }

            const nowIso = new Date().toISOString();
            const { data: rows, error } = await supabaseAdmin
                .from('system_exceptions')
                .select('*')
                .eq('requester_id', actor.userId)
                .eq('rule_code', ruleCode)
                .in('status', ['approved', 'pending'])
                .order('created_at', { ascending: false })
                .limit(20);

            if (error) throw error;

            const matching = (rows || []).filter((r) => {
                if (!r.target_entity_id || !targetEntityId) return true;
                return String(r.target_entity_id) === String(targetEntityId);
            });

            const activeException =
                matching.find(
                    (r) =>
                        r.status === 'approved' &&
                        (!r.expires_at || new Date(r.expires_at).getTime() > Date.now())
                ) || null;

            const pendingException = matching.find((r) => r.status === 'pending') || null;

            return NextResponse.json({
                canBypassDirectly: false,
                activeException,
                pendingException,
                checkedAt: nowIso,
            });
        }

        let query = supabaseAdmin
            .from('system_exceptions')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(200);

        if (!actor.canManageGovernance) {
            query = query.eq('requester_id', actor.userId);
        }

        if (statusFilter !== 'all') {
            query = query.eq('status', statusFilter);
        }

        const { data, error } = await query;
        if (error) {
            // Friendly fallback if SQL migration hasn't been applied to the active DB yet
            if (String(error.message || '').includes('system_exceptions') || error.code === '42P01') {
                return NextResponse.json({
                    exceptions: [],
                    canManageGovernance: actor.canManageGovernance,
                    migrationPending: true,
                });
            }
            throw error;
        }

        return NextResponse.json({
            exceptions: data || [],
            canManageGovernance: actor.canManageGovernance,
        });
    } catch (err: any) {
        console.error('[Governance Exceptions GET] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error consultando permisos especiales.' },
            { status: 500 }
        );
    }
}
