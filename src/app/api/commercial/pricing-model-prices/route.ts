import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveServerProductsBaseCosts } from '@/lib/pricingUtils';

export const dynamic = 'force-dynamic';

/**
 * Lee tarifas directas de `pricing_model_prices` para modelos manual_fixed desde el panel Comercial,
 * evitando bloqueos RLS del cliente del navegador.
 */
export async function GET(req: NextRequest) {
    try {
        const authHeader = req.headers.get('authorization') || '';
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (!token) {
            return NextResponse.json({ error: 'Sesión no autorizada' }, { status: 401 });
        }

        const supabaseAdmin = createAdminClient();
        const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token);
        if (authErr || !authData?.user) {
            return NextResponse.json({ error: 'Token de sesión inválido' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, is_active')
            .eq('id', authData.user.id)
            .maybeSingle();

        const role = callerProfile?.role || '';
        if (!callerProfile || callerProfile.is_active === false || role === 'b2c_client' || role === 'b2b_client') {
            return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 });
        }

        const modelId = req.nextUrl.searchParams.get('modelId')?.trim() || '';
        const modelIdsParam = req.nextUrl.searchParams.get('modelIds')?.trim() || '';
        const modelIds = modelIdsParam
            ? modelIdsParam.split(',').map((s) => s.trim()).filter(Boolean)
            : (modelId ? [modelId] : []);

        if (modelIds.length === 0) {
            return NextResponse.json({ error: 'modelId o modelIds requerido' }, { status: 400 });
        }

        const PAGE_SIZE = 1000;
        const MAX_ROWS = 25000;
        let rows: any[] = [];
        let useFallback = false;
        let from = 0;

        while (from < MAX_ROWS) {
            const to = from + PAGE_SIZE - 1;
            const res = useFallback
                ? await supabaseAdmin
                    .from('pricing_model_prices')
                    .select('model_id, product_id, price, updated_at')
                    .in('model_id', modelIds)
                    .gt('price', 0)
                    .order('model_id', { ascending: true })
                    .order('product_id', { ascending: true })
                    .range(from, to)
                : await supabaseAdmin
                    .from('pricing_model_prices')
                    .select('model_id, product_id, price, pricing_strategy, updated_at')
                    .in('model_id', modelIds)
                    .gt('price', 0)
                    .order('model_id', { ascending: true })
                    .order('product_id', { ascending: true })
                    .range(from, to);

            if (!useFallback && res.error && res.error.code === '42703') {
                useFallback = true;
                rows = [];
                from = 0;
                continue;
            }
            if (res.error) throw res.error;

            const batch = res.data || [];
            if (useFallback) {
                rows.push(...batch.map((r: any) => ({ ...r, pricing_strategy: 'fixed' })));
            } else {
                rows.push(...batch);
            }
            if (batch.length < PAGE_SIZE) break;
            from += PAGE_SIZE;
        }

        return NextResponse.json({ success: true, rows });
    } catch (err: any) {
        console.error('[API pricing-model-prices GET] Error:', err?.message || err);
        return NextResponse.json({ error: err?.message || 'Error consultando precios del modelo' }, { status: 500 });
    }
}

/**
 * Persiste tarifas directas en `pricing_model_prices` desde carga Excel administrativa,
 * evitando bloqueos RLS del cliente anon del navegador.
 */
export async function POST(req: NextRequest) {
    try {
        const authHeader = req.headers.get('authorization') || '';
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (!token) {
            return NextResponse.json({ error: 'Sesión no autorizada' }, { status: 401 });
        }

        const supabaseAdmin = createAdminClient();
        const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token);
        if (authErr || !authData?.user) {
            return NextResponse.json({ error: 'Token de sesión inválido' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, is_active')
            .eq('id', authData.user.id)
            .maybeSingle();

        const role = callerProfile?.role || '';
        if (!callerProfile || callerProfile.is_active === false || role === 'b2c_client' || role === 'b2b_client') {
            return NextResponse.json({ error: 'Permisos insuficientes para actualizar tarifas' }, { status: 403 });
        }

        const body = await req.json();
        const rows = Array.isArray(body?.rows) ? body.rows : [];
        if (rows.length === 0) {
            return NextResponse.json({ error: 'No se recibieron tarifas para guardar' }, { status: 400 });
        }

        const atCostProductIds = rows
            .filter((r: any) => r?.pricing_strategy === 'at_cost' && r?.product_id)
            .map((r: any) => String(r.product_id));

        const serverCosts = atCostProductIds.length > 0
            ? await resolveServerProductsBaseCosts(supabaseAdmin, atCostProductIds)
            : new Map();

        const sanitized: Array<{
            model_id: string;
            product_id: string;
            price: number;
            pricing_strategy: 'fixed' | 'at_cost';
            updated_at: string;
        }> = [];
        const nowIso = new Date().toISOString();

        for (const r of rows) {
            if (!r?.model_id || !r?.product_id) continue;
            const strategy: 'fixed' | 'at_cost' = r?.pricing_strategy === 'at_cost' ? 'at_cost' : 'fixed';

            if (strategy === 'at_cost') {
                const resolved = serverCosts.get(String(r.product_id));
                if (!resolved || resolved.atCostPrice <= 0) {
                    return NextResponse.json(
                        { error: 'El producto no tiene costo base vigente en Matriz de Costos ni Compras' },
                        { status: 400 }
                    );
                }
                sanitized.push({
                    model_id: String(r.model_id),
                    product_id: String(r.product_id),
                    price: resolved.atCostPrice,
                    pricing_strategy: 'at_cost',
                    updated_at: nowIso,
                });
            } else if (Number.isFinite(Number(r.price)) && Number(r.price) > 0) {
                sanitized.push({
                    model_id: String(r.model_id),
                    product_id: String(r.product_id),
                    price: Math.round(Number(r.price)),
                    pricing_strategy: 'fixed',
                    updated_at: nowIso,
                });
            }
        }

        if (sanitized.length === 0) {
            return NextResponse.json({ error: 'No se recibieron tarifas válidas para guardar' }, { status: 400 });
        }

        for (let i = 0; i < sanitized.length; i += 100) {
            const batch = sanitized.slice(i, i + 100);
            const { error } = await supabaseAdmin
                .from('pricing_model_prices')
                .upsert(batch, { onConflict: 'model_id,product_id' });
            if (error) throw error;
        }

        return NextResponse.json({
            success: true,
            count: sanitized.length,
            rows: sanitized.map((r) => ({
                model_id: r.model_id,
                product_id: r.product_id,
                price: r.price,
                pricing_strategy: r.pricing_strategy,
            })),
        });
    } catch (err: any) {
        console.error('[API pricing-model-prices] Error:', err?.message || err);
        return NextResponse.json({ error: err?.message || 'Error guardando precios del modelo' }, { status: 500 });
    }
}

/**
 * Elimina una tarifa fija manual de `pricing_model_prices` desde la matriz administrativa.
 */
export async function DELETE(req: NextRequest) {
    try {
        const authHeader = req.headers.get('authorization') || '';
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (!token) {
            return NextResponse.json({ error: 'Sesión no autorizada' }, { status: 401 });
        }

        const supabaseAdmin = createAdminClient();
        const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token);
        if (authErr || !authData?.user) {
            return NextResponse.json({ error: 'Token de sesión inválido' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, is_active')
            .eq('id', authData.user.id)
            .maybeSingle();

        const role = callerProfile?.role || '';
        if (!callerProfile || callerProfile.is_active === false || role === 'b2c_client' || role === 'b2b_client') {
            return NextResponse.json({ error: 'Permisos insuficientes para eliminar tarifas' }, { status: 403 });
        }

        const body = await req.json().catch(() => ({}));
        const modelId = String(body?.model_id || req.nextUrl.searchParams.get('model_id') || '').trim();
        const productId = String(body?.product_id || req.nextUrl.searchParams.get('product_id') || '').trim();

        if (!modelId || !productId) {
            return NextResponse.json({ error: 'model_id y product_id son obligatorios' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('pricing_model_prices')
            .delete()
            .eq('model_id', modelId)
            .eq('product_id', productId);

        if (error) throw error;

        return NextResponse.json({ success: true });
    } catch (err: any) {
        console.error('[API pricing-model-prices DELETE] Error:', err?.message || err);
        return NextResponse.json({ error: err?.message || 'Error eliminando tarifa del modelo' }, { status: 500 });
    }
}
