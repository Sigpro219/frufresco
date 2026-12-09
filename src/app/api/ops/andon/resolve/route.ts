import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyOpsAndonAccess } from '@/lib/ops/opsPush';

export async function POST(request: Request) {
    const access = await verifyOpsAndonAccess(request);
    if (!access.authorized) {
        return NextResponse.json(
            { error: access.error || 'No autorizado' },
            { status: access.status || 403 }
        );
    }

    try {
        const body = await request.json();
        const alertId = String(body?.alertId || '').trim();
        if (!alertId) {
            return NextResponse.json({ error: 'alertId es obligatorio.' }, { status: 400 });
        }

        const admin = createAdminClient();
        const { data: row, error: fetchErr } = await admin
            .from('ops_andon_alerts')
            .select('id, is_manual, status')
            .eq('id', alertId)
            .maybeSingle();

        if (fetchErr) {
            return NextResponse.json({ error: fetchErr.message }, { status: 500 });
        }
        if (!row) {
            return NextResponse.json({ error: 'Alerta no encontrada.' }, { status: 404 });
        }

        const nowIso = new Date().toISOString();
        if (row.is_manual) {
            const { error: updErr } = await admin
                .from('ops_andon_alerts')
                .update({ status: 'resolved', resolved_at: nowIso, updated_at: nowIso })
                .eq('id', alertId);
            if (updErr) {
                return NextResponse.json({ error: updErr.message }, { status: 500 });
            }
            return NextResponse.json({ ok: true, alertId, mode: 'resolved' });
        }

        // Automática con bloqueo físico aún vigente: silencio/ack por 10 min
        const { error: snoozeErr } = await admin
            .from('ops_andon_alerts')
            .update({ last_notified_at: nowIso, updated_at: nowIso })
            .eq('id', alertId);
        if (snoozeErr) {
            return NextResponse.json({ error: snoozeErr.message }, { status: 500 });
        }

        return NextResponse.json({ ok: true, alertId, mode: 'snoozed' });
    } catch (err: unknown) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Error resolviendo alerta Andon' },
            { status: 500 }
        );
    }
}
