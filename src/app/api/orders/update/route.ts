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
  getLaunchCutoffSettingKey,
  isOrderLaunchedForEditGuard,
  isPendingReleaseStatus,
  PENDING_RELEASE_STATUSES,
  PostLaunchAdjustmentEntry,
  resolveInitialOrderStatusForDeliveryDate,
  validateLaunchedOrderEditReason,
} from '@/lib/orders/dispatchSnapshot';
import {
  canCancelOrder,
  matchesOrderAdminTask,
  matchesOrderPendingMail,
  validateOrderCancellationInput,
} from '@/lib/orders/orderCancellation';
import { getBogotaDateString } from '@/lib/dateUtils';
import { validatePrepaidOrderUpdate } from '@/lib/orders/prepaidLock';
import {
  applyDeliveryDateChangeSpaceReset,
  isOrderLockedForDeliveryDateRatification,
  normalizeDateOnly,
} from '@/lib/orders/deliveryDatePrintGuard';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import { isOrderInvoiceRequiredForPrint } from '@/lib/orders/printDocRules';
import {
  isOrderAlreadyInvoiced,
  preserveInvoiceAdjustmentFields,
  applyInvoiceAdjustmentIfNeeded,
} from '@/lib/orders/postInvoiceAdjustmentGuard';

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
      auditLog,
      confirmLaunchedEdit = false,
      confirmCancelOrder = false,
      cancellation = null,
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
        id, sequence_id, created_at, profile_id, type, delivery_date, delivery_slot, shipping_address, admin_notes, special_notes,
        total, subtotal, tax, total_weight_kg, purchase_order_number, logistics_data, payment_method, payment_status, status, fulfillment_mode, delivery_fee, invoice_id, billing_cut_id,
        profiles (company_name, contact_name, contact_phone, email, nit, role, allow_off_agreement_purchases, override_parent_off_agreement, parent_id, is_active, logistics_data, document_type, print_invoice, is_corporate_parent),
        order_items (id, product_id, quantity, picked_quantity, unit, unit_price, nickname, variant_label, selected_options, products (name, sku, unit_of_measure))
      `;
    const prevOrderSelectFallback = `
        id, sequence_id, created_at, profile_id, type, delivery_date, delivery_slot, shipping_address, admin_notes,
        total, total_weight_kg, purchase_order_number, logistics_data, payment_method, payment_status, status, invoice_id, billing_cut_id,
        profiles (company_name, contact_name, contact_phone, email, nit, role, allow_off_agreement_purchases, override_parent_off_agreement, parent_id, is_active, logistics_data, document_type, print_invoice, is_corporate_parent),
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

    // 0.55. Rama dedicada pre-mutación para Cancelación Lógica Tipificada (Escenario 672)
    const isCancelRequest =
      typeof updates?.status === 'string' && updates.status.trim().toLowerCase() === 'cancelled';

    if (isCancelRequest) {
      const updateKeys = updates && typeof updates === 'object' ? Object.keys(updates) : [];
      const hasConcurrentFieldOrItemMutation =
        (Array.isArray(idsToDelete) && idsToDelete.length > 0) ||
        (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0) ||
        updateKeys.some((k) => k !== 'status');

      if (hasConcurrentFieldOrItemMutation) {
        return NextResponse.json(
          {
            success: false,
            code: 'CANCEL_CONCURRENT_MUTATION_FORBIDDEN',
            error: 'No se pueden modificar ítems ni otros campos del pedido simultáneamente al cancelarlo.',
          },
          { status: 400 }
        );
      }

      const cancelEligibility = canCancelOrder(previousOrder);
      if ('error' in cancelEligibility) {
        return NextResponse.json(
          { success: false, code: cancelEligibility.code, error: cancelEligibility.error },
          { status: 409 }
        );
      }

      const cancelValidation = validateOrderCancellationInput({
        reasonCode: cancellation?.reason_code,
        note: cancellation?.note,
        confirmed: confirmCancelOrder === true,
      });
      if ('error' in cancelValidation) {
        return NextResponse.json(
          { success: false, code: cancelValidation.code, error: cancelValidation.error },
          { status: 400 }
        );
      }

      const baseLogistics: Record<string, any> =
        previousOrder?.logistics_data && typeof previousOrder.logistics_data === 'object'
          ? { ...(previousOrder.logistics_data as Record<string, any>) }
          : {};
      delete baseLogistics.assigned_space_label;

      const cancelledAtIso = new Date().toISOString();
      const cancellationRecord = {
        reason_code: cancelValidation.reasonCode,
        reason_label: cancelValidation.reasonLabel,
        short_label: cancelValidation.shortLabel,
        note: cancelValidation.note,
        cancelled_by_id: auth.userId,
        cancelled_by_name: auth.actorName,
        cancelled_at: cancelledAtIso,
        previous_status: previousOrder?.status ?? null,
      };
      const nextLogistics: Record<string, any> = {
        ...baseLogistics,
        cancellation: cancellationRecord,
      };

      const { data: cancelledRows, error: cancelUpdateErr } = await supabaseAdmin
        .from('orders')
        .update({
          status: 'cancelled',
          warehouse_spaces: null,
          logistics_data: nextLogistics,
        })
        .eq('id', orderId)
        .in('status', [...PENDING_RELEASE_STATUSES])
        .select('id');

      if (cancelUpdateErr) {
        console.error('[Order Update API] Error cancelando pedido:', cancelUpdateErr);
        return NextResponse.json(
          { success: false, error: `Error cancelando pedido: ${cancelUpdateErr.message}` },
          { status: 500 }
        );
      }

      if (!cancelledRows || cancelledRows.length === 0) {
        return NextResponse.json(
          {
            success: false,
            code: 'ORDER_STATUS_CONFLICT',
            error: 'El pedido cambió de estado concurrentemente y ya no puede cancelarse.',
          },
          { status: 409 }
        );
      }

      // Auditoría única
      try {
        await supabaseAdmin.from('order_audit_logs').insert([
          {
            order_id: orderId,
            action: 'cancellation',
            old_data: {
              status: previousOrder?.status ?? null,
              delivery_date: previousOrder?.delivery_date ?? null,
              total: previousOrder?.total ?? null,
            },
            new_data: {
              status: 'cancelled',
              cancellation: cancellationRecord,
            },
          },
        ]);
      } catch (orderAuditErr) {
        console.warn('[Order Update API] Advertencia en order_audit_logs al cancelar:', orderAuditErr);
      }

      try {
        await insertAuditLogSafe(supabaseAdmin, {
          action: 'CANCEL_ORDER',
          module: 'ORDERS',
          collaboratorId: auth.userId,
          collaboratorName: auth.actorName,
          details: {
            order_id: orderId,
            sequence_id: previousOrder?.sequence_id ?? null,
            created_at: previousOrder?.created_at ?? null,
            reason: cancelValidation.note
              ? `${cancelValidation.reasonLabel} — ${cancelValidation.note}`
              : cancelValidation.reasonLabel,
            reason_code: cancelValidation.reasonCode,
            reason_label: cancelValidation.reasonLabel,
            note: cancelValidation.note,
            previous_status: previousOrder?.status ?? null,
          },
        });
      } catch (auditSafeErr) {
        console.warn('[Order Update API] Advertencia en insertAuditLogSafe al cancelar:', auditSafeErr);
      }

      // Rebalancear bahías de bodega
      try {
        await rebalanceStagingSpacesForDates(supabaseAdmin, [previousOrder?.delivery_date]);
      } catch (rebErr) {
        console.warn('[Order Update API] Advertencia rebalanceando espacios tras cancelar:', rebErr);
      }

      // Reversar employee_sale si aplica
      try {
        if (previousOrder?.payment_method === 'payroll_deduction') {
          await supabaseAdmin
            .from('inventory_movements')
            .delete()
            .eq('reference_type', 'employee_sale')
            .eq('reference_id', orderId);
        }
      } catch (empCancelErr) {
        console.warn('[Order Update API] Advertencia reversando employee_sale tras cancelar:', empCancelErr);
      }

      // Cerrar tareas urgentes abiertas en admin_tasks (ej. Pedido B $0)
      try {
        let tasksRes: any = await supabaseAdmin
          .from('admin_tasks')
          .select('id, title, description, related_entity_id')
          .neq('status', 'completed');

        if (tasksRes.error && tasksRes.error.code === '42703') {
          tasksRes = await supabaseAdmin
            .from('admin_tasks')
            .select('id, title, description')
            .neq('status', 'completed');
        }

        if (!tasksRes.error && Array.isArray(tasksRes.data)) {
          const matchingTaskIds = tasksRes.data
            .filter((t: any) =>
              matchesOrderAdminTask(t, { orderId, sequenceId: previousOrder?.sequence_id })
            )
            .map((t: any) => t.id)
            .filter(Boolean);

          if (matchingTaskIds.length > 0) {
            await supabaseAdmin
              .from('admin_tasks')
              .update({ status: 'completed' })
              .in('id', matchingTaskIds);
          }
        }
      } catch (tasksErr) {
        console.warn('[Order Update API] Advertencia cerrando admin_tasks al cancelar:', tasksErr);
      }

      // Marcar como 'ignored' únicamente los correos pendientes de ESTE pedido en public.mail
      try {
        const profileObj: any = Array.isArray(previousOrder?.profiles)
          ? previousOrder.profiles[0] || {}
          : previousOrder?.profiles || {};
        const targetEmail = String(profileObj?.email || '').trim().toLowerCase();
        if (targetEmail) {
          const friendlyId = getFriendlyOrderId({
            id: previousOrder?.id || orderId,
            sequence_id: previousOrder?.sequence_id,
            created_at: previousOrder?.created_at,
          });
          const { data: pendingMails, error: mailFetchErr } = await supabaseAdmin
            .from('mail')
            .select('id, subject, template')
            .eq('to_email', targetEmail)
            .eq('status', 'pending');

          if (mailFetchErr) {
            console.warn('[Order Update API] Error consultando cola mail al cancelar:', mailFetchErr);
          } else if (Array.isArray(pendingMails) && pendingMails.length > 0) {
            const matchingMailIds = pendingMails
              .filter((row: any) =>
                matchesOrderPendingMail(row, {
                  sequenceId: previousOrder?.sequence_id,
                  friendlyId,
                })
              )
              .map((row: any) => row.id)
              .filter(Boolean);

            if (matchingMailIds.length > 0) {
              const { error: mailUpdErr } = await supabaseAdmin
                .from('mail')
                .update({
                  status: 'ignored',
                  error_message: 'Pedido cancelado antes de envío',
                })
                .in('id', matchingMailIds);
              if (mailUpdErr) {
                console.warn('[Order Update API] Error marcando mail como ignored al cancelar:', mailUpdErr);
              }
            }
          }
        }
      } catch (mailCancelErr) {
        console.warn('[Order Update API] Advertencia cancelando correos pendientes en mail:', mailCancelErr);
      }

      return NextResponse.json({
        success: true,
        orderId,
        status: 'cancelled',
        logistics_data: nextLogistics,
        cancellation: cancellationRecord,
      });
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

    // 0.7. Compuerta Pre-Mutación para pedidos ya lanzados o facturados (Escenario 669)
    // Solo se activa cuando hay mutación real de ítems/cantidades/precios (no bloquea contingency-print ni DeliveryDatePrintGuardModal).
    const hasRequestedItemMutation =
      (Array.isArray(idsToDelete) && idsToDelete.length > 0) ||
      (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0);
    let validatedLaunchedReason: string | null = null;
    if (hasRequestedItemMutation && isOrderLaunchedForEditGuard(previousOrder)) {
      if (confirmLaunchedEdit !== true) {
        return NextResponse.json(
          {
            success: false,
            code: 'LAUNCHED_ORDER_CONFIRMATION_REQUIRED',
            error:
              'Este pedido ya fue lanzado o facturado. Confirma explícitamente la modificación antes de alterar cantidades o ítems.',
          },
          { status: 409 }
        );
      }
      const reasonCheck = validateLaunchedOrderEditReason(auditLog?.reason);
      if ('error' in reasonCheck) {
        return NextResponse.json(
          {
            success: false,
            code: 'LAUNCHED_ORDER_REASON_REQUIRED',
            error: reasonCheck.error,
          },
          { status: 400 }
        );
      }
      validatedLaunchedReason = reasonCheck.reason;
    }

    // 1. Ejecutar eliminaciones de ítems si existen
    if (Array.isArray(idsToDelete) && idsToDelete.length > 0) {
      console.log(`[Order Update API] Eliminando ${idsToDelete.length} ítems de la orden ${orderId}...`);
      const { error: delErr } = await supabaseAdmin
        .from('order_items')
        .delete()
        .eq('order_id', orderId)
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

      // Escenario 636 §5: Blindaje de edición contra mezcla $0 o fuera de acuerdo en clientes Solo Convenio
      if (newItems.length > 0 && previousOrder?.profile_id) {
        const prevProfile = Array.isArray(previousOrder.profiles) ? previousOrder.profiles[0] : previousOrder.profiles;
        const prevLog = previousOrder.logistics_data || {};
        const isB2C = previousOrder.type === 'b2c' || prevProfile?.role === 'b2c_client';
        const isReplacement = Boolean(prevLog.is_replacement);
        const isGift = Boolean(prevLog.is_gift_remission) || isGiftRemissionProfile(prevProfile);
        const isOffAgreementSplit = Boolean(prevLog.is_off_agreement_split);
        const prevProductIds = new Set(
          (previousOrder.order_items || []).map((it: any) => String(it.product_id))
        );
        const newZeroOffCandidates = newItems.filter(
          (it: any) =>
            !prevProductIds.has(String(it.product_id)) &&
            String(it.product_id) !== STOREFRONT_CRATE_PRODUCT_ID &&
            Number(it.unit_price || 0) <= 0
        );

        if (newZeroOffCandidates.length > 0 && !isB2C && !isReplacement && !isGift && !isOffAgreementSplit) {
          const deliveryStr = String(updates?.delivery_date || previousOrder.delivery_date || '').trim() || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
          const pricingRes = await resolveAgreementPricingServer(
            String(previousOrder.profile_id),
            deliveryStr,
            'B2B'
          );
          const pricingData = pricingRes?.data;
          if (pricingRes.status === 200 && (pricingData?.activeAgreement || pricingData?.hasAssignedAgreement)) {
            if (pricingData?.allowOffAgreementPurchases === false) {
              return NextResponse.json(
                {
                  success: false,
                  error: 'Acuerdo Cerrado (Solo Convenio): no se permite agregar ítems fuera de acuerdo en $0.',
                },
                { status: 400 }
              );
            }
            return NextResponse.json(
              {
                success: false,
                error: 'No se permite mezclar ítems nuevos fuera de acuerdo a $0 dentro de un Pedido A de acuerdo. Crea una Remisión $0 aparte desde Nuevo Pedido.',
              },
              { status: 400 }
            );
          }
        }
      }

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
    const isAlreadyInvoiced = isOrderAlreadyInvoiced({
      invoice_id: previousOrder?.invoice_id,
      billing_cut_id: previousOrder?.billing_cut_id,
      logistics_data: existingLogistics,
    });
    const normalizedPrevStatus = String(previousOrder?.status || '').trim().toLowerCase();
    const isActiveOperationalOrder =
      !isPendingReleaseStatus(previousOrder?.status) &&
      normalizedPrevStatus !== 'cancelled' &&
      normalizedPrevStatus !== 'rejected';
    const shouldTrackPostAdjustments = Boolean(existingSnapshot || isAlreadyInvoiced || isActiveOperationalOrder);
    const postLaunchDiffs =
      shouldTrackPostAdjustments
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

    const prevItemById = new Map<string, any>(
      ((previousOrder?.order_items as any[]) || []).map((pi: any) => [String(pi.id), pi])
    );
    const hasPriceOrAttrItemChanges =
      (Array.isArray(idsToDelete) && idsToDelete.length > 0) ||
      ((finalItems as any[]) || []).some((fi: any) => {
        const prev = prevItemById.get(String(fi.id));
        if (!prev) return true;
        return (
          Number(prev.quantity || 0) !== Number(fi.quantity || 0) ||
          Number(prev.unit_price || 0) !== Number(fi.unit_price || 0) ||
          String(prev.unit || '') !== String(fi.unit || '') ||
          String(prev.variant_label || '') !== String(fi.variant_label || '') ||
          String(prev.nickname || '') !== String(fi.nickname || '')
        );
      });
    const hasAnyItemMutation = postLaunchDiffs.length > 0 || hasPriceOrAttrItemChanges;

    let effectiveUpdates: Record<string, any> | null =
      updates && typeof updates === 'object' ? { ...updates } : null;

    let finalLogisticsData: Record<string, any> = { ...existingLogistics };

    const existingPostLaunchAdjustments: PostLaunchAdjustmentEntry[] = Array.isArray(
      existingLogistics.post_launch_adjustments
    )
      ? existingLogistics.post_launch_adjustments
      : [];

    if ((existingSnapshot || isAlreadyInvoiced || existingPostLaunchAdjustments.length > 0 || postLaunchDiffs.length > 0) && (effectiveUpdates || hasAnyItemMutation)) {
      const incomingLogistics =
        effectiveUpdates?.logistics_data && typeof effectiveUpdates.logistics_data === 'object'
          ? effectiveUpdates.logistics_data
          : {};
      let mergedLogistics: Record<string, any> = {
        ...existingLogistics,
        ...incomingLogistics,
        ...(existingSnapshot ? { dispatch_snapshot: existingSnapshot } : {}),
        ...(existingPostLaunchAdjustments.length > 0
          ? { post_launch_adjustments: existingPostLaunchAdjustments }
          : {}),
        ...(existingLogistics.requires_remission_reprint !== undefined
          ? {
              requires_remission_reprint: existingLogistics.requires_remission_reprint,
              requires_remission_reprint_at: existingLogistics.requires_remission_reprint_at ?? null,
              requires_remission_reprint_reason: existingLogistics.requires_remission_reprint_reason ?? null,
            }
          : {}),
        ...preserveInvoiceAdjustmentFields(existingLogistics),
      };

      if (shouldTrackPostAdjustments && postLaunchDiffs.length > 0) {
        const adjustmentEntry: PostLaunchAdjustmentEntry = {
          adjusted_at: new Date().toISOString(),
          adjusted_by_id: auth.userId,
          adjusted_by_name: auth.actorName,
          reason: validatedLaunchedReason || auditLog?.reason || 'Edición contable post-lanzamiento',
          diffs: postLaunchDiffs,
        };
        mergedLogistics.post_launch_adjustments = [...existingPostLaunchAdjustments, adjustmentEntry];
      }

      const isFacImpExempt = isOrderInvoiceRequiredForPrint({
        ...previousOrder,
        order_items: (finalItems as any[]) || previousOrder?.order_items || [],
      } as any);
      if (existingSnapshot && hasAnyItemMutation && !isFacImpExempt) {
        mergedLogistics.requires_remission_reprint = true;
        mergedLogistics.requires_remission_reprint_at = new Date().toISOString();
        mergedLogistics.requires_remission_reprint_reason =
          auditLog?.reason || 'Edición posterior a impresión/corte';
      }

      mergedLogistics = applyInvoiceAdjustmentIfNeeded(mergedLogistics, {
        hasAnyItemMutation,
        isAlreadyInvoiced,
        nowIso: new Date().toISOString(),
        actorName: auth.actorName,
        reason: auditLog?.reason || 'Edición posterior a facturación',
        diffs: postLaunchDiffs,
      });

      finalLogisticsData = mergedLogistics;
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

    if (effectiveUpdates?.logistics_data && typeof effectiveUpdates.logistics_data === 'object') {
      finalLogisticsData = effectiveUpdates.logistics_data;
    }

    // Escenario 665: Auto-promoción de pedidos sin lanzar cuando cambia delivery_date a HOY o fecha con corte cerrado,
    // y sello inmutable de promoted_to_purchase_at al transicionar a 'para_compra'.
    const wasPendingRelease = isPendingReleaseStatus(previousOrder?.status);
    const requestedStatusNorm =
      typeof effectiveUpdates?.status === 'string'
        ? effectiveUpdates.status.trim().toLowerCase()
        : null;

    if (
      wasPendingRelease &&
      didDeliveryDateChange &&
      requestedDeliveryDate &&
      requestedStatusNorm !== 'cancelled' &&
      requestedStatusNorm !== 'rejected'
    ) {
      const todayBogota = getBogotaDateString();
      let hasLaunchCutoffForDate = false;
      if (requestedDeliveryDate > todayBogota) {
        const { data: cutoffRow, error: cutoffErr } = await supabaseAdmin
          .from('app_settings')
          .select('value')
          .eq('key', getLaunchCutoffSettingKey(requestedDeliveryDate))
          .maybeSingle();

        if (cutoffErr) {
          console.error('[Order Update API] Error consultando corte operativo:', cutoffErr);
          return NextResponse.json(
            { success: false, error: `Error consultando corte operativo: ${cutoffErr.message}` },
            { status: 500 }
          );
        }

        if (typeof cutoffRow?.value === 'string' && cutoffRow.value.trim()) {
          try {
            const parsed = JSON.parse(cutoffRow.value);
            if (typeof parsed?.launched_at === 'string' && parsed.launched_at.trim().length > 0) {
              hasLaunchCutoffForDate = true;
            }
          } catch {
            hasLaunchCutoffForDate = false;
          }
        }
      }

      if (
        resolveInitialOrderStatusForDeliveryDate({
          deliveryDate: requestedDeliveryDate,
          todayBogota,
          hasLaunchCutoffForDate,
        }) === 'para_compra'
      ) {
        effectiveUpdates = {
          ...(effectiveUpdates || {}),
          status: 'para_compra',
        };
      }
    }

    const nextStatusNorm =
      typeof effectiveUpdates?.status === 'string'
        ? effectiveUpdates.status.trim().toLowerCase()
        : String(previousOrder?.status || '').trim().toLowerCase();

    if (wasPendingRelease && nextStatusNorm === 'para_compra') {
      const baseLogistics =
        effectiveUpdates?.logistics_data && typeof effectiveUpdates.logistics_data === 'object'
          ? effectiveUpdates.logistics_data
          : existingLogistics;
      const existingPromotedRaw =
        typeof existingLogistics?.promoted_to_purchase_at === 'string'
          ? existingLogistics.promoted_to_purchase_at.trim()
          : '';
      const hasValidExistingPromoted =
        Boolean(existingPromotedRaw) && Number.isFinite(new Date(existingPromotedRaw).getTime());

      const stampedLogistics: Record<string, any> = {
        ...(didDeliveryDateChange ? {} : existingLogistics),
        ...baseLogistics,
        promoted_to_purchase_at: hasValidExistingPromoted
          ? existingPromotedRaw
          : new Date().toISOString(),
      };

      effectiveUpdates = {
        ...(effectiveUpdates || {}),
        logistics_data: stampedLogistics,
      };
      finalLogisticsData = stampedLogistics;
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
          reason: validatedLaunchedReason || auditLog?.reason || 'Edición contable post-lanzamiento',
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

    // 4.6. Escenario 544 + 695: Sincronización / Reverso atómico de employee_sale en inventory_movements para pedidos payroll_deduction
    const effectivePaymentMethod = effectiveUpdates?.payment_method ?? previousOrder?.payment_method;
    const effectiveStatus = effectiveUpdates?.status ?? previousOrder?.status;
    if (effectivePaymentMethod === 'payroll_deduction') {
      if (effectiveStatus === 'cancelled' || effectiveStatus === 'rejected') {
        const { error: delCancelErr } = await supabaseAdmin
          .from('inventory_movements')
          .delete()
          .eq('reference_type', 'employee_sale')
          .eq('reference_id', orderId);
        if (delCancelErr) {
          return NextResponse.json({ error: `Error revirtiendo Columna N al cancelar: ${delCancelErr.message}` }, { status: 500 });
        }
      } else {
        const prevCollabId = (previousOrder?.logistics_data as Record<string, unknown> | undefined)?.collaborator_id;
        const nextCollabId = (effectiveUpdates?.logistics_data as Record<string, unknown> | undefined)?.collaborator_id;
        const collabChanged = nextCollabId !== undefined && nextCollabId !== prevCollabId;
        const priceOrTotalChanged =
          (effectiveUpdates?.total !== undefined && effectiveUpdates.total !== previousOrder?.total) ||
          (Array.isArray(itemsToUpsert) && itemsToUpsert.some((it: any) => it?.unit_price !== undefined));

        if (
          (Array.isArray(idsToDelete) && idsToDelete.length > 0) ||
          (Array.isArray(itemsToUpsert) && itemsToUpsert.length > 0) ||
          didDeliveryDateChange ||
          collabChanged ||
          priceOrTotalChanged
        ) {
          const { data: currentOrderItems } = await supabaseAdmin
            .from('order_items')
            .select('id, product_id, quantity, unit, unit_price')
            .eq('order_id', orderId);

          const { data: whData } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('is_active', true)
            .eq('is_inventory_enabled', true)
            .order('id', { ascending: true })
            .limit(1)
            .maybeSingle();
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

          // Respaldo previo para compensación atómica si falla el re-insert
          const { data: backupMovs } = await supabaseAdmin
            .from('inventory_movements')
            .select('product_id, warehouse_id, quantity, type, reference_type, reference_id, payroll_amount_cop, collaborator_id, notes, created_at')
            .eq('reference_type', 'employee_sale')
            .eq('reference_id', orderId);

          const { error: delOldErr } = await supabaseAdmin
            .from('inventory_movements')
            .delete()
            .eq('reference_type', 'employee_sale')
            .eq('reference_id', orderId);

          if (delOldErr) {
            return NextResponse.json({ error: `Error actualizando Columna N: ${delOldErr.message}` }, { status: 500 });
          }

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
            if (insRes.error) {
              if (Array.isArray(backupMovs) && backupMovs.length > 0) {
                await supabaseAdmin.from('inventory_movements').insert(backupMovs);
              }
              return NextResponse.json(
                { error: `Error reconstruyendo Columna N: ${insRes.error.message}` },
                { status: 500 }
              );
            }
          }
        }
      }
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
      items: finalItems || [],
      requiresRemissionReprint: Boolean(finalLogisticsData?.requires_remission_reprint),
      requiresInvoiceAdjustment: Boolean(finalLogisticsData?.requires_invoice_adjustment),
      logistics_data: finalLogisticsData,
    });

  } catch (err: any) {
    console.error('[Order Update API] Error no controlado:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Error interno del servidor' }, 
      { status: 500 }
    );
  }
}
