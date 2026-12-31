import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifySessionAndRole } from '@/lib/auth';
import { isOperationalStaffProfile } from '@/lib/ops/operationalShift';
import { computeLineWeightKg } from '@/lib/orders/unitConversionEngine';
import { buildRcaMetadataTag } from '@/lib/rcaTaxonomy';
import { resolveRectificationShortageRca } from '@/lib/ops/rectificacionHelpers';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { extractDispatchSnapshot } from '@/lib/orders/dispatchSnapshot';
import { resolveFamilyRoot, convertQtyToFamilyRoot, type FamilyHierarchyProduct } from '@/lib/inventory/productFamilyHierarchy';
import { isBaseDiscreteInventoryUnit } from '@/lib/inventory/dailySalesAggregator';
import { getBogotaDateString } from '@/lib/dateUtils';

export const dynamic = 'force-dynamic';

interface RectificationShortageInput {
  stop_id?: string;
  stop_number?: number;
  customer_name?: string;
  order_id: string;
  sequence_id?: number;
  client_id?: string | null;
  is_invoiced_fac_imp?: boolean;
  is_off_agreement_split?: boolean;
  item_id?: string;
  product_id?: string | null;
  product_name: string;
  original_quantity: number;
  actual_quantity: number;
  missing_quantity: number;
  unit?: string;
  unit_price?: number;
  reason?: string;
}

interface CertifyRequestBody {
  routeId?: string;
  action?: 'save_shortages' | 'certify';
  vehiclePlate?: string;
  checkerName?: string;
  paperPhotoUrl?: string | null;
  checkMode?: 'digital' | 'paper';
  orderIds?: string[];
  shortages?: RectificationShortageInput[];
}

export async function POST(request: Request) {
  let userId: string | null = null;
  let userRole: string | null = null;
  let routeId = '';
  let action: 'save_shortages' | 'certify' = 'certify';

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

    const body = (await request.json().catch(() => ({}))) as CertifyRequestBody;
    routeId = String(body.routeId || '').trim();
    action = body.action === 'save_shortages' ? 'save_shortages' : 'certify';

    if (!routeId) {
      return NextResponse.json({ error: 'routeId es obligatorio' }, { status: 400 });
    }

    const vehiclePlate = String(body.vehiclePlate || '').trim() || 'SIN PLACA';
    const checkerName =
      String(body.checkerName || '').trim() ||
      callerProfile?.contact_name ||
      'Usuario Activo';
    const paperPhotoUrl = body.paperPhotoUrl || null;
    const checkMode = body.checkMode === 'paper' || paperPhotoUrl ? 'paper' : 'digital';
    const shortages = Array.isArray(body.shortages) ? body.shortages : [];

    // Consultar modo de turno activo en servidor (manual_mirror vs digital_native)
    const { data: activeShift, error: shiftErr } = await admin
      .from('operational_shifts')
      .select('id, mode')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (shiftErr) throw shiftErr;
    const isMirrorMode = activeShift?.mode === 'manual_mirror';

    // 1. Radicación idempotente de novedades, ajuste de remisiones y puente idempotente a Col L (order_unshipped)
    const scopedOrderIds = Array.isArray(body?.orderIds)
      ? body.orderIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    if (!isMirrorMode) {
      const ordersToRecalc = new Set<string>();
      const allOrderIdsForLookup = Array.from(
        new Set([
          ...scopedOrderIds,
          ...shortages.map((s) => s.order_id).filter((id): id is string => Boolean(id)),
        ])
      );

      interface OrderRectInfo {
        id: string;
        logistics_data?: Record<string, unknown> | null;
        created_at?: string | null;
        delivery_date?: string | null;
        billing_cut_id?: string | null;
        invoice_id?: string | null;
      }
      const ordersById = new Map<string, OrderRectInfo>();
      if (allOrderIdsForLookup.length > 0) {
        const { data: orderRows, error: ordLookupErr } = await admin
          .from('orders')
          .select('id, logistics_data, created_at, delivery_date, billing_cut_id, invoice_id')
          .in('id', allOrderIdsForLookup);
        if (ordLookupErr) throw ordLookupErr;
        (orderRows || []).forEach((o: OrderRectInfo) => {
          if (o?.id) ordersById.set(o.id, o);
        });
      }

      const { data: whRow } = await admin
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
      const defaultWarehouseId: string | null = whRow?.id || null;

      const productsById = new Map<string, FamilyHierarchyProduct & { weight_kg?: number | null }>();
      if (shortages.some((s) => Boolean(s.product_id))) {
        const { data: prodRows, error: prodErr } = await admin
          .from('products')
          .select('id, parent_id, unit_of_measure, weight_kg, web_conversion_factor');
        if (prodErr) throw prodErr;
        (prodRows || []).forEach((p: FamilyHierarchyProduct & { weight_kg?: number | null }) => {
          if (p?.id) productsById.set(p.id, p);
        });
      }

      const desiredUnshipped = new Map<
        string,
        {
          rectKey: string;
          productId: string;
          quantity: number;
          referenceId: string | null;
          createdAt: string;
        }
      >();

      for (const shortage of shortages) {
        if (!shortage.order_id) continue;
        const missingQty = Number(shortage.missing_quantity || 0);
        const actualQty = Number(shortage.actual_quantity ?? 0);
        const dedupKey = `rectificacion_${shortage.order_id}_${shortage.product_id || shortage.item_id || shortage.product_name}`;
        const rca = resolveRectificationShortageRca(shortage.reason);

        const ordInfo = ordersById.get(shortage.order_id);
        const snapshot = ordInfo ? extractDispatchSnapshot(ordInfo.logistics_data, ordInfo.created_at) : null;
        const dbIsFacImp = ordInfo
          ? Boolean(ordInfo.billing_cut_id || ordInfo.invoice_id)
          : Boolean(shortage.is_invoiced_fac_imp);
        const dbIsOffAgreementSplit = ordInfo
          ? Boolean(
              ordInfo.logistics_data &&
                typeof ordInfo.logistics_data === 'object' &&
                (ordInfo.logistics_data as Record<string, unknown>).is_off_agreement_split
            )
          : Boolean(shortage.is_off_agreement_split);

        const brPayload: Record<string, unknown> = {
          order_id: shortage.order_id,
          product_id: shortage.product_id || null,
          quantity_returned: missingQty,
          reason: `[Faltante Cargue Muelle${dbIsFacImp ? ' · FAC-IMP Nota Crédito ADJ' : ''}]: ${shortage.reason || rca.label} | Parada #${shortage.stop_number || 0} | Ruta ${vehiclePlate}`,
          status: 'pending_review',
          source: 'rectificacion_muelle',
          dedup_key: dedupKey,
          defect_category_l1: rca.categoryL1,
          defect_subtype_l2: rca.subtypeL2,
          imputed_responsible: rca.responsible,
        };

        const { error: brErr } = await admin.from('billing_returns').insert(brPayload);
        if (brErr) {
          if (brErr.code === '23505') {
            const { error: brUpdErr } = await admin
              .from('billing_returns')
              .update({
                quantity_returned: missingQty,
                reason: brPayload.reason,
                defect_category_l1: brPayload.defect_category_l1,
                defect_subtype_l2: brPayload.defect_subtype_l2,
                imputed_responsible: brPayload.imputed_responsible,
              })
              .eq('dedup_key', dedupKey)
              .in('status', ['pending_review', 'approved']);
            if (brUpdErr) throw brUpdErr;
          } else {
            throw brErr;
          }
        }

        const subject = `${rca.pqrPrefix}: ${shortage.product_name} - Pedido #${shortage.sequence_id || shortage.order_id.substring(0, 8)}`;
        const { data: existingPqrs, error: pqrsLookupErr } = await admin
          .from('customer_service_pqrs')
          .select('id')
          .eq('order_id', shortage.order_id)
          .eq('subject', subject)
          .limit(1);

        if (pqrsLookupErr) throw pqrsLookupErr;

        if (!existingPqrs || existingPqrs.length === 0) {
          const rcaTag = buildRcaMetadataTag({
            categoryL1: rca.categoryL1,
            subtypeL2: rca.subtypeL2,
            responsible: rca.responsible,
            notes: `Faltante en rectificación de muelle (${dbIsFacImp ? 'FAC-IMP inmutable -> NC ADJ' : 'Remisión ajustada'})`,
          });

          const { error: pqrsErr } = await admin.from('customer_service_pqrs').insert({
            client_id: shortage.client_id || null,
            order_id: shortage.order_id,
            type: 'reclamo',
            category: 'producto',
            priority: 'high',
            subject,
            description: `En la rectificación de cargue de la ruta ${vehiclePlate} (Parada #${shortage.stop_number || 0} - ${shortage.customer_name || 'Cliente'}) se detectó faltante de ${missingQty} ${shortage.unit || 'Kg'} de ${shortage.product_name}. Cantidad cargada: ${actualQty} ${shortage.unit || 'Kg'}.\n\n${rcaTag}`,
            status: 'pending',
            defect_category_l1: rca.categoryL1,
            defect_subtype_l2: rca.subtypeL2,
            imputed_responsible: rca.responsible,
          });
          if (pqrsErr) throw pqrsErr;
        }

        if (!dbIsFacImp && !dbIsOffAgreementSplit && shortage.item_id) {
          const { error: itemUpdErr } = await admin
            .from('order_items')
            .update({
              picked_quantity: actualQty,
              quantity: actualQty,
            })
            .eq('id', shortage.item_id);
          if (itemUpdErr) throw itemUpdErr;
          ordersToRecalc.add(shortage.order_id);
        }

        // Emisión Col L (order_unshipped) solo si la venta permanece congelada en VT (dispatch_snapshot / FAC-IMP / off_agreement)
        if (
          defaultWarehouseId &&
          shortage.product_id &&
          missingQty > 0 &&
          (snapshot !== null || dbIsFacImp || dbIsOffAgreementSplit)
        ) {
          const prodInfo = productsById.get(shortage.product_id);
          const resolvedRoot = prodInfo ? resolveFamilyRoot(prodInfo.id, productsById) : null;
          const rootProduct = resolvedRoot?.rootProduct ?? null;
          const rootWithWeight = resolvedRoot?.rootId ? productsById.get(resolvedRoot.rootId) : undefined;
          const targetProductId = rootProduct?.id || resolvedRoot?.rootId || shortage.product_id;
          const rootUnit = (rootProduct?.unit_of_measure || prodInfo?.unit_of_measure || shortage.unit || 'Kg').trim();
          const rootWeightKg = rootWithWeight?.weight_kg ?? prodInfo?.weight_kg ?? null;

          const scaleKgToWeightRoot = (weightKg: number): number => {
            const normalizedRoot = rootUnit.toLowerCase();
            if (normalizedRoot === 'lb' || normalizedRoot === 'libra' || normalizedRoot === 'libras') {
              return Number((weightKg * 2).toFixed(3));
            }
            if (normalizedRoot === 'g' || normalizedRoot === 'gr' || normalizedRoot === 'gramo' || normalizedRoot === 'gramos') {
              return Number((weightKg * 1000).toFixed(3));
            }
            return weightKg;
          };

          let missingRootQty = missingQty;
          if (prodInfo && rootProduct && prodInfo.id !== rootProduct.id) {
            const conv = convertQtyToFamilyRoot(missingQty, prodInfo, rootProduct);
            if (!conv.blocked) {
              missingRootQty = conv.qty;
            } else if (!isBaseDiscreteInventoryUnit(rootUnit)) {
              const weightKg = computeLineWeightKg({
                quantity: missingQty,
                billingUnit: shortage.unit,
                productUnitOfMeasure: shortage.unit || prodInfo.unit_of_measure,
                productWeightKg: prodInfo.weight_kg,
              });
              missingRootQty = scaleKgToWeightRoot(weightKg);
            }
          } else if (!isBaseDiscreteInventoryUnit(rootUnit)) {
            const weightKg = computeLineWeightKg({
              quantity: missingQty,
              billingUnit: shortage.unit,
              productUnitOfMeasure: shortage.unit || rootUnit,
              productWeightKg: rootWeightKg,
            });
            missingRootQty = scaleKgToWeightRoot(weightKg);
          }

          if (missingRootQty > 0) {
            const rectKey = `[RECT_UNSHIPPED:${routeId}:${shortage.order_id}:${shortage.item_id || shortage.product_id}]`;
            const opDate = ordInfo?.delivery_date || getBogotaDateString();
            const existingAgg = desiredUnshipped.get(rectKey);
            if (existingAgg) {
              existingAgg.quantity = Number((existingAgg.quantity + missingRootQty).toFixed(3));
            } else {
              desiredUnshipped.set(rectKey, {
                rectKey,
                productId: targetProductId,
                quantity: Number(missingRootQty.toFixed(3)),
                referenceId: shortage.item_id ?? null,
                createdAt: `${opDate}T12:00:00.000-05:00`,
              });
            }
          }
        }
      }

      // Sincronización idempotente de Col L (order_unshipped) en inventory_movements
      if (defaultWarehouseId) {
        const rectPrefix = `[RECT_UNSHIPPED:${routeId}:`;
        const { data: existingRectMovs, error: rectLookupErr } = await admin
          .from('inventory_movements')
          .select('id, notes')
          .eq('reference_type', 'order_unshipped')
          .like('notes', `${rectPrefix}%`);
        if (rectLookupErr) throw rectLookupErr;

        const allowedSaveOrderIds = new Set<string>([
          ...scopedOrderIds,
          ...shortages.map((s) => s.order_id).filter((id): id is string => Boolean(id)),
        ]);

        const existingByKey = new Map<string, string[]>();
        const idsToDelete: string[] = [];

        for (const mov of (existingRectMovs || []) as Array<{ id: string; notes: string | null }>) {
          const noteStr = mov.notes || '';
          const endBracketIdx = noteStr.indexOf(']');
          const key = endBracketIdx > 0 ? noteStr.slice(0, endBracketIdx + 1) : noteStr;
          const parts = key.replace(/^\[RECT_UNSHIPPED:/, '').replace(/\]$/, '').split(':');
          const movOrderId = parts[1] || '';

          if (action === 'save_shortages' && !allowedSaveOrderIds.has(movOrderId)) {
            continue;
          }

          if (!desiredUnshipped.has(key)) {
            idsToDelete.push(mov.id);
          } else {
            const arr = existingByKey.get(key) || [];
            arr.push(mov.id);
            existingByKey.set(key, arr);
          }
        }

        for (const [key, desired] of Array.from(desiredUnshipped.entries())) {
          const existingIds = existingByKey.get(key) || [];
          if (existingIds.length > 0) {
            const [keepId, ...dupIds] = existingIds;
            const { error: updMovErr } = await admin
              .from('inventory_movements')
              .update({
                product_id: desired.productId,
                quantity: desired.quantity,
                reference_id: desired.referenceId,
                warehouse_id: defaultWarehouseId,
                notes: desired.rectKey,
                status_from: null,
                status_to: null,
                created_at: desired.createdAt,
              })
              .eq('id', keepId);
            if (updMovErr) throw updMovErr;
            if (dupIds.length > 0) idsToDelete.push(...dupIds);
          } else {
            const { error: insMovErr } = await admin
              .from('inventory_movements')
              .insert({
                product_id: desired.productId,
                warehouse_id: defaultWarehouseId,
                quantity: desired.quantity,
                type: 'entry',
                status_from: null,
                status_to: null,
                reference_type: 'order_unshipped',
                reference_id: desired.referenceId,
                notes: desired.rectKey,
                created_at: desired.createdAt,
              });
            if (insMovErr) throw insMovErr;
          }
        }

        if (idsToDelete.length > 0) {
          const { error: delMovErr } = await admin
            .from('inventory_movements')
            .delete()
            .in('id', idsToDelete);
          if (delMovErr) throw delMovErr;
        }
      }

      // Recalcular subtotal, tax, total y total_weight_kg (vía computeLineWeightKg)
      for (const ordId of Array.from(ordersToRecalc)) {
        const { data: ordItems, error: fetchItemsErr } = await admin
          .from('order_items')
          .select('quantity, unit, unit_price, products(iva_rate, unit_of_measure, weight_kg)')
          .eq('order_id', ordId);
        if (fetchItemsErr) throw fetchItemsErr;

        if (ordItems && ordItems.length > 0) {
          let newTotal = 0;
          let newTax = 0;
          let newWeightKg = 0;

          for (const it of ordItems as Array<{
            quantity?: number | null;
            unit?: string | null;
            unit_price?: number | null;
            products?:
              | { iva_rate?: number | null; unit_of_measure?: string | null; weight_kg?: number | null }
              | Array<{ iva_rate?: number | null; unit_of_measure?: string | null; weight_kg?: number | null }>
              | null;
          }>) {
            const qty = Number(it.quantity) || 0;
            const price = Number(it.unit_price) || 0;
            const lineTotal = qty * price;
            const prodObj = Array.isArray(it.products) ? it.products[0] : it.products;
            const ivaRate = Number(prodObj?.iva_rate || 0);

            newTotal += lineTotal;
            if (ivaRate > 0) {
              newTax += lineTotal * (ivaRate / (100 + ivaRate));
            }
            newWeightKg += computeLineWeightKg({
              quantity: qty,
              billingUnit: it.unit,
              productUnitOfMeasure: prodObj?.unit_of_measure,
              productWeightKg: prodObj?.weight_kg,
            });
          }

          const roundedTotal = Math.round(newTotal);
          const roundedTax = Math.round(newTax);
          const roundedSub = roundedTotal - roundedTax;
          const roundedWeightKg = parseFloat(newWeightKg.toFixed(3));

          const { error: ordRecalcErr } = await admin
            .from('orders')
            .update({
              subtotal: roundedSub,
              tax: roundedTax,
              total: roundedTotal,
              total_weight_kg: roundedWeightKg,
            })
            .eq('id', ordId);
          if (ordRecalcErr) throw ordRecalcErr;
        }
      }
    }

    // 2. Certificar ruta si action === 'certify'
    if (action === 'certify') {
      const nowIso = new Date().toISOString();
      const { error: routeUpdErr } = await admin
        .from('routes')
        .update({
          status: 'rectified',
          check_evidence_url: paperPhotoUrl,
          check_mode: checkMode,
          rectified_by_id: userId,
          rectified_by_name: checkerName,
          rectified_at: nowIso,
          is_certified_complete: true,
          has_shortages: shortages.length > 0,
          shortages_summary: shortages.length > 0 ? shortages : null,
        })
        .eq('id', routeId);
      if (routeUpdErr) throw routeUpdErr;

      // Regla Anti-Contagio RED-16: en digital_native solo promover 'para_compra' -> 'picking'
      if (!isMirrorMode) {
        const { data: routeStops, error: stopsFetchErr } = await admin
          .from('route_stops')
          .select('order_id, orders:order_id(status)')
          .eq('route_id', routeId);
        if (stopsFetchErr) throw stopsFetchErr;

        const toPromoteIds = ((routeStops || []) as Array<{
          order_id?: string | null;
          orders?: { status?: string | null } | Array<{ status?: string | null }> | null;
        }>)
          .filter((s) => {
            const ordObj = Array.isArray(s.orders) ? s.orders[0] : s.orders;
            return Boolean(s.order_id) && ordObj?.status === 'para_compra';
          })
          .map((s) => String(s.order_id));

        if (toPromoteIds.length > 0) {
          const { error: ordStatErr } = await admin
            .from('orders')
            .update({ status: 'picking' })
            .in('id', toPromoteIds);
          if (ordStatErr) throw ordStatErr;
        }
      }
    }

    return NextResponse.json({
      ok: true,
      action,
      isMirrorMode,
      shortagesProcessed: shortages.length,
    });
  } catch (err: unknown) {
    await reportServerErrorToBlackBox({
      source: 'api',
      module: 'ops_rectificacion',
      route: '/api/ops/rectificacion/certify',
      error: err,
      userId,
      userRole,
      metadata: { routeId, action },
    });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error interno en certificación de muelle' },
      { status: 500 }
    );
  }
}
