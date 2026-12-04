import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import {
  isValidRedBoxTransition,
  RedBoxStage,
  resolveTransitionOutcome,
  TransitionRedBoxInput,
} from '@/lib/ops/redBoxEngine';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await verifyRedBoxStaff(request);
    if (!auth.authorized || !auth.userId) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const { id } = await context.params;
    const redBoxId = String(id || '').trim();
    if (!redBoxId) {
      return NextResponse.json({ error: 'ID de Caja Roja requerido.' }, { status: 400 });
    }

    const body = (await request.json()) as TransitionRedBoxInput;
    const toStage = body?.toStage;
    const action = body?.action;
    const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

    if (!toStage || !action) {
      return NextResponse.json({ error: 'toStage y action son requeridos.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: current, error: fetchErr } = await admin
      .from('red_box_items')
      .select('*')
      .eq('id', redBoxId)
      .maybeSingle();

    if (fetchErr || !current) {
      return NextResponse.json({ error: 'Registro de Caja Roja no encontrado.' }, { status: 404 });
    }

    const currentStage = current.current_stage as RedBoxStage;
    if (!isValidRedBoxTransition({ currentStage, toStage, action })) {
      return NextResponse.json(
        { error: `Transición inválida (${action}: ${currentStage} -> ${toStage}).` },
        { status: 400 }
      );
    }

    const outcome = resolveTransitionOutcome(action, toStage);
    const nowIso = new Date().toISOString();

    const { data: updated, error: updErr } = await admin
      .from('red_box_items')
      .update({
        current_stage: outcome.currentStage,
        status: outcome.status,
        current_owner_id: auth.userId,
        updated_at: nowIso,
        ...(outcome.isClosed ? { closed_at: nowIso } : {}),
      })
      .eq('id', redBoxId)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { error: updErr?.message || 'Error actualizando Caja Roja.' },
        { status: 500 }
      );
    }

    await admin.from('red_box_transitions').insert({
      red_box_id: redBoxId,
      from_stage: currentStage,
      to_stage: outcome.currentStage,
      action,
      actor_id: auth.userId,
      notes,
    });

    // Reingreso de inventario si fue liberado OK tras cuarentena
    if (action === 'cleared_ok' && current.quarantine_applied && current.warehouse_id) {
      const qty = Number(current.quantity || 0);
      if (qty > 0) {
        const { error: rpcErr } = await admin.rpc('adjust_inventory_stock_atomic', {
          p_product_id: current.product_id,
          p_warehouse_id: current.warehouse_id,
          p_delta: qty,
        });
        if (!rpcErr) {
          await admin.from('inventory_movements').insert({
            product_id: current.product_id,
            warehouse_id: current.warehouse_id,
            type: 'entry',
            reference_type: 'red_box_cleared',
            reference_id: redBoxId,
            status_to: 'available',
            quantity: qty,
            notes: `Liberación Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
          });
        }
      }
    }

    // Registrar novedad en provider_novelties si Compras devuelve a proveedor con purchase_id
    if (action === 'returned_provider' && current.purchase_id) {
      await admin.from('provider_novelties').insert({
        purchase_id: current.purchase_id,
        provider_id: current.provider_id || null,
        product_id: current.product_id,
        novelty_type: 'rejection',
        quantity: Number(current.quantity || 0),
        unit: current.unit || 'Kg',
        reason: current.reason || 'calidad_fuera_estandar',
        description: notes || `Caja Roja ${current.red_box_code}`,
      });
    }

    return NextResponse.json({ ok: true, item: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error en transición de Caja Roja' },
      { status: 500 }
    );
  }
}
