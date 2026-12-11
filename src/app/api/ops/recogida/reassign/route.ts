import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { sendPickupDispatchPush, verifyRecogidaDispatcher } from '@/lib/ops/recogidaPush';
import { canReassignDispatchStatus } from '@/lib/ops/recogidaHelpers';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export async function POST(request: Request) {
  try {
    const auth = await verifyRecogidaDispatcher(request);
    if (!auth.authorized || !auth.userId) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
    }

    const body = await request.json();
    const dispatchId = String(body?.dispatchId || '').trim();
    const targetUserId = String(body?.targetUserId || '').trim();

    if (!dispatchId || !targetUserId) {
      return NextResponse.json(
        { error: 'Se requieren dispatchId y targetUserId válidos.' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: current, error: fetchErr } = await admin
      .from('pickup_dispatches')
      .select('*')
      .eq('id', dispatchId)
      .maybeSingle();

    if (fetchErr || !current) {
      return NextResponse.json({ error: 'Despacho no encontrado.' }, { status: 404 });
    }

    if (!canReassignDispatchStatus(current.status)) {
      return NextResponse.json(
        { error: `Solo se puede reasignar un despacho en estado assigned o accepted (actual: ${current.status}).` },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const prevNotes = String(current.notes || '').trim();
    const reassignTag = `Reasignado desde ${current.status} (${current.assigned_to?.slice(0, 8) || 'N/A'}) a ${targetUserId.slice(0, 8)} @ ${nowIso}`;
    const mergedNotes = prevNotes ? `${prevNotes} | ${reassignTag}` : reassignTag;

    const { data: updated, error: updDispatchErr } = await admin
      .from('pickup_dispatches')
      .update({
        assigned_to: targetUserId,
        assigned_by: auth.userId,
        status: 'assigned',
        accepted_at: null,
        assigned_at: current.assigned_at || nowIso,
        notes: mergedNotes,
      })
      .eq('id', dispatchId)
      .in('status', ['assigned', 'accepted'])
      .select('*')
      .single();

    if (updDispatchErr || !updated) {
      return NextResponse.json(
        { error: updDispatchErr?.message || 'No se pudo reasignar el despacho.' },
        { status: 500 }
      );
    }

    // Actualiza pickup_claimed_by en ítems aún pendientes, preservando pickup_loaded_at / picked_up_quantity ya registrados
    const { error: updPurchasesErr } = await admin
      .from('purchases')
      .update({
        pickup_claimed_by: targetUserId,
        pickup_claimed_at: nowIso,
      })
      .eq('pickup_dispatch_id', dispatchId)
      .eq('status', 'pending_pickup');

    if (updPurchasesErr) {
      return NextResponse.json({ error: updPurchasesErr.message }, { status: 500 });
    }

    const pushResult = await sendPickupDispatchPush({
      targetUserId,
      dispatchId: updated.id,
      dispatchCode: updated.dispatch_code,
      totalKg: Number(updated.total_estimated_kg || 0),
      itemCount: Number(updated.item_count || 0),
    });

    return NextResponse.json({ ok: true, dispatch: updated, push: pushResult });
  } catch (err: unknown) {
    return captureApiFailure(err, '/api/ops/recogida/reassign', { module: 'recogida' });
  }
}
