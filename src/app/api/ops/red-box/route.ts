import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import {
  CreateRedBoxInput,
  RedBoxOriginStage,
  UPSTREAM_STAGE_MAP,
} from '@/lib/ops/redBoxEngine';

const VALID_ORIGINS: RedBoxOriginStage[] = [
  'transporte',
  'rectificar',
  'alistar',
  'recepcion',
  'inventario',
  'recogida',
];

export async function GET(request: Request) {
  try {
    const auth = await verifyRedBoxStaff(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const { searchParams } = new URL(request.url);
    const stage = searchParams.get('stage');
    const includeClosed = searchParams.get('includeClosed') === 'true';

    const admin = createAdminClient();
    let query = admin
      .from('red_box_items')
      .select(`
        *,
        product:products ( id, name, accounting_id, unit_of_measure, category ),
        transitions:red_box_transitions ( id, from_stage, to_stage, action, actor_id, notes, created_at )
      `)
      .order('created_at', { ascending: false })
      .limit(120);

    if (stage) {
      query = query.eq('current_stage', stage);
    }
    if (!includeClosed) {
      query = query.eq('status', 'open_quarantine');
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ items: data || [] });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error consultando Caja Roja' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyRedBoxStaff(request);
    if (!auth.authorized || !auth.userId) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const body = (await request.json()) as CreateRedBoxInput;
    const productId = String(body?.productId || '').trim();
    const quantity = Number(body?.quantity);
    const unit = String(body?.unit || 'Kg').trim() || 'Kg';
    const originStage = body?.originStage;
    const reason = body?.reason || 'calidad_fuera_estandar';

    if (!productId || !Number.isFinite(quantity) || quantity <= 0 || !VALID_ORIGINS.includes(originStage)) {
      return NextResponse.json(
        { error: 'Datos inválidos: se requiere productId, quantity > 0 y originStage válido.' },
        { status: 400 }
      );
    }

    const allowedTargets = UPSTREAM_STAGE_MAP[originStage];
    const resolvedTargetStage = body?.targetUpstreamStage ?? allowedTargets[0];
    if (!allowedTargets.includes(resolvedTargetStage)) {
      return NextResponse.json(
        { error: `Destino ${resolvedTargetStage} no permitido desde ${originStage}.` },
        { status: 400 }
      );
    }

    const admin = createAdminClient();

    let resolvedWarehouseId = body?.warehouseId ? String(body.warehouseId).trim() : null;
    if (body?.quarantineFromAvailableStock && !resolvedWarehouseId) {
      const { data: mainWh } = await admin
        .from('warehouses')
        .select('id')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      resolvedWarehouseId = mainWh?.id || null;
    }

    // Generar código CR-XXXXXX con reintento ante colisión UNIQUE
    let created: Record<string, unknown> | null = null;
    let lastInsError: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const redBoxCode = `CR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const { data: row, error: insErr } = await admin
        .from('red_box_items')
        .insert({
          red_box_code: redBoxCode,
          product_id: productId,
          quantity,
          unit,
          origin_stage: originStage,
          current_stage: resolvedTargetStage,
          status: 'open_quarantine',
          quarantine_applied: false,
          reason,
          notes: body?.notes || null,
          evidence_url: body?.evidenceUrl || null,
          order_id: body?.orderId || null,
          order_item_id: body?.orderItemId || null,
          purchase_id: body?.purchaseId || null,
          provider_id: body?.providerId || null,
          warehouse_id: resolvedWarehouseId,
          detected_by: auth.userId,
          current_owner_id: auth.userId,
        })
        .select('*')
        .single();

      if (!insErr && row) {
        created = row;
        break;
      }
      lastInsError = insErr?.message || 'Error insertando Caja Roja';
      if (insErr?.code !== '23505') break;
    }

    if (!created) {
      return NextResponse.json({ error: lastInsError || 'No se pudo crear Caja Roja.' }, { status: 500 });
    }

    const createdId = String(created.id);

    // Registrar primera transición inmutable
    await admin.from('red_box_transitions').insert({
      red_box_id: createdId,
      from_stage: originStage,
      to_stage: resolvedTargetStage,
      action: 'created',
      actor_id: auth.userId,
      notes: body?.notes || null,
    });

    // Cuarentena atómica de inventario disponible (si aplica y hay bodega)
    if (body?.quarantineFromAvailableStock && resolvedWarehouseId) {
      const { error: rpcErr } = await admin.rpc('adjust_inventory_stock_atomic', {
        p_product_id: productId,
        p_warehouse_id: resolvedWarehouseId,
        p_delta: -quantity,
      });

      if (!rpcErr) {
        await admin
          .from('red_box_items')
          .update({ quarantine_applied: true })
          .eq('id', createdId);

        await admin.from('inventory_movements').insert({
          product_id: productId,
          warehouse_id: resolvedWarehouseId,
          type: 'exit',
          reference_type: 'quarantine_red_box',
          reference_id: createdId,
          status_to: 'quarantine',
          quantity: -quantity,
          notes: `Cuarentena Caja Roja ${String(created.red_box_code)} (${originStage} -> ${resolvedTargetStage})`,
        });
        created.quarantine_applied = true;
      } else {
        console.warn('[RedBox] Error RPC cuarentena:', rpcErr.message);
      }
    }

    return NextResponse.json({ ok: true, item: created });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error creando Caja Roja' },
      { status: 500 }
    );
  }
}
