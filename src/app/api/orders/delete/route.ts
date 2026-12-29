import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { isOrderMonetarilyLocked } from '@/lib/orders/prepaidLock';
import { canCancelOrder } from '@/lib/orders/orderCancellation';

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
    const { orderId, reason, deletedBy, friendlyId } = body;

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

    let deletedDeliveryDate: string | null = null;

    // 1. Validar candado monetario (Escenario 547) y registrar audit log previo a la eliminación
    const { data: currentOrder, error: fetchOrderErr } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();

    if (fetchOrderErr) {
      return NextResponse.json(
        { success: false, error: `Error consultando pedido: ${fetchOrderErr.message}` },
        { status: 500 }
      );
    }

    if (!currentOrder) {
      return NextResponse.json(
        { success: false, code: 'ORDER_NOT_FOUND', error: 'Pedido no encontrado.' },
        { status: 404 }
      );
    }

    if (isOrderMonetarilyLocked(currentOrder)) {
      return NextResponse.json(
        {
          success: false,
          code: 'PREPAID_DELETE_LOCKED',
          error: 'No se puede eliminar un pedido prepagado/pagado. Gestiona la anulación mediante PQR / Nota Crédito / Reembolso.',
        },
        { status: 409 }
      );
    }

    const cancelCheck = canCancelOrder(currentOrder);
    if ('error' in cancelCheck) {
      return NextResponse.json(
        {
          success: false,
          code: cancelCheck.code,
          error: cancelCheck.error,
        },
        { status: 409 }
      );
    }

    try {
      deletedDeliveryDate = currentOrder?.delivery_date || null;

      const { data: currentItems } = await supabaseAdmin
        .from('order_items')
        .select('*')
        .eq('order_id', orderId);

      await supabaseAdmin.from('order_audit_logs').insert([{
        order_id: orderId,
        action: 'cancellation',
        old_data: { order: currentOrder, items: currentItems },
        new_data: { status: 'deleted', friendlyId }
      }]);

      await insertAuditLogSafe(supabaseAdmin, {
        action: 'DELETE_ORDER',
        module: 'ORDERS',
        collaboratorId: auth.collaboratorId || null,
        collaboratorName: auth.actorName || 'Staff FruFresco',
        details: {
          order_id: orderId,
          friendly_id: friendlyId || null,
          reason: reason || 'Eliminación completa desde Control Tower',
          deleted_by: deletedBy || auth.actorName,
        },
      });
    } catch (auditErr) {
      console.warn('[Order Delete API] Advertencia al registrar log de auditoría:', auditErr);
    }

    // 1.b Escenario 695: Revertir movimientos employee_sale asociados al pedido eliminado
    await supabaseAdmin
      .from('inventory_movements')
      .delete()
      .eq('reference_type', 'employee_sale')
      .eq('reference_id', orderId);

    // 2. Eliminar ítems asociados
    const { error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .delete()
      .eq('order_id', orderId);

    if (itemsErr) {
      console.error('[Order Delete API] Error eliminando ítems asociados:', itemsErr);
      return NextResponse.json(
        { success: false, error: `Error eliminando ítems: ${itemsErr.message}` }, 
        { status: 500 }
      );
    }

    // 3. Eliminar pedido de la tabla orders
    const { error: orderErr } = await supabaseAdmin
      .from('orders')
      .delete()
      .eq('id', orderId);

    if (orderErr) {
      console.error('[Order Delete API] Error eliminando pedido:', orderErr);
      return NextResponse.json(
        { success: false, error: `Error eliminando pedido: ${orderErr.message}` }, 
        { status: 500 }
      );
    }

    try {
      await rebalanceStagingSpacesForDates(supabaseAdmin, [deletedDeliveryDate]);
    } catch (rebErr) {
      console.warn('[Order Delete API] Advertencia rebalanceando espacios:', rebErr);
    }

    return NextResponse.json({
      success: true,
      orderId,
      message: `Pedido ${friendlyId || orderId} eliminado completamente.`
    });

  } catch (err: any) {
    console.error('[Order Delete API] Error no controlado:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Error interno del servidor' }, 
      { status: 500 }
    );
  }
}
