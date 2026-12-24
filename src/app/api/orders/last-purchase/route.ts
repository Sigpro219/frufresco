import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { Product } from '@/lib/supabase';
import { evaluateOrderWarranty } from '@/lib/pqrs/warrantyWindow';
import { verifyAuthenticatedRequest } from '@/lib/auth/verifyStaffBearer';
import {
    parseFrioganStorefrontMode,
    isFrioganProteinProduct,
    resolveProductStorefrontPresentation,
    resolveStorefrontPrice,
    buildStorefrontCartItem,
} from '@/lib/storefront/storefrontEngine';

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const sanitizePostgrestValue = (val: string) => val.replace(/[(),."\\*%]/g, '').trim();
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

const isUrlValid = supabaseUrl.startsWith('http');
const supabase = isUrlValid ? createClient(supabaseUrl, supabaseKey) : null as any;

export async function GET(request: Request) {
    try {
        if (!supabase) {
            return NextResponse.json({ error: 'Database connection unavailable' }, { status: 500 });
        }

        const { searchParams } = new URL(request.url);
        const profileId = (searchParams.get('profile_id') || '').trim();
        const email = sanitizePostgrestValue((searchParams.get('email') || '').trim().toLowerCase());
        const phone = (searchParams.get('phone') || '').replace(/\D/g, '');
        const identification = sanitizePostgrestValue((searchParams.get('identification') || '').trim());
        const targetOrderId = (searchParams.get('target_order_id') || '').trim();

        if (!profileId && !email && !phone && !identification) {
            return NextResponse.json({ error: 'Debes ingresar tu correo, teléfono o cédula/NIT para buscar tu compra anterior.' }, { status: 400 });
        }

        if (profileId) {
            const auth = await verifyAuthenticatedRequest(request, supabase);
            if (!auth.ok) {
                return NextResponse.json({ error: auth.error }, { status: auth.status });
            }
            if (!auth.isStaff && auth.userId !== profileId) {
                return NextResponse.json({ error: 'Acceso denegado a compras de otro perfil' }, { status: 403 });
            }
        }

        const isValidUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
        const candidateOrdersMap = new Map<string, any>();

        // 1. Intentar por profile_id si es un UUID válido
        if (profileId && isValidUuid(profileId)) {
            const { data } = await supabase
                .from('orders')
                .select('id, created_at, delivery_date, total, status, payment_method, payment_status')
                .eq('profile_id', profileId)
                .not('status', 'in', '(cancelled,pending_payment)')
                .order('created_at', { ascending: false })
                .limit(15);
            if (data) data.forEach((o: any) => candidateOrdersMap.set(o.id, o));
        }

        // 2. Buscar perfiles coincidentes por email, nit o teléfono, y traer sus pedidos
        const orConditions = [];
        if (email) orConditions.push(`email.eq.${email}`);
        if (identification) orConditions.push(`nit.eq.${identification}`);
        if (phone) {
            orConditions.push(`contact_phone.eq.${phone}`);
            orConditions.push(`phone.eq.${phone}`);
        }

        if (orConditions.length > 0) {
            const { data: matchedProfiles } = await supabase
                .from('profiles')
                .select('id')
                .or(orConditions.join(','));
            if (matchedProfiles && matchedProfiles.length > 0) {
                const pids = matchedProfiles.map(p => p.id);
                const { data } = await supabase
                    .from('orders')
                    .select('id, created_at, delivery_date, total, status, payment_method, payment_status')
                    .in('profile_id', pids)
                    .not('status', 'in', '(cancelled,pending_payment)')
                    .order('created_at', { ascending: false })
                    .limit(15);
                if (data) data.forEach((o: any) => candidateOrdersMap.set(o.id, o));
            }
        }

        // 3. Buscar pedidos guest/invitado por special_notes ilike
        if (email || phone || identification) {
            let notesQuery = supabase
                .from('orders')
                .select('id, created_at, delivery_date, total, status, payment_method, payment_status')
                .not('status', 'in', '(cancelled,pending_payment)');
            const filterParts = [];
            if (email) filterParts.push(`special_notes.ilike.%Email: ${email}%`);
            if (phone) filterParts.push(`special_notes.ilike.%Tel: ${phone}%`);
            if (identification) filterParts.push(`special_notes.ilike.%ID: ${identification}%`);
            
            if (filterParts.length > 0) {
                notesQuery = notesQuery.or(filterParts.join(','));
                const { data } = await notesQuery.order('created_at', { ascending: false }).limit(15);
                if (data) data.forEach((o: any) => candidateOrdersMap.set(o.id, o));
            }
        }

        const isValidCompletedPurchase = (o: any): boolean => {
            const status = String(o?.status || '').toLowerCase().trim();
            if (['cancelled', 'canceled', 'rejected', 'voided', 'pending_payment'].includes(status)) {
                return false;
            }
            const payStatus = String(o?.payment_status || '').toLowerCase().trim();
            if (['rechazado', 'declined', 'voided', 'error', 'failed', 'cancelled', 'canceled'].includes(payStatus)) {
                return false;
            }
            const payMethod = String(o?.payment_method || '').toLowerCase().trim();
            const isOnlineGateway = payMethod.includes('wompi') || payMethod.includes('bold') || payMethod.includes('pasarela') || payMethod === 'online';
            if (isOnlineGateway && !['pagado', 'paid', 'approved'].includes(payStatus)) {
                return false;
            }
            return true;
        };

        const candidateOrders = Array.from(candidateOrdersMap.values()).filter(isValidCompletedPurchase);

        // Ordenar candidatos por fecha descendente
        candidateOrders.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        
        if (candidateOrders.length === 0) {
            return NextResponse.json({ error: 'No encontramos compras anteriores asociadas a tus datos.' }, { status: 404 });
        }

        // Seleccionar pedido objetivo: target_order_id si existe o el más reciente
        const selectedOrder = targetOrderId 
            ? candidateOrders.find(o => o.id === targetOrderId) || candidateOrders[0]
            : candidateOrders[0];

        // Consultar los ítems del pedido seleccionado
        const { data: orderItems, error: itemsErr } = await supabase
            .from('order_items')
            .select('product_id, quantity')
            .eq('order_id', selectedOrder.id);

        if (itemsErr || !orderItems || orderItems.length === 0) {
            return NextResponse.json({ error: 'El pedido seleccionado no contiene productos registrados.' }, { status: 404 });
        }

        // Consultar SIEMPRE LOS PRECIOS ACTUALES DE HOY en el catálogo activo
        const productIds = orderItems.map((i: any) => i.product_id).filter(Boolean);
        if (productIds.length === 0) {
            return NextResponse.json({ error: 'Los productos de tu compra anterior no están disponibles actualmente.' }, { status: 404 });
        }

        // Modelo por defecto B2C: Clientes Hogar
        const CLIENTES_HOGAR_ID = 'f7043ca1-94d5-4d25-bd10-fbf30ce120ee';

        const [{ data: dbProducts, error: dbErr }, { data: modeSetting }] = await Promise.all([
            supabase
                .from('products')
                .select(`
                    id, name, display_name, name_en, accounting_id, category, inventory_group, tags,
                    unit_of_measure, web_unit, options_config, image_url,
                    is_active, iva_rate, weight_kg, web_conversion_factor,
                    pricing_model_prices(price, model_id)
                `)
                .in('id', productIds),
            supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'friogan_storefront_mode')
                .maybeSingle(),
        ]);

        if (dbErr || !dbProducts) {
            console.error('Error fetching dbProducts in last-purchase API:', dbErr);
            return NextResponse.json({ error: 'Error al consultar precios del catálogo.' }, { status: 500 });
        }

        const frioganMode = parseFrioganStorefrontMode(modeSetting?.value);
        const itemsToImport = [];

        for (const item of orderItems) {
            const dbProd = dbProducts.find((p: any) => p.id === item.product_id);
            if (dbProd && dbProd.is_active !== false) {
                if (frioganMode !== 'LIVE' && isFrioganProteinProduct(dbProd as Product)) {
                    continue;
                }

                // PRECIO VIGENTE B2C (CLIENTES HOGAR) DE HOY EN EL CATÁLOGO
                const b2cPriceObj = dbProd.pricing_model_prices?.find(
                    (p: any) => p.model_id === CLIENTES_HOGAR_ID
                );
                const resolvedPrices = b2cPriceObj
                    ? [b2cPriceObj]
                    : (dbProd.pricing_model_prices || []);

                const normalizedProd = {
                    ...(dbProd as Product),
                    pricing_model_prices: resolvedPrices,
                };
                const pres = resolveProductStorefrontPresentation(normalizedProd, 'es');
                const priceRes = resolveStorefrontPrice(normalizedProd, pres.defaultOption);
                if (!priceRes.isPriceAvailable) continue;

                const cartItem = buildStorefrontCartItem(
                    normalizedProd,
                    pres.defaultOption,
                    Number(item.quantity) || 1,
                    pres.options.length,
                    pres.kind,
                    priceRes,
                    'es'
                );
                itemsToImport.push({
                    ...cartItem,
                    is_from_last_order: true,
                });
            }
        }

        // Micro-Historial: Tomar los 3 pedidos más recientes
        const recentOrders = candidateOrders.slice(0, 3).map((o: any) => ({
            id: o.id,
            created_at: o.created_at,
            delivery_date: o.delivery_date || null,
            total: o.total,
            warranty_eligible: evaluateOrderWarranty(o).eligible
        }));

        return NextResponse.json({
            success: true,
            order_id: selectedOrder.id,
            created_at: selectedOrder.created_at,
            items: itemsToImport,
            recent_orders: recentOrders
        });

    } catch (err: any) {
        console.error('Error in last-purchase API:', err);
        return NextResponse.json({ error: err?.message || 'Error interno al buscar compra' }, { status: 500 });
    }
}
