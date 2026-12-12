import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { INVENTORY_MOVEMENT_SUBTYPES } from '@/lib/constants';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import {
  computePartialRefundAmount,
  EVIDENCE_AND_RCA_REQUIRED_ACTIONS,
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
    const isSandbox = Boolean(body?.isSandbox);
    const refPrefix = isSandbox ? 'sandbox_' : '';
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

    const resolvedEvidenceUrl =
      (typeof body?.evidenceUrl === 'string' && body.evidenceUrl.trim()) ||
      (typeof current.evidence_url === 'string' && current.evidence_url.trim()) ||
      null;
    const resolvedRcaL1 =
      (typeof body?.rcaCategoryL1 === 'string' && body.rcaCategoryL1.trim()) ||
      (typeof current.rca_category_l1 === 'string' && current.rca_category_l1.trim()) ||
      null;
    const resolvedRcaL2 =
      (typeof body?.rcaCategoryL2 === 'string' && body.rcaCategoryL2.trim()) ||
      (typeof current.rca_category_l2 === 'string' && current.rca_category_l2.trim()) ||
      null;
    const resolvedResponsible =
      (typeof body?.imputedResponsible === 'string' && body.imputedResponsible.trim()) ||
      (typeof current.imputed_responsible === 'string' && current.imputed_responsible.trim()) ||
      null;

    // SPEC §8.3 Regla 5 & §9.4.3: Foto obligatoria + RCA L1 + Imputado en cierres con pérdida o tercero
    if (EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes(action)) {
      if (!resolvedEvidenceUrl) {
        return NextResponse.json(
          { error: 'Evidencia fotográfica obligatoria para cerrar con merma, basura, donación o devolución a proveedor.' },
          { status: 400 }
        );
      }
      if (!resolvedRcaL1 || !resolvedResponsible) {
        return NextResponse.json(
          { error: 'Se requiere Macrocausa RCA (L1) y Responsable Imputado para cerrar este caso.' },
          { status: 400 }
        );
      }
    }

    const outcome = resolveTransitionOutcome(action, toStage);
    const nowIso = new Date().toISOString();

    // Bloqueo optimista contra doble transición/cierre concurrente
    const { data: updated, error: updErr } = await admin
      .from('red_box_items')
      .update({
        current_stage: outcome.currentStage,
        status: outcome.status,
        current_owner_id: auth.userId,
        evidence_url: resolvedEvidenceUrl,
        rca_category_l1: resolvedRcaL1,
        rca_category_l2: resolvedRcaL2,
        imputed_responsible: resolvedResponsible,
        updated_at: nowIso,
        ...(outcome.isClosed ? { closed_at: nowIso } : {}),
      })
      .eq('id', redBoxId)
      .eq('status', 'open_quarantine')
      .eq('current_stage', currentStage)
      .select('*')
      .maybeSingle();

    if (updErr) {
      return NextResponse.json({ error: updErr.message || 'Error actualizando Caja Roja.' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json(
        { error: 'Conflicto de concurrencia: el caso ya fue modificado o cerrado por otro usuario.' },
        { status: 409 }
      );
    }

    const { error: transErr } = await admin.from('red_box_transitions').insert({
      red_box_id: redBoxId,
      from_stage: currentStage,
      to_stage: outcome.currentStage,
      action,
      actor_id: auth.userId,
      notes,
    });
    if (transErr) {
      return NextResponse.json(
        { error: `Transición aplicada pero falló bitácora red_box_transitions: ${transErr.message}` },
        { status: 500 }
      );
    }

    // Kardex Opción A (solo si la cuarentena fue aplicada previamente sobre available -> in_process)
    const targetProductId = String(current.root_product_id || current.product_id || '').trim();
    const targetRootQty = Number(current.root_quantity ?? current.quantity ?? 0);

    if (current.quarantine_applied && current.warehouse_id && targetProductId && targetRootQty > 0) {
      if (action === 'cleared_ok' || action === 'voided') {
        const { error: movErr } = await admin.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: current.warehouse_id,
          type: 'transfer',
          reference_type: `${refPrefix}${action === 'voided' ? 'red_box_voided' : 'red_box_cleared'}`,
          reference_id: redBoxId,
          status_from: 'in_process',
          status_to: 'available',
          quantity: targetRootQty,
          notes: `${action === 'voided' ? 'Anulación' : 'Liberación'} Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
        });
        if (movErr) {
          return NextResponse.json({ error: `Error Kardex (${action}): ${movErr.message}` }, { status: 500 });
        }
      } else if (action === 'scrapped_merma' || action === 'replacement_triggered') {
        const { error: movErr } = await admin.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: current.warehouse_id,
          type: 'exit',
          reference_type: `${refPrefix}${INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE}`,
          reference_id: redBoxId,
          status_from: 'in_process',
          status_to: null,
          quantity: -targetRootQty,
          evidence_url: resolvedEvidenceUrl,
          notes: `Baja/Avería Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
        });
        if (movErr) {
          return NextResponse.json({ error: `Error Kardex (${action}): ${movErr.message}` }, { status: 500 });
        }
      } else if (action === 'scrapped_cleaning') {
        const { error: movErr } = await admin.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: current.warehouse_id,
          type: 'exit',
          reference_type: `${refPrefix}${INVENTORY_MOVEMENT_SUBTYPES.WASTE_CLEANING}`,
          reference_id: redBoxId,
          status_from: 'in_process',
          status_to: null,
          quantity: -targetRootQty,
          evidence_url: resolvedEvidenceUrl,
          notes: `Basura/Descapote Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
        });
        if (movErr) {
          return NextResponse.json({ error: `Error Kardex (scrapped_cleaning): ${movErr.message}` }, { status: 500 });
        }
      } else if (action === 'donated') {
        const { error: movErr } = await admin.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: current.warehouse_id,
          type: 'exit',
          reference_type: `${refPrefix}${INVENTORY_MOVEMENT_SUBTYPES.FOOD_BANK}`,
          reference_id: redBoxId,
          status_from: 'in_process',
          status_to: null,
          quantity: -targetRootQty,
          evidence_url: resolvedEvidenceUrl,
          notes: `Donación Banco de Alimentos Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
        });
        if (movErr) {
          return NextResponse.json({ error: `Error Kardex (donated): ${movErr.message}` }, { status: 500 });
        }
      } else if (action === 'returned_provider') {
        const { error: movErr } = await admin.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: current.warehouse_id,
          type: 'exit',
          reference_type: `${refPrefix}${INVENTORY_MOVEMENT_SUBTYPES.PURCHASE_RETURN_DISCOUNT}`,
          reference_id: redBoxId,
          status_from: 'in_process',
          status_to: null,
          quantity: -targetRootQty,
          evidence_url: resolvedEvidenceUrl,
          notes: `Devolución a Proveedor Caja Roja ${current.red_box_code}${notes ? `: ${notes}` : ''}`,
        });
        if (movErr) {
          return NextResponse.json({ error: `Error Kardex (returned_provider): ${movErr.message}` }, { status: 500 });
        }
      }
    }

    // Registrar novedad en provider_novelties si se devuelve a proveedor con purchase_id
    if (action === 'returned_provider' && current.purchase_id) {
      const { data: purchaseRow } = await admin
        .from('purchases')
        .select('task_id, unit_cost, total_cost, quantity')
        .eq('id', current.purchase_id)
        .maybeSingle();

      const retQty = Number(current.quantity || 0);
      const { unitCost, refundAmount } = computePartialRefundAmount({
        returnedQty: retQty,
        purchaseUnitCost: purchaseRow?.unit_cost,
        purchaseTotalCost: purchaseRow?.total_cost,
        purchaseQuantity: purchaseRow?.quantity,
      });

      const { error: novErr } = await admin.from('provider_novelties').insert({
        task_id: purchaseRow?.task_id || null,
        purchase_id: current.purchase_id,
        provider_id: current.provider_id || null,
        product_id: current.product_id,
        red_box_id: redBoxId,
        novelty_type: 'rejection',
        quantity: retQty,
        unit: current.unit || 'Kg',
        unit_cost: unitCost,
        refund_amount: refundAmount,
        settlement_status: 'pending',
        reason: resolvedRcaL2 || resolvedRcaL1 || current.reason || 'calidad_fuera_estandar',
        description: notes || `Caja Roja ${current.red_box_code}`,
        evidence_url: resolvedEvidenceUrl,
      });
      if (novErr) {
        return NextResponse.json(
          { error: `Caja Roja cerrada pero falló registro en provider_novelties: ${novErr.message}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({ ok: true, item: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error en transición de Caja Roja' },
      { status: 500 }
    );
  }
}
