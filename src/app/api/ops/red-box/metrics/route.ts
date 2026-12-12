import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { addBogotaDays, getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { verifyRedBoxStaff } from '@/lib/ops/redBoxAuth';
import {
  computeInternalContainmentRate,
  computeRedBoxDispositionBreakdown,
} from '@/lib/ops/redBoxEngine';
import {
  convertQtyToFamilyRoot,
  resolveFamilyRoot,
  type FamilyHierarchyProduct,
} from '@/lib/inventory/productFamilyHierarchy';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = await verifyRedBoxStaff(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 });
    }

    const { searchParams } = new URL(request.url);
    const todayBogota = getBogotaDateString();
    const rawFrom = (searchParams.get('from') || '').trim();
    const rawTo = (searchParams.get('to') || '').trim();
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    const to = dateRe.test(rawTo) ? rawTo : todayBogota;
    const from = dateRe.test(rawFrom) ? rawFrom : addBogotaDays(to, -6);

    const { startUtcIso: startIso } = getBogotaDayRangeUtcIso(from);
    const { endUtcIso: endIso } = getBogotaDayRangeUtcIso(to);

    const admin = createAdminClient();

    const [
      rangeItemsRes,
      openItemsRes,
      returnsRes,
      productsRes,
      noveltiesRes,
      discrepanciesRes,
    ] = await Promise.all([
      admin
        .from('red_box_items')
        .select(`
          *,
          product:products!red_box_items_product_id_fkey ( id, name, accounting_id, unit_of_measure ),
          transitions:red_box_transitions ( id, from_stage, to_stage, action, actor_id, notes, created_at )
        `)
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: false })
        .limit(200),
      admin
        .from('red_box_items')
        .select(`
          *,
          product:products!red_box_items_product_id_fkey ( id, name, accounting_id, unit_of_measure ),
          transitions:red_box_transitions ( id, from_stage, to_stage, action, actor_id, notes, created_at )
        `)
        .eq('status', 'open_quarantine')
        .order('created_at', { ascending: false })
        .limit(200),
      admin
        .from('billing_returns')
        .select('id, product_id, quantity_returned, status, reason, created_at')
        .in('status', ['pending_review', 'approved'])
        .gte('created_at', startIso)
        .lte('created_at', endIso),
      admin
        .from('products')
        .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor'),
      admin
        .from('provider_novelties')
        .select('id, purchase_id, provider_id, product_id, novelty_type, quantity, unit, reason, description, resolved, created_at, product:products(id, name, accounting_id), provider:providers(id, name)')
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: false })
        .limit(100),
      admin
        .from('weight_discrepancies')
        .select('id, purchase_id, product_id, expected_quantity, received_quantity, excess_quantity, status, created_at, product:products(id, name, accounting_id)')
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    if (rangeItemsRes.error) {
      return NextResponse.json({ error: rangeItemsRes.error.message }, { status: 500 });
    }
    if (openItemsRes.error) {
      return NextResponse.json({ error: openItemsRes.error.message }, { status: 500 });
    }

    const catalogMap = new Map<string, FamilyHierarchyProduct>();
    for (const p of productsRes.data || []) {
      if (p?.id) catalogMap.set(p.id, p as FamilyHierarchyProduct);
    }

    // Combinar abiertos globales + rango sin duplicar
    const itemsById = new Map<string, any>();
    for (const row of openItemsRes.data || []) {
      if (row?.id) itemsById.set(row.id, row);
    }
    for (const row of rangeItemsRes.data || []) {
      if (row?.id && !itemsById.has(row.id)) itemsById.set(row.id, row);
    }
    const items = Array.from(itemsById.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    // Calcular intramurosRootKg sobre el rango seleccionado (excluye puente 'devoluciones')
    let intramurosRootKg = 0;
    const byOriginStage: Record<string, number> = {};
    for (const row of rangeItemsRes.data || []) {
      const origin = String(row.origin_stage || 'otro');
      byOriginStage[origin] = (byOriginStage[origin] || 0) + 1;
      if (origin === 'devoluciones') continue;
      if (row.root_quantity !== null && row.root_quantity !== undefined) {
        intramurosRootKg += Number(row.root_quantity) || 0;
      } else if (row.product_id) {
        const child = catalogMap.get(row.product_id) || { id: row.product_id, unit_of_measure: row.unit };
        const { rootProduct } = resolveFamilyRoot(row.product_id, catalogMap);
        intramurosRootKg += convertQtyToFamilyRoot(Number(row.quantity || 0), child, rootProduct).qty;
      }
    }

    // Calcular extramurosQualityKg desde billing_returns convertidos con productFamilyHierarchy
    let extramurosQualityKg = 0;
    for (const ret of returnsRes.data || []) {
      const qty = Number(ret?.quantity_returned || 0);
      if (!ret?.product_id || !Number.isFinite(qty) || qty <= 0) continue;
      const child = catalogMap.get(ret.product_id) || { id: ret.product_id };
      const { rootProduct } = resolveFamilyRoot(ret.product_id, catalogMap);
      extramurosQualityKg += convertQtyToFamilyRoot(qty, child, rootProduct).qty;
    }

    intramurosRootKg = Number(intramurosRootKg.toFixed(2));
    extramurosQualityKg = Number(extramurosQualityKg.toFixed(2));

    const dispositionBreakdown = computeRedBoxDispositionBreakdown(items);
    const containmentRatePct = computeInternalContainmentRate(intramurosRootKg, extramurosQualityKg);

    return NextResponse.json({
      ok: true,
      range: { from, to },
      summary: {
        openCount: dispositionBreakdown.openCount,
        closedCount: dispositionBreakdown.closedCount,
        intramurosRootKg,
        extramurosQualityKg,
        containmentRatePct,
        providerRecoveryRatePct: dispositionBreakdown.providerRecoveryRatePct,
        dispositionBreakdown,
        byOriginStage,
      },
      items,
      providerNovelties: noveltiesRes.data || [],
      weightDiscrepancies: discrepanciesRes.data || [],
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error calculando métricas de Caja Roja' },
      { status: 500 }
    );
  }
}
