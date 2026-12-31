import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase';
import { createServerSideClient } from '@/lib/supabase/server';
import { verifySessionAndPermission } from '@/lib/auth';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { getBogotaDateString } from '@/lib/dateUtils';
import { resolveInitialInventory } from '@/lib/inventory/resolveInitialInventory';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

type ShortageBody =
  | {
      action: 'declare';
      taskId: string;
      quantity: number;
      reason?: string;
    }
  | {
      action: 'reopen';
      taskId: string;
    };

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');

async function resolveAuthenticatedBuyer(request: Request) {
  // 1. Intentar validación estándar por permiso ops.compras
  const permCheck = await verifySessionAndPermission(request, 'ops.compras');
  const admin = createAdminClient();

  let user: any = permCheck.user || null;

  if (!user) {
    const authHeader = request.headers.get('Authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (token) {
      const anonClient = createSupabaseClient(
        sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL),
        sanitize(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
      );
      const { data } = await anonClient.auth.getUser(token);
      user = data?.user || null;
    } else {
      const serverClient = await createServerSideClient();
      const { data } = await serverClient.auth.getUser();
      user = data?.user || null;
    }
  }

  if (!user) {
    return { authorized: false as const, error: permCheck.error || 'No autenticado' };
  }

  // Consultar nombre real en profiles o collaborators (por id o email, ya que collaborators.id puede diferir de auth.users.id)
  const userEmail = (user.email || '').trim().toLowerCase();
  const collabFilter = userEmail ? `id.eq.${user.id},email.ilike.${userEmail}` : `id.eq.${user.id}`;
  const [{ data: profile }, { data: collabRows }] = await Promise.all([
    admin.from('profiles').select('id, full_name, role').eq('id', user.id).maybeSingle(),
    admin.from('collaborators').select('id, contact_name, role, is_active').or(collabFilter).eq('is_active', true).limit(1),
  ]);
  const collab = collabRows?.[0] || null;

  const isAuthorized =
    permCheck.authorized ||
    ['admin', 'sys_admin', 'web_admin', 'operations'].includes(profile?.role || '') ||
    Boolean(collab?.is_active);

  if (!isAuthorized) {
    return { authorized: false as const, error: 'Sin permisos operativos de Compras' };
  }

  const actorName =
    (collab?.contact_name || profile?.full_name || user.email || 'Comprador').trim();

  return { authorized: true as const, user, actorName, admin };
}

export async function POST(request: Request) {
  try {
    const auth = await resolveAuthenticatedBuyer(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as ShortageBody | null;
    if (!body || !body.taskId || !['declare', 'reopen'].includes(body.action)) {
      return NextResponse.json({ error: 'Payload inválido' }, { status: 400 });
    }

    const { admin, actorName } = auth;
    const taskId = String(body.taskId);
    const shortTaskId = taskId.slice(0, 8);

    const { data: task, error: taskErr } = await admin
      .from('procurement_tasks')
      .select(
        'id, product_id, delivery_date, total_requested, total_purchased, unit, status, products:products!procurement_tasks_product_id_fkey(id, name, accounting_id, unit_of_measure, parent_id)'
      )
      .eq('id', taskId)
      .maybeSingle();

    if (taskErr || !task) {
      return NextResponse.json(
        { error: taskErr?.message || 'Tarea de compra no encontrada' },
        { status: 404 }
      );
    }

    const productObj = Array.isArray(task.products) ? task.products[0] : task.products;
    const productName = productObj?.name || 'Producto';
    const accountingId = productObj?.accounting_id;
    const unit = task.unit || productObj?.unit_of_measure || 'Kg';
    const targetDate = task.delivery_date || getBogotaDateString();

    if (body.action === 'declare') {
      const qtyToDeclare = Number(body.quantity);
      if (!Number.isFinite(qtyToDeclare) || qtyToDeclare <= 0) {
        return NextResponse.json(
          { error: 'La cantidad declarada como escasa debe ser mayor a 0.' },
          { status: 400 }
        );
      }
      const shortageReason = (body.reason || 'Agotado en plaza / No lo hay').trim();

      // 1. Obtener almacén activo habilitado para inventario (ORDER BY id ASC LIMIT 1)
      const { data: whData } = await admin
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();

      // 2. Registrar en inventory_movements (Columna K de Sábana Diaria - neutro en stock)
      const movementPayload: Record<string, any> = {
        product_id: task.product_id,
        reference_id: task.id,
        quantity: qtyToDeclare,
        type: 'entry',
        reference_type: 'order_shortage',
        status_from: null,
        status_to: null,
        notes: `[ESCASEZ EN PLAZA]: ${shortageReason} | Declarado por comprador (${actorName}) | Tarea #${shortTaskId}`,
        created_at: `${targetDate}T10:00:00.000-05:00`,
      };
      if (whData?.id) {
        movementPayload.warehouse_id = whData.id;
      }

      const { error: movErr } = await admin.from('inventory_movements').insert([movementPayload]);
      if (movErr) {
        return NextResponse.json(
          { error: `Error registrando movimiento de escasez: ${movErr.message}` },
          { status: 500 }
        );
      }

      // 3. Registrar novedad de escasez en provider_novelties
      const { error: novErr } = await admin.from('provider_novelties').insert([
        {
          task_id: task.id,
          product_id: task.product_id,
          novelty_type: 'shortage',
          quantity: qtyToDeclare,
          unit,
          reason: shortageReason,
          description: `Producto escaso declarado en compras: ${shortageReason}`,
          resolved: true,
          resolution_action: 'marked_as_shortage',
        },
      ]);
      if (novErr) {
        return NextResponse.json(
          { error: `Error registrando novedad de escasez: ${novErr.message}` },
          { status: 500 }
        );
      }

      // 4. Buscar pedidos afectados y crear 1 sola PQRS consolidada para SAC
      const { data: affectedItems, error: itemsErr } = await admin
        .from('order_items')
        .select(
          'order_id, quantity, orders!inner(id, sequence_id, profile_id, delivery_date, status, profiles(company_name, contact_name))'
        )
        .eq('product_id', task.product_id)
        .eq('orders.delivery_date', targetDate)
        .in('orders.status', [...PICKING_PIPELINE_STATUSES]);

      if (itemsErr) {
        console.warn('[compras/shortage] Error buscando pedidos afectados:', itemsErr.message);
      }

      const affectedOrdersMap = new Map<
        string,
        { order_id: string; profile_id: string | null; sequence_id: string | number; clientName: string; qty: number }
      >();

      for (const row of (affectedItems as any[]) || []) {
        const ord = Array.isArray(row.orders) ? row.orders[0] : row.orders;
        if (!ord?.id) continue;
        const prof = Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles;
        const clientName = prof?.company_name || prof?.contact_name || 'Cliente';
        const prev = affectedOrdersMap.get(ord.id);
        if (prev) {
          prev.qty = Number((prev.qty + Number(row.quantity || 0)).toFixed(2));
        } else {
          affectedOrdersMap.set(ord.id, {
            order_id: ord.id,
            profile_id: ord.profile_id || null,
            sequence_id: ord.sequence_id || ord.id.slice(0, 8),
            clientName,
            qty: Number(row.quantity || 0),
          });
        }
      }

      const affectedList = Array.from(affectedOrdersMap.values());
      const orderNumbersText = affectedList.map((o) => `#${o.sequence_id}`).join(', ');
      const affectedLines = affectedList
        .map((o) => `- Pedido #${o.sequence_id} · ${o.clientName} (${o.qty} ${unit})`)
        .join('\n');

      const timeStr = new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date());

      const pqrSubject = `[ALERTA ESCASEZ EN PLAZA] ${accountingId ? `#${accountingId} ` : ''}${productName} — ${affectedList.length} pedido(s) afectados`;
      const pqrDescription = [
        `El comprador ${actorName} declaró escaso ${accountingId ? `#${accountingId} ` : ''}${productName} (${qtyToDeclare} ${unit}) a las ${timeStr} (Entrega ${targetDate}).`,
        `Motivo: ${shortageReason}.`,
        '',
        affectedList.length > 0
          ? `Pedidos que saldrán sin este producto (${orderNumbersText}):\n${affectedLines}`
          : 'No se detectaron pedidos activos en pipeline para esta fecha.',
        '',
        'Acción requerida por SAC / Gestión de Calidad: contactar a los clientes para acordar 1) Sustitución en bodega, 2) Retiro limpio de remisión (Columna K), o 3) Anexión a próximo pedido (D+1).',
      ].join('\n');

      const { data: createdPqr, error: pqrErr } = await admin
        .from('customer_service_pqrs')
        .insert([
          {
            order_id: affectedList.length === 1 ? affectedList[0].order_id : null,
            client_id: affectedList.length === 1 ? affectedList[0].profile_id : null,
            type: 'queja',
            category: 'producto',
            priority: 'urgent',
            status: 'pending',
            subject: pqrSubject,
            description: pqrDescription,
            defect_category_l1: 'comercial_cliente',
            defect_subtype_l2: 'producto_agotado_plaza',
            imputed_responsible: 'proveedor',
            resolution_notes: `[ALERTA TEMPRANA CORABASTOS] Tarea #${shortTaskId} | Comprador: ${actorName}`,
          },
        ])
        .select('id')
        .single();

      if (pqrErr) {
        return NextResponse.json(
          { error: `Escasez guardada pero falló alerta PQRS a SAC: ${pqrErr.message}` },
          { status: 500 }
        );
      }

      // 5. Resolver stock real de bodega y escaseces acumuladas antes de actualizar estado
      const { stockMap } = await resolveInitialInventory({ supabase: admin, targetDate });
      const familyRootId = productObj?.parent_id || task.product_id;
      const { data: familyProducts } = await admin
        .from('products')
        .select('id')
        .or(`id.eq.${familyRootId},parent_id.eq.${familyRootId}`);
      const familyIds =
        familyProducts && familyProducts.length > 0
          ? familyProducts.map((p: { id: string }) => p.id)
          : [task.product_id];
      const warehouseStock = familyIds.reduce((acc, pid) => acc + Number(stockMap[pid] || 0), 0);

      const { data: activeShortageNovs, error: activeNovErr } = await admin
        .from('provider_novelties')
        .select('quantity')
        .eq('task_id', task.id)
        .eq('novelty_type', 'shortage')
        .eq('resolution_action', 'marked_as_shortage');
      if (activeNovErr) {
        return NextResponse.json(
          { error: `Error consultando escaseces acumuladas: ${activeNovErr.message}` },
          { status: 500 }
        );
      }
      const accumulatedShortageQty = (activeShortageNovs || []).reduce(
        (acc, row: { quantity?: number | null }) => acc + Number(row.quantity || 0),
        0
      );
      const totalShortageQty = Math.max(qtyToDeclare, accumulatedShortageQty);
      const newTotalPurchased = Number(task.total_purchased || 0);
      const isTotallyCovered =
        newTotalPurchased + warehouseStock + totalShortageQty + 0.001 >= Number(task.total_requested || 0);
      const nextStatus = isTotallyCovered ? 'completed' : 'partial';

      const { error: updErr } = await admin
        .from('procurement_tasks')
        .update({ status: nextStatus })
        .eq('id', task.id);

      if (updErr) {
        return NextResponse.json(
          { error: `Error actualizando estado de tarea: ${updErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        status: nextStatus,
        warehouseStock,
        totalShortageQty,
        pqrId: createdPqr?.id || null,
        affectedCount: affectedList.length,
        affectedOrderNumbers: affectedList.map((o) => String(o.sequence_id)),
      });
    }

    // action === 'reopen'
    const { error: delMovErr } = await admin
      .from('inventory_movements')
      .delete()
      .eq('product_id', task.product_id)
      .eq('reference_type', 'order_shortage')
      .ilike('notes', `%Tarea #${shortTaskId}%`);
    if (delMovErr) {
      return NextResponse.json(
        { error: `Error revirtiendo movimiento de escasez: ${delMovErr.message}` },
        { status: 500 }
      );
    }

    const { error: updNovErr } = await admin
      .from('provider_novelties')
      .update({
        resolution_action: 'reopened_found',
        notes: `Reabierta por ${actorName} (producto conseguido en plaza)`,
      })
      .eq('task_id', task.id)
      .eq('novelty_type', 'shortage')
      .eq('resolution_action', 'marked_as_shortage');
    if (updNovErr) {
      return NextResponse.json(
        { error: `Error actualizando novedad de escasez: ${updNovErr.message}` },
        { status: 500 }
      );
    }

    const { data: openPqrs, error: qPqrErr } = await admin
      .from('customer_service_pqrs')
      .select('id, resolution_notes')
      .eq('status', 'pending')
      .ilike('resolution_notes', `%Tarea #${shortTaskId}%`);
    if (qPqrErr) {
      return NextResponse.json(
        { error: `Error consultando PQRS vinculadas: ${qPqrErr.message}` },
        { status: 500 }
      );
    }

    for (const pqr of openPqrs || []) {
      const { error: updPqrErr } = await admin
        .from('customer_service_pqrs')
        .update({
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          resolution_notes: `${pqr.resolution_notes || ''}\n[REABIERTO EN PLAZA]: Producto conseguido por ${actorName}`.trim(),
        })
        .eq('id', pqr.id);
      if (updPqrErr) {
        return NextResponse.json(
          { error: `Error resolviendo PQRS #${pqr.id}: ${updPqrErr.message}` },
          { status: 500 }
        );
      }
    }

    const nextStatus = Number(task.total_purchased || 0) > 0 ? 'partial' : 'pending';
    const { error: reopenErr } = await admin
      .from('procurement_tasks')
      .update({ status: nextStatus })
      .eq('id', task.id);

    if (reopenErr) {
      return NextResponse.json(
        { error: `Error reabriendo tarea: ${reopenErr.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: nextStatus,
    });
  } catch (err: unknown) {
    return captureApiFailure(err, '/api/ops/compras/shortage', { module: 'compras' });
  }
}
