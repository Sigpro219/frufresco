import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { generateOrderConfirmationHtml, generateOrderConfirmationText, OrderEmailItem } from '@/lib/emailTemplates';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { isSandboxMode, isSandboxEmailAllowed } from '@/lib/sandboxGuard';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import {
  computePostLaunchItemDiffs,
  extractDispatchSnapshot,
  PostLaunchAdjustmentEntry,
} from '@/lib/orders/dispatchSnapshot';
import { validatePrepaidOrderUpdate } from '@/lib/orders/prepaidLock';
import {
  applyDeliveryDateChangeSpaceReset,
  isOrderLockedForDeliveryDateRatification,
  normalizeDateOnly,
} from '@/lib/orders/deliveryDatePrintGuard';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';

function getSupabaseAdmin() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Supabase admin environment variables are missing');
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false }
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { 
      orderId, 
      updates, 
      idsToDelete = [], 
      itemsToUpsert = [], 
      auditLog 
    } = body;

    if (!orderId) {
      return NextResponse.json(
        { success: false, error: 'orderId es requerido' }, 
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const auth = await verifyStaffBearer(req, supabaseAdmin);
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: 'error' in auth ? auth.error : 'No autorizado' },
        { status: 'status' in auth ? auth.status : 401 }
      );
    }

    // 0. Consultar estado previo de la orden para auditoría y cálculo de diff
    const prevOrderSelectFull = `
        id, sequence_id, created_at, profile_id, delivery_date, delivery_slot, shipping_address,
        total, subtotal, tax, total_weight_kg, purchase_order_number, logistics_data, payment_method, payment_status, status, fulfillment_mode, delivery_fee, invoice_id, billing_cut_id,
        profiles (company_name, contact_name, contact_phone, email, nit),
        order_items (id, product_id, quantity, picked_quantity, unit, unit_price, nickname, variant_label, selected_options, products (name, sku, unit_of_measure))
      `;
    const prevOrderSelectFallback = `
        id, sequence_id, created_at, profile_id, delivery_date, delivery_slot, shipping_address,
        total, total_weight_kg, purchase_order_number, logistics_data, payment_method, payment_status, status, invoice_id, billing_cut_id,
        profiles (company_name, contact_name, contact_phone, email, nit),
        order_items (id, product_id, quantity, picked_quantity, unit, unit_price, nickname, variant_label, selected_options, products (name, sku, unit_of_measure))
      `;

    let prevRes: any = await supabaseAdmin
      .from('orders')
      .select(prevOrderSelectFull)
      .eq('id', orderId)
      .single();

    if (prevRes.error && prevRes.error.code === '42703') {
      prevRes = await supabaseAdmin
        .from('orders')
        .select(prevOrderSelectFallback)
        .eq('id', orderId)
        .single();
    }

    const previousOrder = prevRes.data;
    const prevErr = prevRes.error;

    if (prevErr) {
      console.error('[Order Update API] Error consultando orden previa:', prevErr);
      return NextResponse.json(
        { success: false, error: `Error consultando orden previa: ${prevErr.message}` },
        { status: 500 }
      );
    }

    // 0.5. Candado Monetario para Pedidos Prepagados (Escenario 547 — precedencia sobre Escenario 542)
    const prepaidCheck = validatePrepaidOrderUpdate({
      previousOrder,
      updates,
      idsToDelete,
      itemsToUpsert,
    });
    if ('error' in prepaidCheck) {
      return NextResponse.json(
        { success: false, code: prepaidCheck.code, error: prepaidCheck.error },
        { status: 409 }
      );
    }

    // 0.6. Candado Transaccional de Fecha de Entrega (Escenario 587 — antes de mutar order_items)
    const prevDeliveryDate = normalizeDateOnly(previousOrder?.delivery_date);
    let requestedDeliveryDate: string | null = prevDeliveryDate;
    if (updates && typeof updates === 'object' && updates.delivery_date !== undefined) {
      requestedDeliveryDate = normalizeDateOnly(updates.delivery_date);
      if (!requestedDeliveryDate) {
        return NextResponse.json(
          { success: false, error: 'Fecha de entrega inválida' },
          { status: 400 }
        );
      }
    }
    const didDeliveryDateChange = Boolean(
      requestedDeliveryDate && prevDeliveryDate !== requestedDeliveryDate
    );
    if (didDeliveryDateChange && isOrderLockedForDeliveryDateRatification(previousOrder)) {
      return NextResponse.json(
        {
          success: false,
          code: 'DELIVERY_DATE_LOCKED',
          error:
            'No se puede modificar la fecha de entrega de un pedido facturado, en corte o en estado cerrado/en alistamiento.',
        },
        { status: 409 }
      );
    }

    // 1. Ejecutar eliminaciones de ítems si existen
    if (Array.isArray(idsToDelete) && idsToDelete.length > 0) {
      console.log(`[Order Update API] Eliminando ${idsToDelete.length} ítems de la orden ${orderId}...`);
      const { error: delErr } = await supabaseAdmin
        .from('order_items')
        .delete()
        .in('id', idsToDelete);

      if (delErr) {
        console.error('[Order Update API] Error eliminando ítems:', delErr);
        return NextResponse.json(
          { success: false, error: `Error eliminando ítems: ${delErr.message}` }, 
          { status: 500 }
        );
      }
    }

    // 2. Ejecutar inserción / actualización de ítems si existen
    if (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0) {
      console.log(`[Order Update API] Guardando ${itemsToUpsert.length} ítems en lote...`);

      // Sanitizar ítems para enviar únicamente columnas físicas existentes en la tabla order_items
      const validOrderItemColumns = new Set([
        'id',
        'order_id',
        'product_id',
        'quantity',
        'unit_price',
        'picked_quantity',
        'quality_status',
        'unit',
        'nickname',
        'variant_label',
        'selected_options',
        'quality_notes'
      ]);

      const sanitizedItems = itemsToUpsert.map((item: any) => {
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(item)) {
          if (validOrderItemColumns.has(k) && v !== undefined) {
            clean[k] = v;
          }
        }
        if (clean.id === null || clean.id === '') {
          delete clean.id;
        }
        return clean;
      });

      const invalidQtyItem = sanitizedItems.find(
        (it) => it.quantity !== undefined && (!Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0)
      );
      if (invalidQtyItem) {
        return NextResponse.json(
          { success: false, error: 'Cantidad inválida: todos los productos del pedido deben tener cantidad mayor a 0.' },
          { status: 400 }
        );
      }

      const existingItems = sanitizedItems.filter((it) => Boolean(it.id));
      const newItems = sanitizedItems.filter((it) => !it.id);

      if (existingItems.length > 0) {
        const { error: upsertErr } = await supabaseAdmin
          .from('order_items')
          .upsert(existingItems);

        if (upsertErr) {
          console.error('[Order Update API] Error en upsert de ítems:', upsertErr);
          return NextResponse.json(
            { success: false, error: `Error actualizando ítems: ${upsertErr.message}` },
            { status: 500 }
          );
        }
      }

      if (newItems.length > 0) {
        const { error: insertErr } = await supabaseAdmin
          .from('order_items')
          .insert(newItems);

        if (insertErr) {
          console.error('[Order Update API] Error insertando nuevos ítems:', insertErr);
          return NextResponse.json(
            { success: false, error: `Error actualizando ítems: ${insertErr.message}` },
            { status: 500 }
          );
        }
      }
    }

    // 2.5. Re-consultar los ítems actualizados para auditoría post-lanzamiento y respuesta
    const { data: finalItems, error: fetchErr } = await supabaseAdmin
      .from('order_items')
      .select(`
        *,
        products (
          name, sku, accounting_id, unit_of_measure, weight_kg, image_url, iva_rate
        )
      `)
      .eq('order_id', orderId);

    if (fetchErr) {
      console.warn('[Order Update API] Advertencia al re-consultar ítems actualizados:', fetchErr);
    }

    // 3. Actualizar cabecera de la orden preservando forzosamente dispatch_snapshot si existe
    const existingLogistics: Record<string, any> =
      previousOrder?.logistics_data && typeof previousOrder.logistics_data === 'object'
        ? { ...(previousOrder.logistics_data as Record<string, any>) }
        : {};
    const existingSnapshot = extractDispatchSnapshot(existingLogistics, previousOrder?.created_at);
    const postLaunchDiffs = existingSnapshot
      ? computePostLaunchItemDiffs(
          ((previousOrder?.order_items as any[]) || []).map((pi: any) => ({
            id: pi.id,
            product_id: pi.product_id,
            quantity: pi.quantity,
          })),
          ((finalItems as any[]) || []).map((fi: any) => ({
            id: fi.id,
            product_id: fi.product_id,
            quantity: fi.quantity,
          }))
        )
      : [];

    let effectiveUpdates: Record<string, any> | null =
      updates && typeof updates === 'object' ? { ...updates } : null;

    if (existingSnapshot && (effectiveUpdates || postLaunchDiffs.length > 0)) {
      const incomingLogistics =
        effectiveUpdates?.logistics_data && typeof effectiveUpdates.logistics_data === 'object'
          ? effectiveUpdates.logistics_data
          : {};
      const mergedLogistics: Record<string, any> = {
        ...existingLogistics,
        ...incomingLogistics,
        dispatch_snapshot: existingSnapshot,
      };

      if (postLaunchDiffs.length > 0) {
        const prevAdjustments: PostLaunchAdjustmentEntry[] = Array.isArray(
          existingLogistics.post_launch_adjustments
        )
          ? existingLogistics.post_launch_adjustments
          : [];
        const adjustmentEntry: PostLaunchAdjustmentEntry = {
          adjusted_at: new Date().toISOString(),
          adjusted_by_id: auth.userId,
          adjusted_by_name: auth.actorName,
          reason: auditLog?.reason || 'Edición contable post-lanzamiento',
          diffs: postLaunchDiffs,
        };
        mergedLogistics.post_launch_adjustments = [...prevAdjustments, adjustmentEntry];
      }

      effectiveUpdates = {
        ...(effectiveUpdates || {}),
        logistics_data: mergedLogistics,
      };
    }

    // Escenario 587: Si cambia efectivamente delivery_date, liberar bahías y candado de fecha origen preservando dispatch_snapshot
    if (didDeliveryDateChange && effectiveUpdates && requestedDeliveryDate) {
      effectiveUpdates = {
        ...applyDeliveryDateChangeSpaceReset(effectiveUpdates, existingLogistics),
        delivery_date: requestedDeliveryDate,
      };
    } else if (effectiveUpdates && updates?.delivery_date !== undefined && requestedDeliveryDate) {
      effectiveUpdates = {
        ...effectiveUpdates,
        delivery_date: requestedDeliveryDate,
      };
    }

    if (effectiveUpdates && Object.keys(effectiveUpdates).length > 0) {
      const { error: orderErr } = await supabaseAdmin
        .from('orders')
        .update(effectiveUpdates)
        .eq('id', orderId);

      if (orderErr) {
        console.error('[Order Update API] Error actualizando orden:', orderErr);
        return NextResponse.json(
          { success: false, error: `Error en orden: ${orderErr.message}` }, 
          { status: 500 }
        );
      }
    }

    if (existingSnapshot && postLaunchDiffs.length > 0) {
      await insertAuditLogSafe(supabaseAdmin, {
        action: 'POST_LAUNCH_ACCOUNTING_EDIT',
        module: 'ORDERS',
        collaboratorId: auth.userId,
        collaboratorName: auth.actorName,
        details: {
          order_id: orderId,
          sequence_id: previousOrder?.sequence_id ?? null,
          reason: auditLog?.reason || 'Edición contable post-lanzamiento',
          diffs: postLaunchDiffs,
        },
      });
    }

    // 4. Inserción de registro de auditoría si se proveyó (columnas físicas reales)
    if (auditLog) {
      const { error: auditErr } = await supabaseAdmin
        .from('order_audit_logs')
        .insert([{
          order_id: orderId,
          action: auditLog.action || auditLog.change_type || 'modification',
          old_data: auditLog.old_data || null,
          new_data: auditLog.new_data || null
        }]);

      if (auditErr) {
        console.warn('[Order Update API] Advertencia al registrar log de auditoría:', auditErr);
      }
    }

    // 4.5. Rebalancear espacios de bodega en fila viva (fecha previa y fecha nueva si cambió)
    try {
      await rebalanceStagingSpacesForDates(supabaseAdmin, [
        prevDeliveryDate ?? previousOrder?.delivery_date,
        requestedDeliveryDate ?? updates?.delivery_date,
      ]);
    } catch (rebErr) {
      console.warn('[Order Update API] Advertencia rebalanceando espacios:', rebErr);
    }

    // 4.6. Escenario 544 + 587: Sincronización / Reverso atómico de employee_sale en inventory_movements para pedidos payroll_deduction
    try {
      const effectivePaymentMethod = effectiveUpdates?.payment_method ?? previousOrder?.payment_method;
      const effectiveStatus = effectiveUpdates?.status ?? previousOrder?.status;
      if (effectivePaymentMethod === 'payroll_deduction') {
        if (effectiveStatus === 'cancelled' || effectiveStatus === 'rejected') {
          await supabaseAdmin
            .from('inventory_movements')
            .delete()
            .eq('reference_type', 'employee_sale')
            .eq('reference_id', orderId);
        } else if (
          (Array.isArray(idsToDelete) && idsToDelete.length > 0) ||
          (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0) ||
          didDeliveryDateChange
        ) {
          const { data: currentOrderItems } = await supabaseAdmin
            .from('order_items')
            .select('id, product_id, quantity, unit, unit_price')
            .eq('order_id', orderId);

          const { data: whData } = await supabaseAdmin.from('warehouses').select('id').limit(1).maybeSingle();
          const warehouseId = whData?.id || null;
          const seqId = previousOrder?.sequence_id;
          const orderTag = seqId ? `#PED-${seqId}` : `#${String(orderId).slice(0, 6).toUpperCase()}`;
          const normEffDate = normalizeDateOnly(effectiveUpdates?.delivery_date ?? previousOrder?.delivery_date);
          const deliveryIso = normEffDate ? `${normEffDate}T17:00:00.000Z` : new Date().toISOString();
          const logData: Record<string, unknown> =
            (effectiveUpdates?.logistics_data as Record<string, unknown>) ??
            (previousOrder?.logistics_data as Record<string, unknown>) ??
            {};
          const collabId = (logData?.collaborator_id as string) || null;
          const collabName = (logData?.collaborator_name as string) || 'Colaborador FruFresco';
          const collabDoc = (logData?.collaborator_document_id as string) || 'S/N';

          await supabaseAdmin
            .from('inventory_movements')
            .delete()
            .eq('reference_type', 'employee_sale')
            .eq('reference_id', orderId);

          const rebuiltMovs = (currentOrderItems || [])
            .filter((it: any) => Number(it.quantity) > 0 && it.product_id !== STOREFRONT_CRATE_PRODUCT_ID)
            .map((it: any) => {
              const qtyNum = Number(it.quantity) || 0;
              const unitPrice = Number(it.unit_price) || 0;
              const lineTotal = Math.round(qtyNum * unitPrice);
              const uom = it.unit || 'Kg';
              return {
                product_id: it.product_id,
                warehouse_id: warehouseId,
                quantity: -qtyNum,
                type: 'exit',
                reference_type: 'employee_sale',
                reference_id: orderId,
                payroll_amount_cop: lineTotal,
                collaborator_id: collabId,
                notes: `[VENTA NÓMINA] Pedido ${orderTag} | Columna N: ${qtyNum.toFixed(2)} ${uom} | Empleado: ${collabName} (Doc: ${collabDoc}) | Valor Nómina: $${lineTotal.toLocaleString('es-CO')}`,
                created_at: deliveryIso,
              };
            });

          if (rebuiltMovs.length > 0) {
            const insRes = await supabaseAdmin.from('inventory_movements').insert(rebuiltMovs);
            if (insRes.error && insRes.error.code === '42703') {
              const stripped = rebuiltMovs.map(({ payroll_amount_cop: _a, collaborator_id: _c, ...rest }) => rest);
              await supabaseAdmin.from('inventory_movements').insert(stripped);
            }
          }
        }
      }
    } catch (empSyncErr) {
      console.warn('[Order Update API] Advertencia sincronizando employee_sale:', empSyncErr);
    }

    // 6. DETECCIÓN DE CAMBIOS & ENCOLAMIENTO DE REMISIÓN CORREGIDA (DIFF VISUAL)
    try {
      const prevItems: any[] = previousOrder?.order_items || [];
      const hasItemChanges = (Array.isArray(idsToDelete) && idsToDelete.length > 0) || 
                             (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0);

      const profileObj: any = Array.isArray(previousOrder?.profiles) ? (previousOrder?.profiles[0] || {}) : (previousOrder?.profiles || {});
      const targetEmail = (profileObj?.email || '').trim().toLowerCase();

      if (hasItemChanges && targetEmail) {
        const emailItems: OrderEmailItem[] = [];
        let runningSubtotal = 0;

        // A. Ítems vigentes (finalItems)
        (finalItems || []).forEach((fi: any) => {
          const matchingPrev = prevItems.find((pi: any) => pi.id === fi.id || (pi.product_id === fi.product_id && !fi.id));
          const unitPrice = Number(fi.unit_price) || 0;
          const qty = Number(fi.quantity) || 0;
          const lineTotal = unitPrice * qty;
          runningSubtotal += lineTotal;

          const isNew = !matchingPrev;
          const isQtyChanged = matchingPrev && Number(matchingPrev.quantity) !== qty;
          const isPriceChanged = matchingPrev && Number(matchingPrev.unit_price) !== unitPrice;
          const isModified = isQtyChanged || isPriceChanged;

          emailItems.push({
            sku: fi.products?.sku || fi.product_id?.slice(0, 8),
            name: fi.nickname || fi.products?.name || 'Producto',
            quantity: qty,
            unit: fi.products?.unit_of_measure || 'und',
            price: unitPrice,
            total: lineTotal,
            isAdded: isNew,
            isModified: isModified,
            oldQuantity: isModified ? matchingPrev.quantity : undefined,
            oldUnit: isModified ? (matchingPrev.products?.unit_of_measure || 'und') : undefined
          });
        });

        // B. Ítems eliminados (idsToDelete)
        prevItems.forEach((pi: any) => {
          if (idsToDelete.includes(pi.id)) {
            emailItems.push({
              sku: pi.products?.sku || pi.product_id?.slice(0, 8),
              name: pi.nickname || pi.products?.name || 'Producto',
              quantity: pi.quantity,
              unit: pi.products?.unit_of_measure || 'und',
              price: pi.unit_price,
              total: Number(pi.quantity) * Number(pi.unit_price),
              isDeleted: true
            });
          }
        });

        const friendlyOrderNumber = getFriendlyOrderId(previousOrder ? { id: previousOrder.id, created_at: previousOrder.created_at } : { id: orderId, created_at: new Date().toISOString() });
        const emailData = {
          client: profileObj?.company_name || profileObj?.contact_name || 'Cliente FruFresco',
          client_nit: profileObj?.nit || undefined,
          order_number: friendlyOrderNumber,
          client_po_number: previousOrder?.purchase_order_number || undefined,
          delivery_date: updates?.delivery_date || previousOrder?.delivery_date || 'A programar',
          delivery_slot: updates?.delivery_slot || previousOrder?.delivery_slot || '06:30 AM - 11:00 AM',
          delivery_address: updates?.shipping_address || previousOrder?.shipping_address || profileObj?.address || 'Dirección registrada',
          contact_phone: profileObj?.contact_phone || undefined,
          total_amount: updates?.total !== undefined ? updates.total : runningSubtotal,
          subtotal: runningSubtotal,
          tax: 0,
          items: emailItems,
          is_correction: true
        };

        const emailHtml = generateOrderConfirmationHtml(emailData);
        const emailText = generateOrderConfirmationText(emailData);

        if (isSandboxMode() && !isSandboxEmailAllowed(targetEmail)) {
          console.log(`[Order Update API][SANDBOX] Correo suprimido hacia ${targetEmail} (dominio no @sandbox.frufresco.co).`);
        } else {
          // Cancelar correos pendientes previos de esta misma orden para no enviar duplicados obsoletos
          await supabaseAdmin
            .from('mail')
            .update({ status: 'cancelled', error_message: 'Reemplazado por versión corregida' })
            .eq('to_email', targetEmail)
            .eq('status', 'pending');

          // Encolar con buffer de gracia de 2 minutos
          const graceBufferIso = new Date(Date.now() + 2 * 60 * 1000).toISOString();
          await supabaseAdmin
            .from('mail')
            .insert([{
              to_email: targetEmail,
              subject: `[PEDIDO CORREGIDO] Remisión Nº #${friendlyOrderNumber} - FruFresco`,
              message: { html: emailHtml, text: emailText },
              template: { name: 'order_correction', data: emailData },
              status: 'pending',
              next_retry_at: graceBufferIso
            }]);
            
          console.log(`[Order Update API] Remisión corregida encolada exitosamente para ${targetEmail} con buffer de 2 min.`);
        }
      }
    } catch (mailNotifyErr: any) {
      console.warn('[Order Update API] Advertencia al generar remisión de rectificación:', mailNotifyErr.message);
    }

    return NextResponse.json({
      success: true,
      orderId,
      items: finalItems || []
    });

  } catch (err: any) {
    console.error('[Order Update API] Error no controlado:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Error interno del servidor' }, 
      { status: 500 }
    );
  }
}
