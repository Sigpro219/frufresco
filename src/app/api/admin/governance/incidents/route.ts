import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { classifyTelemetryIncident } from '@/lib/audit/governanceEngine';

export const dynamic = 'force-dynamic';

export interface GroupedIncidentItem {
    id: string;
    fingerprint: string;
    traceCode: string;
    status: 'open' | 'acknowledged' | 'resolved';
    severity: string;
    category: 'user_data' | 'external_service' | 'system_bug';
    categoryLabel: string;
    humanTitle: string;
    humanExplanation: string;
    suggestedAction: string;
    moduleLabel: string;
    occurrences: number;
    lastSeenAt: string;
    firstSeenAt: string;
    resolvedAt: string | null;
}

const MODULE_ES: Record<string, string> = {
    orders: 'Pedidos y Despacho',
    commercial: 'Comercial y Acuerdos',
    billing: 'Facturación y Cartera',
    inventory: 'Inventario y Bodega',
    procurement: 'Compras y Proveedores',
    transport: 'Transporte y Rutas',
    pqrs: 'Devoluciones y PQR',
    clients: 'Clientes',
    products: 'Catálogo',
    ai: 'Asistente e IA',
};

export async function GET(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canViewAudit) {
            return NextResponse.json(
                { error: 'No tienes permiso para consultar alertas del sistema.' },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const includeResolved = searchParams.get('includeResolved') === 'true';

        let query = supabaseAdmin
            .from('system_telemetry_errors')
            .select('id, created_at, source, severity, module, route, error_message, status, resolved_at, metadata')
            .order('created_at', { ascending: false })
            .limit(400);

        if (!includeResolved) {
            query = query.neq('status', 'resolved');
        }

        const { data, error } = await query;
        if (error) {
            // Fallback query without status column if SQL migration hasn't been applied yet
            if (String(error.message || '').includes('status') || error.code === '42703') {
                const legacyRes = await supabaseAdmin
                    .from('system_telemetry_errors')
                    .select('id, created_at, source, severity, module, route, error_message, metadata')
                    .order('created_at', { ascending: false })
                    .limit(400);
                if (legacyRes.error) {
                    return NextResponse.json({
                        incidents: [],
                        canManageGovernance: actor.canManageGovernance,
                        migrationPending: true,
                    });
                }
                // Process legacy rows as open
                const groups = new Map<string, GroupedIncidentItem>();
                for (const row of legacyRes.data || []) {
                    const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {};
                    const fingerprint = String(meta.fingerprint || `${row.module || 'general'}|${row.route || ''}|${row.error_message || ''}`);
                    const traceCode = String(meta.traceCode || '').trim() || `GF-${String(row.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`;
                    if (!groups.has(fingerprint)) {
                        const classified = classifyTelemetryIncident(row);
                        const modRaw = String(row.module || 'general').toLowerCase();
                        groups.set(fingerprint, {
                            id: String(row.id),
                            fingerprint,
                            traceCode,
                            status: 'open',
                            severity: String(row.severity || 'error'),
                            category: classified.category,
                            categoryLabel: classified.categoryLabel,
                            humanTitle: classified.humanTitle,
                            humanExplanation: classified.humanExplanation,
                            suggestedAction: classified.suggestedAction,
                            moduleLabel: MODULE_ES[modRaw] || (row.module ? String(row.module) : 'Operación General'),
                            occurrences: 1,
                            lastSeenAt: String(row.created_at),
                            firstSeenAt: String(row.created_at),
                            resolvedAt: null,
                        });
                    } else {
                        groups.get(fingerprint)!.occurrences += 1;
                    }
                }
                return NextResponse.json({
                    incidents: Array.from(groups.values()),
                    canManageGovernance: actor.canManageGovernance,
                    migrationPending: true,
                });
            }
            throw error;
        }

        const groups = new Map<string, GroupedIncidentItem>();

        for (const row of data || []) {
            const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {};
            const fingerprint = String(
                meta.fingerprint ||
                    `${row.module || 'general'}|${row.route || ''}|${row.error_message || ''}`
            );

            const traceCodeRaw = String(meta.traceCode || '').trim();
            const traceCode =
                traceCodeRaw ||
                `GF-${String(row.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`;

            const existing = groups.get(fingerprint);
            if (!existing) {
                const classified = classifyTelemetryIncident(row);
                const modRaw = String(row.module || 'general').toLowerCase();
                groups.set(fingerprint, {
                    id: String(row.id),
                    fingerprint,
                    traceCode,
                    status: (row.status || 'open') as 'open' | 'acknowledged' | 'resolved',
                    severity: String(row.severity || 'error'),
                    category: classified.category,
                    categoryLabel: classified.categoryLabel,
                    humanTitle: classified.humanTitle,
                    humanExplanation: classified.humanExplanation,
                    suggestedAction: classified.suggestedAction,
                    moduleLabel: MODULE_ES[modRaw] || (row.module ? String(row.module) : 'Operación General'),
                    occurrences: 1,
                    lastSeenAt: String(row.created_at),
                    firstSeenAt: String(row.created_at),
                    resolvedAt: row.resolved_at || null,
                });
            } else {
                existing.occurrences += 1;
                if (new Date(row.created_at) < new Date(existing.firstSeenAt)) {
                    existing.firstSeenAt = String(row.created_at);
                }
                if (existing.status === 'resolved' && row.status !== 'resolved') {
                    existing.status = row.status;
                }
            }
        }

        return NextResponse.json({
            incidents: Array.from(groups.values()),
            canManageGovernance: actor.canManageGovernance,
        });
    } catch (err: any) {
        console.error('[Governance Incidents API] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error consultando las alertas del sistema.' },
            { status: 500 }
        );
    }
}
