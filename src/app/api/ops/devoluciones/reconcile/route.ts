import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifySessionAndRole } from '@/lib/auth';
import { isOperationalStaffProfile } from '@/lib/ops/operationalShift';
import {
  resolveFamilyRoot,
  convertQtyToFamilyRoot,
  type FamilyHierarchyProduct,
} from '@/lib/inventory/productFamilyHierarchy';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { getBogotaDateString } from '@/lib/dateUtils';
import { mapRouteStopMethodToPaymentMethod, recordAutomaticOrderPayment } from '@/lib/billing/billingPaymentsService';

export const dynamic = 'force-dynamic';

const INVENTORY_MOVEMENT_SUBTYPES = {
  ROUTE_RETURN: 'route_return',
  RETURN_SHORTAGE: 'return_shortage',
  WASTE_DAMAGE: 'waste_damage',
  FOOD_BANK: 'food_bank',
} as const;

interface ReconcileRequestBody {
  action?: 'reconcile_return' | 'reconcile_cash';
  // action === 'reconcile_cash'
  stopId?: string;
  notes?: string | null;
  // action === 'reconcile_return'
  selectedReturnId?: string | null;
  orderId?: string | null;
  orderReferenceText?: string | null;
  productId?: string;
  warehouseId?: string | null;
  balanceDate?: string;
  reportedQty?: number;
  receivedQty?: number;
  wasteQty?: number;
  donateQty?: number;
  donationEvidenceUrl?: string | null;
  cratesReturned?: number;
  inspectorNotes?: string | null;
}

export async function POST(request: Request) {
  let userId: string | null = null;
  let userRole: string | null = null;
  let action: 'reconcile_return' | 'reconcile_cash' = 'reconcile_return';

  try {
    const auth = await verifySessionAndRole(request);
    if (!auth.authorized || !auth.user?.id) {
      return NextResponse.json(
        { error: auth.error || 'Sesión no autorizada' },
        { status: 401 }
      );
    }
    userId = auth.user.id;

    const admin = createAdminClient();
    const { data: callerProfile, error: profErr } = await admin
      .from('profiles')
      .select('id, role, contact_name')
      .eq('id', userId)
      .maybeSingle();

    if (profErr) throw profErr;
    userRole = callerProfile?.role || null;

    if (!isOperationalStaffProfile(callerProfile)) {
      return NextResponse.json(
        { error: 'Acceso restringido a personal operativo de muelle' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as ReconcileRequestBody;
    action = body.action === 'reconcile_cash' ? 'reconcile_cash' : 'reconcile_return';

    // 1. Arqueo de recaudo contraentrega del conductor (route_stops.collected_amount)
    if (action === 'reconcile_cash') {
      const stopId = String(body.stopId || '').trim();
      if (!stopId) {
        return NextResponse.json({ error: 'stopId es obligatorio' }, { status: 400 });
      }

      const { data: stopRow, error: stopFetchErr } = await admin
        .from('route_stops')
        .select('id, order_id, collected_amount, collected_method, cash_reconciled_at')
        .eq('id', stopId)
        .maybeSingle();
      if (stopFetchErr) throw stopFetchErr;
      if (!stopRow) {
        return NextResponse.json({ error: 'Parada no encontrada' }, { status: 404 });
      }
      if (stopRow.cash_reconciled_at) {
        return NextResponse.json({ ok: true, action: 'reconcile_cash', stopId, alreadyReconciled: true });
      }

      const collectedAmount = Number(stopRow.collected_amount || 0);
      if (collectedAmount > 0 && stopRow.order_id) {
        const { data: stopOrder } = await admin
          .from('orders')
          .select('profile_id')
          .eq('id', stopRow.order_id)
          .maybeSingle();

        await recordAutomaticOrderPayment(admin, {
          orderId: stopRow.order_id,
          profileId: stopOrder?.profile_id ?? null,
          amountReceived: collectedAmount,
          paymentMethod: mapRouteStopMethodToPaymentMethod(stopRow.collected_method),
          origin: 'route_stop',
          paymentDate: getBogotaDateString(),
          sourceRouteStopId: stopId,
          notes: body.notes ? String(body.notes).trim() : 'Recaudo contraentrega conciliado en ruta',
          createdBy: userId,
        });
      }

      const { error: updErr } = await admin
        .from('route_stops')
        .update({
          cash_reconciled_at: new Date().toISOString(),
          cash_reconciled_by: userId,
          cash_reconciled_notes: body.notes ? String(body.notes).trim() : null,
        })
        .eq('id', stopId);
      if (updErr) throw updErr;

      return NextResponse.json({ ok: true, action: 'reconcile_cash', stopId });
    }

    // 2. Conciliación D+1 de devolución de ruta + canastillas
    const { data: activeShift, error: shiftErr } = await admin
      .from('operational_shifts')
      .select('id, mode')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (shiftErr) throw shiftErr;

    if (activeShift?.mode === 'manual_mirror') {
      return NextResponse.json(
        {
          error:
            'Turno en Modo Espejo Manual (manual_mirror): Col O y retornos se concilian en Planilla de Contingencia para evitar doble asiento.',
        },
        { status: 409 }
      );
    }

    const productId = String(body.productId || '').trim();
    const balanceDate = String(body.balanceDate || '').trim();
    const numReported = Number(body.reportedQty || 0);
    const numReceived = Number(body.receivedQty ?? 0);
    const numWaste = Number(body.wasteQty ?? 0);
    const numDonate = Number(body.donateQty ?? 0);
    const donationEvidenceUrl = body.donationEvidenceUrl ? String(body.donationEvidenceUrl).trim() : null;
    const cratesNum = Math.max(0, Math.trunc(Number(body.cratesReturned || 0)));
    const selectedReturnId = body.selectedReturnId ? String(body.selectedReturnId).trim() : null;
    const orderId = body.orderId ? String(body.orderId).trim() : null;
    const orderReferenceText = String(body.orderReferenceText || '').trim() || 'Retorno de Ruta';
    const inspectorNotes = String(body.inspectorNotes || '').trim();

    if (!productId || !balanceDate) {
      return NextResponse.json(
        { error: 'productId y balanceDate son obligatorios' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(numReported) || numReported <= 0) {
      return NextResponse.json(
        { error: 'reportedQty debe ser mayor a 0' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(numReceived) || numReceived < 0 || numReceived > numReported) {
      return NextResponse.json(
        { error: 'receivedQty debe estar entre 0 y reportedQty' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(numWaste) || numWaste < 0 || numWaste > numReceived) {
      return NextResponse.json(
        { error: 'wasteQty no puede superar receivedQty' },
        { status: 400 }
      );
    }
    if (!Number.isFinite(numDonate) || numDonate < 0 || numWaste + numDonate > numReceived) {
      return NextResponse.json(
        { error: 'wasteQty + donateQty no puede superar receivedQty' },
        { status: 400 }
      );
    }
    if (numDonate > 0 && !donationEvidenceUrl) {
      return NextResponse.json(
        { error: 'donationEvidenceUrl es obligatoria para registrar donación a Banco de Alimentos (Col X)' },
        { status: 400 }
      );
    }

    let resolvedWarehouseId = body.warehouseId ? String(body.warehouseId).trim() : '';
    if (!resolvedWarehouseId) {
      const { data: whData, error: whErr } = await admin
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (whErr) throw whErr;
      resolvedWarehouseId = whData?.id ? String(whData.id) : '';
    }
    if (!resolvedWarehouseId) {
      return NextResponse.json(
        { error: 'No se encontró bodega activa para registrar la devolución' },
        { status: 400 }
      );
    }

    // Idempotencia: evitar doble asiento sobre el mismo billing_returns
    let existingReturnRecord: { id: string; notes?: string | null; reason?: string | null } | null = null;
    if (selectedReturnId) {
      const { data: brRow, error: brLookupErr } = await admin
        .from('billing_returns')
        .select('id, notes, reason')
        .eq('id', selectedReturnId)
        .maybeSingle();
      if (brLookupErr) throw brLookupErr;
      if (brRow?.notes && String(brRow.notes).includes('[CONCILIADO_D1_MUELLE')) {
        return NextResponse.json(
          { error: 'Esta devolución ya fue conciliada previamente ([CONCILIADO_D1_MUELLE]).' },
          { status: 409 }
        );
      }
      existingReturnRecord = brRow;
    }

    // Resolver producto raíz familiar (hasta 5 saltos) + conversión UOM Escenario 612
    const catalogMap = new Map<string, FamilyHierarchyProduct>();
    let pageFrom = 0;
    const pageSize = 1000;
    while (true) {
      const { data: prodPage, error: prodPageErr } = await admin
        .from('products')
        .select('id, name, accounting_id, unit_of_measure, weight_kg, web_conversion_factor, parent_id')
        .range(pageFrom, pageFrom + pageSize - 1);
      if (prodPageErr) throw prodPageErr;
      if (!prodPage || prodPage.length === 0) break;
      for (const row of prodPage) {
        catalogMap.set(row.id, row as FamilyHierarchyProduct);
      }
      if (prodPage.length < pageSize) break;
      pageFrom += pageSize;
    }

    const prodRow = catalogMap.get(productId);
    if (!prodRow) {
      return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 });
    }

    const resolvedRoot = resolveFamilyRoot(productId, catalogMap);
    const targetProductId = resolvedRoot.rootId;
    const toTargetMass = (qty: number) =>
      convertQtyToFamilyRoot(qty, prodRow, resolvedRoot.rootProduct).qty;
    const originTag =
      targetProductId !== prodRow.id
        ? ` [Origen hijo ${prodRow.accounting_id ? `#${prodRow.accounting_id} ` : ''}${prodRow.name}]`
        : '';

    const numShortageColO2 = parseFloat(Math.max(0, numReported - numReceived).toFixed(3));
    const numApprovedNetReentry = parseFloat(Math.max(0, numReceived - numWaste - numDonate).toFixed(3));

    const targetReported = toTargetMass(numReported);
    const targetShortage = toTargetMass(numShortageColO2);
    const targetWaste = toTargetMass(numWaste);
    const targetDonate = toTargetMass(numDonate);
    const timestampIso = `${balanceDate}T12:00:00-05:00`;

    const metaPayload = {
      reported_return_qty: numReported,
      received_in_warehouse_qty: numReceived,
      missing_return_qty: numShortageColO2,
      approved_reentry_qty: numApprovedNetReentry,
      waste_damage_qty: numWaste,
      donated_qty: numDonate,
      crates_returned: cratesNum,
      order_ref: orderReferenceText,
    };

    // 2a. Col O: DEVOLUCIONES (+) -> INSERT directo 1x (trg_update_inventory_stock)
    const { error: colOErr } = await admin.from('inventory_movements').insert({
      product_id: targetProductId,
      warehouse_id: resolvedWarehouseId,
      quantity: Math.abs(targetReported),
      type: 'entry',
      status_from: '',
      status_to: 'available',
      notes: `[DEVOLUCIÓN RUTA D+1 -> COL O (+${numReported})] ${orderReferenceText} | Recibido físico: ${numReceived} | Apto neto: +${numApprovedNetReentry}${originTag}${inspectorNotes ? ` | Nota: ${inspectorNotes}` : ''} [DT13_META: ${JSON.stringify(metaPayload)}]`,
      reference_type: INVENTORY_MOVEMENT_SUBTYPES.ROUTE_RETURN,
      reference_id: orderId || null,
      created_at: timestampIso,
    });
    if (colOErr) throw colOErr;

    // 2b. Col O2: FALTANTE DE DEVOLUCIONES (-) -> INSERT directo 1x
    if (targetShortage > 0) {
      const { error: colO2Err } = await admin.from('inventory_movements').insert({
        product_id: targetProductId,
        warehouse_id: resolvedWarehouseId,
        quantity: -Math.abs(targetShortage),
        type: 'exit',
        status_from: 'available',
        status_to: '',
        notes: `[FALTANTE DEVOLUCIÓN CAMIÓN -> COL O2 (-${numShortageColO2})] Reportado: ${numReported} vs Recibido: ${numReceived} (${orderReferenceText})${originTag}`,
        reference_type: INVENTORY_MOVEMENT_SUBTYPES.RETURN_SHORTAGE,
        reference_id: orderId || null,
        created_at: timestampIso,
      });
      if (colO2Err) throw colO2Err;
    }

    // 2c. Col Q: AVERÍA / DESPERDICIO (-) -> INSERT directo 1x
    if (targetWaste > 0) {
      const { error: colQErr } = await admin.from('inventory_movements').insert({
        product_id: targetProductId,
        warehouse_id: resolvedWarehouseId,
        quantity: -Math.abs(targetWaste),
        type: 'exit',
        status_from: 'available',
        status_to: '',
        notes: `[AVERÍA EN DEVOLUCIÓN POST-CIERRE -> COL Q (-${numWaste})] Producto no apto al revisar retorno (${orderReferenceText})${originTag}`,
        reference_type: INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE,
        reference_id: orderId || null,
        created_at: timestampIso,
      });
      if (colQErr) throw colQErr;
    }

    // 2c-bis. Col X: DONACIÓN BANCO DE ALIMENTOS (-) -> INSERT directo 1x
    if (targetDonate > 0) {
      const { error: colXErr } = await admin.from('inventory_movements').insert({
        product_id: targetProductId,
        warehouse_id: resolvedWarehouseId,
        quantity: -Math.abs(targetDonate),
        type: 'exit',
        status_from: 'available',
        status_to: '',
        evidence_url: donationEvidenceUrl,
        notes: `[DONACIÓN BANCO ALIMENTOS -> COL X (-${numDonate})] Retorno apto donado (${orderReferenceText})${originTag}`,
        reference_type: INVENTORY_MOVEMENT_SUBTYPES.FOOD_BANK,
        reference_id: orderId || null,
        created_at: timestampIso,
      });
      if (colXErr) throw colXErr;
    }

    // 2d. Registro físico completo de canastillas devueltas en asset_movements + profiles.crate_balance
    if (cratesNum > 0) {
      let profileId: string | null = null;
      let routeId: string | null = null;
      let balanceAfter: number | null = null;

      if (orderId) {
        const [{ data: ordRow }, { data: rsRow }] = await Promise.all([
          admin.from('orders').select('profile_id').eq('id', orderId).maybeSingle(),
          admin.from('route_stops').select('route_id').eq('order_id', orderId).limit(1).maybeSingle(),
        ]);
        profileId = ordRow?.profile_id ? String(ordRow.profile_id) : null;
        routeId = rsRow?.route_id ? String(rsRow.route_id) : null;
      }

      if (profileId) {
        const { data: profRow, error: profFetchErr } = await admin
          .from('profiles')
          .select('crate_balance')
          .eq('id', profileId)
          .maybeSingle();
        if (profFetchErr) throw profFetchErr;

        balanceAfter = Math.max(0, Number(profRow?.crate_balance || 0) - cratesNum);
        const { error: profUpdErr } = await admin
          .from('profiles')
          .update({ crate_balance: balanceAfter })
          .eq('id', profileId);
        if (profUpdErr) throw profUpdErr;
      }

      const { error: assetErr } = await admin.from('asset_movements').insert({
        order_id: orderId || null,
        route_id: routeId,
        profile_id: profileId,
        type: 'pickup',
        movement_type: 'warehouse_return',
        delivered_qty: 0,
        received_qty: cratesNum,
        quantity: -cratesNum,
        balance_after: balanceAfter,
        notes: `Retorno de ${cratesNum} canastilla(s) en muelle (${orderReferenceText})`,
      });
      if (assetErr) throw assetErr;
    }

    // 2e. Sellar billing_returns con [CONCILIADO_D1_MUELLE]
    if (selectedReturnId) {
      const baseNote = existingReturnRecord?.notes || existingReturnRecord?.reason || '';
      const reconciledTag = `[CONCILIADO_D1_MUELLE: ${balanceDate} | Col O: +${numReported}, Col O2: -${numShortageColO2}, Col Q: -${numWaste}, Col X: -${numDonate}, Neto: +${numApprovedNetReentry}]`;
      const { error: brNoteErr } = await admin
        .from('billing_returns')
        .update({
          notes: baseNote ? `${baseNote} | ${reconciledTag}` : reconciledTag,
        })
        .eq('id', selectedReturnId);
      if (brNoteErr) throw brNoteErr;
    }

    return NextResponse.json({
      ok: true,
      action: 'reconcile_return',
      targetProductId,
      netReentry: numApprovedNetReentry,
    });
  } catch (err: unknown) {
    await reportServerErrorToBlackBox({
      source: 'api',
      module: 'ops_devoluciones',
      route: '/api/ops/devoluciones/reconcile',
      error: err,
      userId,
      userRole,
      metadata: { action },
    });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error interno conciliando devolución/recaudo' },
      { status: 500 }
    );
  }
}
