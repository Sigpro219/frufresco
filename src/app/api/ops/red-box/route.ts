import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import {
  CreateRedBoxInput,
  RedBoxOriginStage,
  UPSTREAM_STAGE_MAP,
} from '@/lib/ops/redBoxEngine';
import {
  convertQtyToFamilyRoot,
  resolveFamilyRoot,
  type FamilyHierarchyProduct,
} from '@/lib/inventory/productFamilyHierarchy';

const VALID_ORIGINS: RedBoxOriginStage[] = [
  'transporte',
  'rectificar',
  'alistar',
  'recepcion',
  'inventario',
  'recogida',
  'devoluciones',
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
        product:products!red_box_items_product_id_fkey ( id, name, accounting_id, unit_of_measure, category ),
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

    // Puente extramuros ('devoluciones') y plaza ('recogida') aún no han ingresado a Col G/bodega
    const shouldQuarantine =
      Boolean(body?.quarantineFromAvailableStock) &&
      originStage !== 'devoluciones' &&
      originStage !== 'recogida';

    const admin = createAdminClient();

    // Resolver raíz física y masa convertida mediante Motor Escenario 612
    const { data: catalogRows } = await admin
      .from('products')
      .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor');

    const catalogMap = new Map<string, FamilyHierarchyProduct>();
    for (const row of catalogRows || []) {
      if (row?.id) catalogMap.set(row.id, row as FamilyHierarchyProduct);
    }

    const childProduct = catalogMap.get(productId) || { id: productId, unit_of_measure: unit };
    const { rootProduct } = resolveFamilyRoot(productId, catalogMap);
    const converted = convertQtyToFamilyRoot(quantity, childProduct, rootProduct);
    const rootProductId = converted.targetProductId;
    const rootQuantity = converted.qty > 0 ? converted.qty : quantity;
    const rootUnit =
      (!converted.blocked && rootProduct?.unit_of_measure) ||
      childProduct.unit_of_measure ||
      unit;

    // Bodega principal ordenada determinísticamente por id ASC (warehouses no tiene created_at)
    let resolvedWarehouseId = body?.warehouseId ? String(body.warehouseId).trim() : null;
    if (shouldQuarantine && !resolvedWarehouseId) {
      const { data: mainWh } = await admin
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
      resolvedWarehouseId = mainWh?.id || null;
    }

    // Generar código CR-XXXXXX con reintento ante colisión de código, pero 409 inmediato ante uq_red_box_open_order_item
    let created: Record<string, unknown> | null = null;
    let lastInsError: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const redBoxCode = `CR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const { data: row, error: insErr } = await admin
        .from('red_box_items')
        .insert({
          red_box_code: redBoxCode,
          product_id: productId,
          root_product_id: rootProductId,
          root_quantity: rootQuantity,
          root_unit: rootUnit,
          quantity,
          unit,
          origin_stage: originStage,
          current_stage: resolvedTargetStage,
          status: 'open_quarantine',
          quarantine_applied: false,
          reason,
          notes: body?.notes || null,
          evidence_url: body?.evidenceUrl || null,
          rca_category_l1: body?.rcaCategoryL1 || null,
          rca_category_l2: body?.rcaCategoryL2 || null,
          imputed_responsible: body?.imputedResponsible || null,
          order_id: body?.orderId || null,
          order_item_id: body?.orderItemId || null,
          purchase_id: body?.purchaseId || null,
          provider_id: body?.providerId || null,
          warehouse_id: resolvedWarehouseId,
          billing_return_id: body?.billingReturnId || null,
          pqr_id: body?.pqrId || null,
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
      if (insErr?.code === '23505') {
        const errBlob = `${insErr.message || ''} ${insErr.details || ''}`.toLowerCase();
        if (errBlob.includes('uq_red_box_open_order_item') || errBlob.includes('order_item_id')) {
          return NextResponse.json(
            { error: 'Ya existe una Caja Roja abierta para este ítem de pedido.' },
            { status: 409 }
          );
        }
        if (errBlob.includes('uq_red_box_open_billing_return') || errBlob.includes('billing_return_id')) {
          return NextResponse.json(
            { error: 'Ya existe una Caja Roja abierta para esta devolución.' },
            { status: 409 }
          );
        }
        continue;
      }
      break;
    }

    if (!created) {
      return NextResponse.json({ error: lastInsError || 'No se pudo crear Caja Roja.' }, { status: 500 });
    }

    const createdId = String(created.id);

    // Registrar primera transición inmutable
    const { error: transErr } = await admin.from('red_box_transitions').insert({
      red_box_id: createdId,
      from_stage: originStage,
      to_stage: resolvedTargetStage,
      action: 'created',
      actor_id: auth.userId,
      notes: body?.notes || null,
    });
    if (transErr) {
      return NextResponse.json({ error: `Error registrando transición: ${transErr.message}` }, { status: 500 });
    }

    // Kardex Opción A: INSERT directo en inventory_movements (trigger trg_update_inventory_stock es dueño único 1x)
    if (shouldQuarantine && resolvedWarehouseId && rootQuantity > 0) {
      const { data: movRow, error: movErr } = await admin
        .from('inventory_movements')
        .insert({
          product_id: rootProductId,
          warehouse_id: resolvedWarehouseId,
          type: 'transfer',
          reference_type: body?.isSandbox ? 'sandbox_quarantine_red_box' : 'quarantine_red_box',
          reference_id: createdId,
          status_from: 'available',
          status_to: 'in_process',
          quantity: rootQuantity,
          notes: `Cuarentena Caja Roja ${String(created.red_box_code)} (${originStage} -> ${resolvedTargetStage})`,
        })
        .select('id')
        .single();

      if (movErr || !movRow) {
        return NextResponse.json(
          { error: `Caja Roja creada pero falló movimiento de cuarentena en Kardex: ${movErr?.message || 'sin id'}` },
          { status: 500 }
        );
      }

      const { error: flagErr } = await admin
        .from('red_box_items')
        .update({ quarantine_applied: true, source_movement_id: movRow.id })
        .eq('id', createdId);

      if (flagErr) {
        return NextResponse.json(
          { error: `Movimiento creado pero falló actualización de quarantine_applied: ${flagErr.message}` },
          { status: 500 }
        );
      }

      created.quarantine_applied = true;
      created.source_movement_id = movRow.id;
    }

    return NextResponse.json({ ok: true, item: created });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error creando Caja Roja' },
      { status: 500 }
    );
  }
}
