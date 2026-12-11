import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase';
import { estimatePurchaseWeightKg } from '@/lib/ops/recogidaWaveEngine';
import { mergePostponedNotes } from '@/lib/ops/recogidaHelpers';
import { sendPickupDispatchPush, verifyRecogidaDispatcher } from '@/lib/ops/recogidaPush';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export async function POST(request: Request) {
  try {
    const auth = await verifyRecogidaDispatcher(request);
    if (!auth.authorized || !auth.userId) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
    }

    const body = await request.json();
    const purchaseIds = Array.isArray(body?.purchaseIds)
      ? body.purchaseIds.map((id: unknown) => String(id).trim()).filter(Boolean)
      : [];
    const targetUserId = String(body?.targetUserId || '').trim();
    const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

    if (purchaseIds.length === 0 || !targetUserId) {
      return NextResponse.json(
        { error: 'Se requieren purchaseIds y targetUserId válidos.' },
        { status: 400 }
      );
    }

    const admin = createAdminClient();

    const { data: availablePurchases, error: fetchErr } = await admin
      .from('purchases')
      .select('id, quantity, picked_up_quantity, purchase_unit, status, pickup_dispatch_id, notes, product:products(weight_kg)')
      .in('id', purchaseIds)
      .eq('status', 'pending_pickup')
      .is('pickup_dispatch_id', null)
      .is('voided_at', null);

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
    }

    if (!availablePurchases || availablePurchases.length === 0) {
      return NextResponse.json(
        { error: 'Las compras seleccionadas ya fueron asignadas o no están pendientes.' },
        { status: 409 }
      );
    }

    const validIds = availablePurchases.map((p) => p.id);
    const totalEstimatedKg =
      Math.round(
        availablePurchases.reduce((acc, p) => {
          const prod = Array.isArray(p.product) ? p.product[0] : p.product;
          return acc + estimatePurchaseWeightKg({ ...p, product: prod || null }, false);
        }, 0) * 10
      ) / 10;
    const itemCount = availablePurchases.length;
    const dispatchCode = `REC-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const tripId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const { data: dispatch, error: insErr } = await admin
      .from('pickup_dispatches')
      .insert({
        dispatch_code: dispatchCode,
        status: 'assigned',
        assigned_by: auth.userId,
        assigned_to: targetUserId,
        total_estimated_kg: totalEstimatedKg,
        item_count: itemCount,
        notes,
        assigned_at: nowIso,
      })
      .select('*')
      .single();

    if (insErr || !dispatch) {
      return NextResponse.json(
        { error: insErr?.message || 'Error creando despacho.' },
        { status: 500 }
      );
    }

    const { error: updErr } = await admin
      .from('purchases')
      .update({
        pickup_dispatch_id: dispatch.id,
        pickup_trip_id: tripId,
        pickup_claimed_by: targetUserId,
        pickup_claimed_at: nowIso,
      })
      .in('id', validIds)
      .eq('status', 'pending_pickup')
      .is('pickup_dispatch_id', null);

    if (updErr) {
      await admin.from('pickup_dispatches').delete().eq('id', dispatch.id);
      return NextResponse.json({ error: updErr.message }, { status: 500 });
    }

    // Limpiar metadata de posposición previa si alguna compra había sido pospuesta
    for (const row of availablePurchases) {
      const cleanedNotes = mergePostponedNotes(row.notes, null);
      if (cleanedNotes !== (row.notes ?? null)) {
        await admin.from('purchases').update({ notes: cleanedNotes }).eq('id', row.id);
      }
    }

    const pushResult = await sendPickupDispatchPush({
      targetUserId,
      dispatchId: dispatch.id,
      dispatchCode: dispatch.dispatch_code,
      totalKg: totalEstimatedKg,
      itemCount,
    });

    return NextResponse.json({
      ok: true,
      dispatch,
      assignedPurchaseIds: validIds,
      push: pushResult,
    });
  } catch (err: unknown) {
    return captureApiFailure(err, '/api/ops/recogida/assign', { module: 'recogida' });
  }
}
