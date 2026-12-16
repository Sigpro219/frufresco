import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';

export const dynamic = 'force-dynamic';

function getSupabaseAdmin() {
    const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
    const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL || '');
    const supabaseServiceKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    if (!supabaseUrl || !supabaseServiceKey) {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY no configurada en el servidor');
    }
    return createClient(supabaseUrl, supabaseServiceKey);
}

interface IncomingAuditEvent {
    action: string;
    module: string;
    details?: Record<string, any>;
}

export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            const denied = auth as { ok: false; status: 401 | 403; error: string };
            return NextResponse.json({ error: denied.error }, { status: denied.status });
        }

        const body = await req.json();

        // Support both batch { events: [...] } and single { action, module, details }
        const rawEvents: IncomingAuditEvent[] = Array.isArray(body?.events)
            ? body.events
            : body?.action && body?.module
            ? [{ action: body.action, module: body.module, details: body.details }]
            : [];

        if (rawEvents.length === 0) {
            return NextResponse.json(
                { error: 'Se requiere action y module o un arreglo events válido' },
                { status: 400 }
            );
        }

        if (rawEvents.length > 200) {
            return NextResponse.json(
                { error: 'Máximo 200 eventos por lote' },
                { status: 400 }
            );
        }

        const inserted: any[] = [];
        for (const ev of rawEvents) {
            if (!ev?.action || !ev?.module) continue;
            const { data, error } = await insertAuditLogSafe(supabaseAdmin, {
                action: String(ev.action),
                module: String(ev.module),
                // Always derive actor from verified Bearer token (prevent spoofing)
                collaboratorName: auth.actorName,
                collaboratorId: auth.userId,
                details: ev.details && typeof ev.details === 'object' ? ev.details : {},
            });

            if (error) {
                console.error('[Audit API] Error inserting audit log:', error);
                return NextResponse.json({ error: error.message }, { status: 500 });
            }
            if (data?.[0]) inserted.push(data[0]);
        }

        return NextResponse.json({
            success: true,
            count: inserted.length,
            log: inserted[0] || null,
        });
    } catch (err: any) {
        console.error('[Audit API] Exception:', err);
        return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
    }
}
