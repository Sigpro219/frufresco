import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase';
import { verifySessionAndRole } from '@/lib/auth';
import { isOperationalStaffProfile } from '@/lib/ops/operationalShift';
import { verifyRecogidaDispatcher } from '@/lib/ops/recogidaPush';
import { getBogotaDateString, addBogotaDays } from '@/lib/dateUtils';
import {
  RecogidaPurchase,
  estimatePurchaseWeightKg,
  resolveBodegaAndPuesto,
} from '@/lib/ops/recogidaWaveEngine';
import { buildPickupContinuityOrFilter } from '@/lib/ops/recogidaHelpers';

export const dynamic = 'force-dynamic';

const DISPLAY_TOKEN_SETTING_KEY = 'recogida_display_token';

function extractDisplayToken(value: unknown): string {
  let raw = value;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      raw = JSON.parse(raw);
    } catch {
      // keep raw string
    }
  }
  return typeof raw === 'string'
    ? raw.trim()
    : String((raw as { token?: string } | null)?.token || '').trim();
}

async function authorizeDisplayAccess(request: Request): Promise<{ ok: boolean; error?: string; status?: number }> {
  const url = new URL(request.url);
  const providedToken = (url.searchParams.get('token') || request.headers.get('x-display-token') || '').trim();

  if (providedToken) {
    const envToken = (process.env.RECOGIDA_DISPLAY_TOKEN || '').trim();
    if (envToken && providedToken === envToken) {
      return { ok: true };
    }
    const admin = createAdminClient();
    const { data: cfg } = await admin
      .from('app_settings')
      .select('value')
      .eq('key', DISPLAY_TOKEN_SETTING_KEY)
      .maybeSingle();

    const savedToken = extractDisplayToken(cfg?.value);

    if (savedToken && providedToken === savedToken) {
      return { ok: true };
    }
  }

  const sessionAuth = await verifySessionAndRole(request);
  if (!sessionAuth.authorized || !sessionAuth.user?.id) {
    return {
      ok: false,
      error: 'Se requiere sesión operativa o token de tablet válido para ver el tablero de planta.',
      status: 401,
    };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('id', sessionAuth.user.id)
    .maybeSingle();

  if (!isOperationalStaffProfile(profile)) {
    return { ok: false, error: 'Acceso restringido a personal operativo.', status: 403 };
  }

  return { ok: true };
}

export async function GET(request: Request) {
  try {
    const auth = await authorizeDisplayAccess(request);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const admin = createAdminClient();
    const todayBogota = getBogotaDateString();
    const hourBogota = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        hour12: false,
      }).format(new Date())
    );
    const shiftDateStr = hourBogota < 17 ? addBogotaDays(todayBogota, -1) : todayBogota;
    const shiftStartISO = new Date(`${shiftDateStr}T17:00:00-05:00`).toISOString();

    const { data: dispatchRows, error: dErr } = await admin
      .from('pickup_dispatches')
      .select('id, dispatch_code, status, assigned_to, total_estimated_kg, item_count, notes, assigned_at, accepted_at, delivered_at, received_closed_at')
      .or(`assigned_at.gte.${shiftStartISO},status.in.(assigned,accepted,delivered_awaiting_reception)`)
      .order('assigned_at', { ascending: false });

    if (dErr) {
      return NextResponse.json({ error: dErr.message }, { status: 500 });
    }

    const dispatches = dispatchRows || [];
    const activeContinuityIds = dispatches
      .filter((d) => ['assigned', 'accepted', 'delivered_awaiting_reception'].includes(d.status))
      .map((d) => d.id);

    const { data: purchaseRows, error: pErr } = await admin
      .from('purchases')
      .select(`
        id,
        status,
        quantity,
        picked_up_quantity,
        purchase_unit,
        pickup_location,
        estimated_pickup_time,
        pickup_dispatch_id,
        pickup_loaded_at,
        created_at,
        product:products (
          name,
          accounting_id,
          unit_of_measure,
          category
        ),
        provider:providers (
          name,
          warehouse_location,
          puesto
        )
      `)
      .is('voided_at', null)
      .not('is_pre_digital_entry', 'is', true)
      .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'rejected'])
      .or(buildPickupContinuityOrFilter(shiftStartISO, activeContinuityIds, new Date(Date.now() - 48 * 3600 * 1000).toISOString()))
      .order('created_at', { ascending: true });

    if (pErr) {
      return NextResponse.json({ error: pErr.message }, { status: 500 });
    }
    const operatorIds = Array.from(new Set(dispatches.map((d) => d.assigned_to).filter(Boolean)));
    const operatorNameMap = new Map<string, string>();
    if (operatorIds.length > 0) {
      const { data: opProfiles } = await admin
        .from('profiles')
        .select('id, contact_name, email')
        .in('id', operatorIds);
      for (const op of opProfiles || []) {
        operatorNameMap.set(op.id, op.contact_name || op.email?.split('@')[0] || 'Operador');
      }
    }

    const activeDispatchIds = new Set(
      dispatches.filter((d) => d.status === 'assigned' || d.status === 'accepted').map((d) => d.id)
    );

    const purchases = (purchaseRows || []) as unknown as RecogidaPurchase[];
    const itemsByDispatch = new Map<string, Array<{ id: string; productName: string; accountingId: string | null; qty: number; unit: string; bodegaLabel: string; puestoNum: number | null; status: string; loaded: boolean }>>();

    const available: Array<{
      id: string;
      productName: string;
      accountingId: string | null;
      qty: number;
      unit: string;
      estimatedKg: number;
      bodegaKey: string;
      bodegaLabel: string;
      puestoNum: number | null;
      providerName: string;
      createdAt: string;
    }> = [];

    for (const p of purchases) {
      const loc = resolveBodegaAndPuesto(p);
      const productName = p.product?.name || 'Producto';
      const accountingId = p.product?.accounting_id != null ? String(p.product.accounting_id) : null;
      const qty = Number(p.quantity || 0);
      const unit = p.purchase_unit || p.product?.unit_of_measure || 'Kg';

      if (p.pickup_dispatch_id) {
        const list = itemsByDispatch.get(p.pickup_dispatch_id) || [];
        list.push({
          id: p.id,
          productName,
          accountingId,
          qty,
          unit,
          bodegaLabel: loc.bodegaLabel,
          puestoNum: loc.puestoNum,
          status: p.status,
          loaded: Boolean(p.pickup_loaded_at),
        });
        itemsByDispatch.set(p.pickup_dispatch_id, list);
      }

      if (p.status === 'pending_pickup' && (!p.pickup_dispatch_id || !activeDispatchIds.has(p.pickup_dispatch_id))) {
        available.push({
          id: p.id,
          productName,
          accountingId,
          qty,
          unit,
          estimatedKg: Math.round(estimatePurchaseWeightKg(p, false) * 10) / 10,
          bodegaKey: loc.bodegaKey,
          bodegaLabel: loc.bodegaLabel,
          puestoNum: loc.puestoNum,
          providerName: p.provider?.name || 'Corabastos',
          createdAt: p.created_at,
        });
      }
    }

    const enrichedDispatches = dispatches.map((d) => ({
      id: d.id,
      dispatchCode: d.dispatch_code,
      status: d.status,
      operatorName: operatorNameMap.get(d.assigned_to) || 'Operador',
      totalEstimatedKg: Number(d.total_estimated_kg || 0),
      itemCount: Number(d.item_count || 0),
      notes: d.notes || null,
      assignedAt: d.assigned_at,
      acceptedAt: d.accepted_at || null,
      deliveredAt: d.delivered_at || null,
      receivedClosedAt: d.received_closed_at || null,
      items: itemsByDispatch.get(d.id) || [],
    }));

    return NextResponse.json({
      ok: true,
      serverNow: new Date().toISOString(),
      shiftDate: shiftDateStr,
      available,
      inRoute: enrichedDispatches.filter((d) => d.status === 'assigned' || d.status === 'accepted'),
      delivered: enrichedDispatches.filter((d) => {
        if (d.status === 'cancelled') {
          return (
            d.notes !== 'closed_by: postponed_all' &&
            d.notes !== 'qa_sandbox_reset_before_calidad_40'
          );
        }
        return ['delivered_awaiting_reception', 'received_closed'].includes(d.status);
      }),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error consultando tablero de planta' },
      { status: 500 }
    );
  }
}

/**
 * Provisiona o retorna el token de kiosco de la Tablet en Planta (solo supervisores de despacho).
 */
export async function POST(request: Request) {
  try {
    const auth = await verifyRecogidaDispatcher(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'No autorizado' }, { status: auth.status || 401 });
    }

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from('app_settings')
      .select('value')
      .eq('key', DISPLAY_TOKEN_SETTING_KEY)
      .maybeSingle();

    let token = extractDisplayToken(existing?.value);

    if (!token) {
      token = crypto.randomBytes(18).toString('hex');
      const { error: upsertErr } = await admin.from('app_settings').upsert(
        {
          key: DISPLAY_TOKEN_SETTING_KEY,
          value: { token },
        },
        { onConflict: 'key' }
      );
      if (upsertErr) {
        return NextResponse.json({ error: upsertErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({ ok: true, token });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error generando enlace de tablet' },
      { status: 500 }
    );
  }
}
