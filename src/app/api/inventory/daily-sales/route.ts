import { NextResponse } from 'next/server';
import { createAdminClient, fetchAllRows } from '@/lib/supabase';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { LAUNCHED_OPERATIONAL_STATUSES } from '@/lib/constants';
import { aggregateDailyOrderSales } from '@/lib/inventory/dailySalesAggregator';
import { getLaunchCutoffSettingKey, OperationalLaunchCutoff } from '@/lib/orders/dispatchSnapshot';

export const dynamic = 'force-dynamic';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function GET(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const date = String(searchParams.get('date') || '').trim();

        if (!DATE_ONLY_REGEX.test(date)) {
            return NextResponse.json(
                { success: false, error: 'Parámetro date inválido (formato requerido YYYY-MM-DD)' },
                { status: 400, headers: NO_STORE_HEADERS }
            );
        }

        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: 'error' in auth ? auth.error : 'No autorizado' },
                { status: 'status' in auth ? auth.status : 401, headers: NO_STORE_HEADERS }
            );
        }

        // 1. Cutoff rules from app_settings (fail-loud on DB error)
        const launchCutoffKey = getLaunchCutoffSettingKey(date);
        const { data: cutoffSettings, error: settingsErr } = await supabaseAdmin
            .from('app_settings')
            .select('key, value')
            .in('key', ['cutoff_hour_admin', 'enable_cutoff_rules', launchCutoffKey]);

        if (settingsErr) {
            throw new Error(`Error consultando app_settings: ${settingsErr.message}`);
        }

        const settingsMap = new Map((cutoffSettings || []).map((s: any) => [s.key, s.value]));
        const enableCutoffRules = settingsMap.get('enable_cutoff_rules') !== 'false';
        const parsedHour = parseInt(String(settingsMap.get('cutoff_hour_admin') ?? '20'), 10);
        const cutoffHour = Math.min(23, Math.max(0, Number.isNaN(parsedHour) ? 20 : parsedHour));

        let launchCutoffIso: string | null = null;
        const rawLaunchCutoff = settingsMap.get(launchCutoffKey);
        if (typeof rawLaunchCutoff === 'string' && rawLaunchCutoff.trim()) {
            try {
                const parsed = JSON.parse(rawLaunchCutoff) as Partial<OperationalLaunchCutoff>;
                if (typeof parsed.launched_at === 'string' && parsed.launched_at.trim()) {
                    launchCutoffIso = parsed.launched_at.trim();
                }
            } catch {
                // Ignorar JSON malformado y usar fallback cutoff_hour_admin
            }
        }

        // 2. Paginated fetch of all operational orders for the date (1,000-row safe)
        const { data: launchedOrders, error: ordersErr } = await fetchAllRows<any>(
            (from, to) =>
                supabaseAdmin
                    .from('orders')
                    .select('id, sequence_id, created_at, logistics_data, profiles(company_name, contact_name)')
                    .eq('delivery_date', date)
                    .in('status', [...LAUNCHED_OPERATIONAL_STATUSES])
                    .neq('payment_method', 'payroll_deduction')
                    .order('id', { ascending: true })
                    .range(from, to),
            1000
        );

        if (ordersErr) {
            const msg = ordersErr instanceof Error ? ordersErr.message : String((ordersErr as any)?.message || ordersErr);
            throw new Error(`Error consultando órdenes de ${date}: ${msg}`);
        }

        // 3. Paginated fetch of all order_items in batches of 40 order IDs (fail-loud, zero silent break)
        const launchedOrderIds = launchedOrders.map((o: any) => o.id).filter(Boolean);
        const allOrderItems: any[] = [];
        const batchSize = 40;

        for (let i = 0; i < launchedOrderIds.length; i += batchSize) {
            const batch = launchedOrderIds.slice(i, i + batchSize);
            let { data: batchItems, error: itemsErr } = await fetchAllRows<any>(
                (from, to) =>
                    supabaseAdmin
                        .from('order_items')
                        .select('id, order_id, product_id, quantity, unit, variant_label, selected_options, products(unit_of_measure, weight_kg)')
                        .in('order_id', batch)
                        .order('id', { ascending: true })
                        .range(from, to),
                1000
            );

            if (itemsErr) {
                const retry = await fetchAllRows<any>(
                    (from, to) =>
                        supabaseAdmin
                            .from('order_items')
                            .select('id, order_id, product_id, quantity, unit, variant_label, selected_options')
                            .in('order_id', batch)
                            .order('id', { ascending: true })
                            .range(from, to),
                    1000
                );
                batchItems = retry.data;
                itemsErr = retry.error;
            }

            if (itemsErr) {
                const msg = itemsErr instanceof Error ? itemsErr.message : String((itemsErr as any)?.message || itemsErr);
                throw new Error(`Error consultando order_items (lote ${Math.floor(i / batchSize) + 1}): ${msg}`);
            }

            if (batchItems.length > 0) {
                allOrderItems.push(...batchItems);
            }
        }

        const payload = aggregateDailyOrderSales({
            date,
            orders: launchedOrders,
            orderItems: allOrderItems,
            cutoffHour,
            enableCutoffRules,
            launchCutoffIso,
        });

        return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
    } catch (err: any) {
        console.error('[GET /api/inventory/daily-sales] Error:', err);
        return NextResponse.json(
            { success: false, error: err?.message || 'Error calculando ventas diarias de inventario' },
            { status: 500, headers: NO_STORE_HEADERS }
        );
    }
}
