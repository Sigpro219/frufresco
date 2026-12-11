import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';

function getSupabaseAdmin() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false }
  });
}

export async function POST(req: Request) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const auth = await verifyStaffBearer(req, supabaseAdmin);
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { draftId, clientId, clientType, deliveryDate, deliverySlot, address, notes, items, channel, originSource, documentUrl } = body;

    let finalDocumentUrl = documentUrl || body.attachmentUrl || null;
    if (!finalDocumentUrl && draftId) {
      try {
        const { data: draftData } = await supabaseAdmin
          .from('order_drafts')
          .select('extracted_items')
          .eq('id', draftId)
          .single();

        if (draftData?.extracted_items && Array.isArray(draftData.extracted_items)) {
          const meta = draftData.extracted_items.find((i: any) => i.isMetadata);
          finalDocumentUrl = meta?.attachmentUrl || meta?.attachments?.[0]?.url || null;
        }
      } catch (docErr) {
        console.warn('[Approve Email Draft] Notice extracting attachment url from draft:', docErr);
      }
    }

    if (!clientId) {
      return NextResponse.json({ error: 'Cliente es requerido para aprobar la orden' }, { status: 400 });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'La orden debe contener al menos un producto' }, { status: 400 });
    }
    const zeroQtyItem = items.find((it: any) => !Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0);
    if (zeroQtyItem) {
      return NextResponse.json(
        { error: `Cantidad inválida (<= 0) en "${zeroQtyItem.name || zeroQtyItem.product_name || 'producto'}". Todas las líneas deben ser mayores a 0.` },
        { status: 400 }
      );
    }

    // 1. Fetch client details to ensure profile exists
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', clientId)
      .single();

    if (profileErr || !profile) {
      return NextResponse.json({ error: `Cliente con ID ${clientId} no encontrado` }, { status: 404 });
    }

    // Consultar metadatos de los productos para paridad fiscal (IVA) y logística (Peso Kilos)
    const productIds = items.map((i: any) => i.productId || i.product_id || i.id).filter(Boolean);
    const { data: dbProducts } = await supabaseAdmin
      .from('products')
      .select('id, name, unit_of_measure, weight_kg, iva_rate')
      .in('id', productIds);
    const productsMap = new Map((dbProducts || []).map((p: any) => [p.id, p]));

    // Consultar características y notas de alistamiento maestras del cliente/matriz (product_nicknames)
    const nicknameClientIds = [clientId, profile.parent_id].filter(Boolean);
    const nicknamesMap = new Map<string, { picking_note?: string | null; preferred_options?: Record<string, any> | null }>();
    if (nicknameClientIds.length > 0 && productIds.length > 0) {
      const { data: excRows } = await supabaseAdmin
        .from('product_nicknames')
        .select('customer_id, product_id, picking_note, preferred_options')
        .in('customer_id', nicknameClientIds)
        .in('product_id', productIds);
      (excRows || []).forEach((row: any) => {
        if (row.customer_id && row.product_id) {
          nicknamesMap.set(`${row.customer_id}::${row.product_id}`, row);
        }
      });
    }

    let parentProfile: any = null;
    if (profile.parent_id) {
      const { data: pProf } = await supabaseAdmin
        .from('profiles')
        .select('id, company_name, razon_social, document_type, pricing_model_id, logistics_data')
        .eq('id', profile.parent_id)
        .maybeSingle();
      parentProfile = pProf;
    }

    const isGiftRemission = isGiftRemissionProfile(profile, parentProfile);
    const isB2C = profile.role === 'b2c_client' || clientType === 'b2c_client' || clientType === 'b2c';

    // Escenario 437 & 479 SDD: Resolver tarifas del Acuerdo Comercial oficial del cliente
    let contractPrices: Record<string, number> = {};
    let hasAssignedAgreement = false;
    let isExpiredOver30Days = false;
    let isUnpricedNoAgreement = false;
    let agreementProductIdsSet = new Set<string>();
    try {
      const todayBogota = getBogotaDateString();
      const pricingUrl = new URL('/api/orders/resolve-agreement-pricing', req.url);
      pricingUrl.searchParams.set('client_id', clientId);
      pricingUrl.searchParams.set('order_date', todayBogota);
      if (deliveryDate) pricingUrl.searchParams.set('delivery_date', deliveryDate);
      pricingUrl.searchParams.set('client_type', isB2C ? 'B2C' : 'B2B');
      const pricingRes = await fetch(pricingUrl.toString());
      if (pricingRes.ok) {
        const pData = await pricingRes.json();
        contractPrices = pData.contractPrices || {};
        hasAssignedAgreement = Boolean(pData.activeAgreement || pData.candidateAgreement);
        isExpiredOver30Days = Boolean(pData.isExpiredOver30Days);
        isUnpricedNoAgreement = Boolean(pData.isUnpricedNoAgreement);
        agreementProductIdsSet = new Set<string>(Array.isArray(pData.agreementProductIds) ? pData.agreementProductIds : []);
      }
    } catch (e) {
      console.warn('Error resolviendo precios de acuerdo en approve route:', e);
    }

    // Calcular subtotales, IVA y Peso acumulado idéntico a create/page.tsx
    let totalTax = 0;
    let totalWeightKg = 0;
    let totalGross = 0;

    const formattedItems = items.map((item: any) => {
      const pId = item.productId || item.product_id || item.id;
      const dbProd = productsMap.get(pId);
      
      // Escenario 437 & 479 SDD: Prevalencia incondicional del Acuerdo Comercial oficial y $0 fuera de convenio / > 30d
      let unitPrice = 0;
      if (isGiftRemission) {
        // Escenario 465-B: Si MATRIZ OBSEQUIOS tiene Modelo Corporativo con costo en contractPrices, preservarlo en BD; si es muestra, $0.
        unitPrice = (contractPrices[pId] !== undefined && contractPrices[pId] !== null && Number(contractPrices[pId]) > 0)
          ? Number(contractPrices[pId])
          : 0;
      } else if (hasAssignedAgreement) {
        if (isExpiredOver30Days) {
          unitPrice = 0;
        } else if (agreementProductIdsSet.size > 0 && !agreementProductIdsSet.has(pId)) {
          unitPrice = 0;
        } else if (contractPrices[pId] !== undefined && contractPrices[pId] !== null) {
          unitPrice = Number(contractPrices[pId]);
        } else {
          unitPrice = 0;
        }
      } else if (contractPrices[pId] !== undefined && contractPrices[pId] !== null && Number(contractPrices[pId]) > 0) {
        unitPrice = Number(contractPrices[pId]);
      } else {
        unitPrice = 0; // Escenario 521 (F7): Fail-closed — nunca heredar precio OCR sin tarifa oficial
      }

      const qty = Number(item.quantity || item.qty || 1);
      const itemTotal = unitPrice * qty;
      totalGross += itemTotal;

      // Paridad Fiscal: IVA según tarifa del producto (19%, 5% o exento 0%)
      const rate = isGiftRemission ? 0 : (dbProd?.iva_rate !== null && dbProd?.iva_rate !== undefined ? Number(dbProd.iva_rate) : 0);
      if (rate > 0) {
        totalTax += itemTotal * (rate / (100 + rate));
      }

      // Paridad Logística: Cubicación de peso en Kilos para transporte
      const unit = (item.unit || item.unit_of_measure || dbProd?.unit_of_measure || 'Kg').toLowerCase().trim();
      const isKgUnit = ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos', 'kg.'].includes(unit);
      const isLibraUnit = ['libra', 'libras', 'lb', 'lbs', '500g'].includes(unit);
      let weightFactor = 1.0;
      if (isKgUnit) {
        weightFactor = 1.0;
      } else if (isLibraUnit) {
        weightFactor = 0.5;
      } else if (dbProd?.weight_kg && Number(dbProd.weight_kg) > 0) {
        weightFactor = Number(dbProd.weight_kg);
      } else {
        weightFactor = 1.0;
      }
      totalWeightKg += qty * weightFactor;

      const exc = nicknamesMap.get(`${clientId}::${pId}`)
        || (profile.parent_id ? nicknamesMap.get(`${profile.parent_id}::${pId}`) : undefined);
      const mergedSelectedOpts: Record<string, any> = {
        ...(exc?.preferred_options && typeof exc.preferred_options === 'object' ? exc.preferred_options : {}),
        ...(item.selected_options && typeof item.selected_options === 'object' ? item.selected_options : {})
      };
      if (exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
        const hasPicking =
          mergedSelectedOpts.nota_alistamiento ||
          mergedSelectedOpts['Nota alistamiento'] ||
          mergedSelectedOpts['Nota de alistamiento'] ||
          mergedSelectedOpts.picking_note ||
          mergedSelectedOpts.nota_picking;
        if (!hasPicking) {
          mergedSelectedOpts.nota_alistamiento = exc.picking_note.trim();
        }
      }

      return {
        product_id: pId,
        quantity: qty,
        unit: item.unit || item.unit_of_measure || dbProd?.unit_of_measure || 'Kg',
        unit_price: unitPrice,
        variant_label: item.observations || item.notes || item.variant_label || null,
        selected_options: Object.keys(mergedSelectedOpts).length > 0 ? mergedSelectedOpts : null
      };
    });

    const hasZeroPriceB2B = !isB2C && !isGiftRemission && formattedItems.some((it: any) => Number(it.unit_price || 0) <= 0);
    const taxes = (isGiftRemission && totalGross === 0) ? 0 : Math.round(totalTax * 100) / 100;
    const subtotal = (isGiftRemission && totalGross === 0) ? 0 : Math.round((totalGross - taxes) * 100) / 100;
    const shippingFee = 0;
    const totalAmount = (isGiftRemission && totalGross === 0) ? 0 : (totalGross + shippingFee);
    const roundedWeight = Math.round(totalWeightKg * 1000) / 1000;

    // 2. Insert order header into 'orders' table
    const baseAdminNotes = notes || `Pedido ingresado desde Borrador de Correo ID: ${draftId || 'N/A'}`;
    const unpricedPrefix = isUnpricedNoAgreement
      ? '[SIN ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL]'
      : '[DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL]';
    const orderData: any = {
      profile_id: clientId,
      type: (clientType === 'b2c_client' || profile.role === 'b2c_client' || profile.role === 'b2c') ? 'b2c' : 'b2b',
      document_type: isB2C ? 'remission' : (profile.document_type || 'remission'),
      remission_with_prices: isB2C ? true : (profile.remission_with_prices !== false),
      status: 'pending_approval',
      subtotal: subtotal,
      tax: taxes,
      total: totalAmount,
      total_weight_kg: roundedWeight,
      payment_status: isGiftRemission ? 'Exonerado' : 'Pendiente',
      payment_method: isGiftRemission ? 'obsequio_cortesia' : 'Crédito B2B',
      delivery_date: deliveryDate || getBogotaDateString(),
      delivery_slot: deliverySlot || 'AM',
      shipping_address: address || profile.address || 'Bogotá',
      admin_notes: isGiftRemission
        ? `[REMISIÓN DE OBSEQUIO / CORTESÍA $0 COP] ${baseAdminNotes}`
        : hasZeroPriceB2B
          ? `${unpricedPrefix} ${baseAdminNotes}`
          : baseAdminNotes,
      logistics_data: {
        ...(isGiftRemission ? { is_gift_remission: true } : {}),
        ...(hasZeroPriceB2B ? {
          document_type_override: 'remission',
          remission_with_prices_override: false,
          is_off_agreement_split: true,
          off_agreement_priced: false,
          unpriced_reason: isUnpricedNoAgreement ? 'no_agreement' : (isExpiredOver30Days ? 'expired_over_30d' : 'off_agreement')
        } : {}),
        created_by_id: auth.userId,
        created_by_name: auth.actorName,
        created_by_email: auth.actorEmail,
      },
      origin_source: originSource || 'email',
      document_url: finalDocumentUrl
    };

    const { data: newOrder, error: orderErr } = await supabaseAdmin
      .from('orders')
      .insert([orderData])
      .select()
      .single();

    if (orderErr) {
      console.error('[Approve Email Draft] Error inserting order header:', orderErr);
      return NextResponse.json({ error: `Error al crear cabecera de orden: ${orderErr.message}` }, { status: 500 });
    }

    // 3. Insert order items into 'order_items' table
    const orderItemsToInsert = formattedItems.map((itm: any) => ({
      order_id: newOrder.id,
      ...itm
    }));

    const { error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .insert(orderItemsToInsert);

    if (itemsErr) {
      console.error('[Approve Email Draft] Error inserting order items:', itemsErr);
      // Clean up order if items insertion failed
      await supabaseAdmin.from('orders').delete().eq('id', newOrder.id);
      return NextResponse.json({ error: `Error al guardar ítems del pedido: ${itemsErr.message}` }, { status: 500 });
    }

    try {
      await rebalanceStagingSpacesForDates(supabaseAdmin, [orderData.delivery_date]);
    } catch (rebErr) {
      console.warn('[Approve Email Draft] Advertencia rebalanceando espacios:', rebErr);
    }

    try {
      await insertAuditLogSafe(supabaseAdmin, {
        action: 'INSERT_orders',
        module: 'orders',
        collaboratorName: auth.actorName,
        collaboratorId: auth.userId,
        details: {
          order_id: newOrder.id,
          sequence_id: newOrder.sequence_id,
          client_id: clientId,
          client_name: profile.company_name || profile.contact_name,
          delivery_date: orderData.delivery_date,
          total: totalAmount,
          origin_source: orderData.origin_source,
        },
      });
    } catch (auditErr) {
      console.warn('[Approve Email Draft] Audit log warning:', auditErr);
    }

    // 4. Registrar memoria de aprendizaje en document_learning_memory para cada ítem verificado
    try {
      const { recordLearningMemory } = require('@/lib/orders/order-parser-engine');
      for (const rawItm of items) {
        const prodId = rawItm.productId || rawItm.product_id || rawItm.id;
        const textToSave = rawItm.originalName || rawItm.productName || rawItm.product_name || rawItm.name;
        const unitToSave = rawItm.unit || rawItm.unit_of_measure || 'Kg';
        if (clientId && prodId && textToSave) {
          await recordLearningMemory(supabaseAdmin, clientId, textToSave, prodId, unitToSave);
        }
      }
    } catch (memErr) {
      console.warn('[Approve Email Draft] Notice updating learning memory:', memErr);
    }

    // 5. Mark draft / inbound email record as processed
    if (draftId) {
      try {
        await supabaseAdmin
          .from('order_drafts')
          .update({ status: 'approved', processed_order_id: newOrder.id })
          .eq('id', draftId);
      } catch (e) {
        console.warn('[Approve Email Draft] Notice updating order_drafts:', e);
      }

      try {
        await supabaseAdmin
          .from('mail')
          .update({ status: 'approved' })
          .eq('id', draftId);
      } catch (e) {
        console.warn('[Approve Email Draft] Notice updating mail table:', e);
      }
    }

    return NextResponse.json({
      success: true,
      orderId: newOrder.id,
      orderNumber: newOrder.order_number || newOrder.id,
      message: 'Pedido creado exitosamente desde borrador de correo'
    });

  } catch (error: any) {
    console.error('[Approve Email Draft API] Internal error:', error);
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
