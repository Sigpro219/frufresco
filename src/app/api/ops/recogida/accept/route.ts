import { NextResponse } from 'next/server';
import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export async function POST(request: Request) {
  try {
    const auth = await verifySessionAndRole(request);
    if (!auth.authorized || !auth.user?.id) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: 401 });
    }

    const body = await request.json();
    const dispatchId = String(body?.dispatchId || '').trim();
    if (!dispatchId) {
      return NextResponse.json({ error: 'dispatchId requerido.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: dispatch, error: fetchErr } = await admin
      .from('pickup_dispatches')
      .select('*')
      .eq('id', dispatchId)
      .maybeSingle();

    if (fetchErr || !dispatch) {
      return NextResponse.json({ error: 'Despacho no encontrado.' }, { status: 404 });
    }

    if (dispatch.assigned_to !== auth.user.id) {
      return NextResponse.json({ error: 'Este despacho fue asignado a otro operador.' }, { status: 403 });
    }

    if (dispatch.status !== 'assigned') {
      return NextResponse.json({ ok: true, dispatch });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updErr } = await admin
      .from('pickup_dispatches')
      .update({
        status: 'accepted',
        accepted_at: nowIso,
      })
      .eq('id', dispatchId)
      .eq('assigned_to', auth.user.id)
      .eq('status', 'assigned')
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: updErr?.message || 'Error aceptando despacho.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, dispatch: updated });
  } catch (err: unknown) {
    return captureApiFailure(err, '/api/ops/recogida/accept', { module: 'recogida' });
  }
}
