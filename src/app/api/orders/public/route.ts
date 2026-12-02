import { NextResponse } from 'next/server';
import { resolvePricingModelId, CLIENTES_HOGAR_ID, GENERAL_INSTITUCIONAL_ID } from '@/lib/pricingUtils';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import { getParsedWeight as parseCanonicalWeight } from '@/lib/orderUtils';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';
import {
    isFrioganProteinProduct,
    parseFrioganStorefrontMode,
    resolvePublicOrderUnitFactor,
    resolvePublicOrderItemCanonical,
} from '@/lib/storefront/storefrontEngine';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

// Initialize Supabase Admin Client to bypass RLS for public orders
const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

const isUrlValid = supabaseUrl.startsWith('http');
const supabase = isUrlValid ? createClient(supabaseUrl, supabaseKey) : null as any;

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const { order, items, customer_info } = body;

        if (!order || !items || !Array.isArray(items) || items.length === 0) {
            return NextResponse.json({ error: 'Invalid order data' }, { status: 400 });
        }

        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        for (const item of items) {
            if (!item || typeof item.product_id !== 'string' || !uuidRe.test(item.product_id)) {
                return NextResponse.json({ error: 'Invalid product identifier' }, { status: 400 });
            }
            const qty = Number(item.quantity);
            if (!Number.isFinite(qty) || qty <= 0) {
                return NextResponse.json({ error: 'Invalid item quantity' }, { status: 400 });
            }
            const unitPrice = Number(item.unit_price);
            if (!Number.isFinite(unitPrice) || unitPrice < 0) {
                return NextResponse.json({ error: 'Invalid item price' }, { status: 400 });
            }
        }

        if (!supabase) {
            return NextResponse.json({ error: 'Database connection not available' }, { status: 500 });
        }

        let canonicalItemsToInsert: Array<{
            product_id: string;
            quantity: number;
            unit: string;
            unit_price: number;
            variant_label: string | null;
            selected_options: Record<string, unknown>;
            nickname: string | null;
        }> = [];
        let calculatedWeight = 0;

        // Validate prices securely against database precalculated cache
        try {
            const cookieStore = await cookies();
            const serverSupabase = createServerClient(
                supabaseUrl,
                process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
                {
                    cookies: {
                        getAll() {
                            return cookieStore.getAll()
                        },
                        setAll(cookiesToSet) {
                            try {
                                cookiesToSet.forEach(({ name, value, options }) =>
                                    cookieStore.set(name, value, options)
                                )
                            } catch {
                                // Ignore component header errors
                            }
                        },
                    },
                }
            );

            const { data: { session } } = await serverSupabase.auth.getSession();
            const userId = session?.user?.id;

            let pricingModelId = (order.type === 'b2c_client') 
                ? CLIENTES_HOGAR_ID 
                : GENERAL_INSTITUCIONAL_ID;
            const agreementPricesMap = new Map<string, number>();

            if (userId) {
                const { data: profile } = await serverSupabase
                    .from('profiles')
                    .select('id, role, profile_type, company_name, pricing_model_id, parent_id, logistics_data, parent:parent_id(pricing_model_id)')
                    .eq('id', userId)
                    .single();
                if (profile) {
                    pricingModelId = resolvePricingModelId({ ...profile, parent: Array.isArray(profile.parent) ? profile.parent[0] : profile.parent });
                    const effectiveClientId = profile.parent_id || userId;
                    let targetAgreementId: string | null = null;
                    const { data: activeAgreement } = await supabase
                        .from('quotes')
                        .select('id')
                        .eq('client_id', effectiveClientId)
                        .eq('status', 'agreement')
                        .maybeSingle();

                    if (activeAgreement?.id) {
                        targetAgreementId = activeAgreement.id;
                    } else {
                        let masterQuoteId = (profile.logistics_data as Record<string, unknown> | null)?.active_master_agreement_id as string | undefined;
                        if (!masterQuoteId) {
                            const { data: modelRow } = await supabase
                                .from('special_agreement_model_clients')
                                .select('model_id')
                                .in('client_id', [userId, profile.parent_id].filter(Boolean))
                                .limit(1)
                                .maybeSingle();
                            if (modelRow?.model_id) {
                                const { data: sam } = await supabase
                                    .from('special_agreement_models')
                                    .select('master_quote_id')
                                    .eq('id', modelRow.model_id)
                                    .maybeSingle();
                                masterQuoteId = sam?.master_quote_id;
                            }
                        }
                        if (masterQuoteId) targetAgreementId = masterQuoteId;
                    }

                    if (targetAgreementId) {
                        const { data: qItems } = await supabase
                            .from('quote_items')
                            .select('product_id, unit_price')
                            .eq('quote_id', targetAgreementId);
                        qItems?.forEach((qi: { product_id: string; unit_price: number }) => {
                            if (Number(qi.unit_price) > 0) {
                                agreementPricesMap.set(qi.product_id, Number(qi.unit_price));
                            }
                        });
                    }
                }
            }

            const getParsedWeight = (text?: string): number | null => parseCanonicalWeight(text);

            const { data: frioganSetting } = await supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'friogan_storefront_mode')
                .maybeSingle();
            const frioganMode = parseFrioganStorefrontMode(frioganSetting?.value);

            const productIds = items.map((item: { product_id: string }) => item.product_id);
            const { data: dbProducts, error: dbErr } = await supabase
                .from('products')
                .select('id, base_price, category, inventory_group, tags, web_unit, web_conversion_factor, weight_kg, unit_of_measure, pricing_model_prices(price, model_id), product_variants(sku, price_adjustment_percent, is_active, options)')
                .in('id', productIds);

            if (dbErr) {
                console.error("Pricing cache check failed:", dbErr.message);
                return NextResponse.json({ error: 'Unable to verify product pricing' }, { status: 500 });
            } else if (dbProducts) {
                for (const item of items) {
                    const dbProd = dbProducts.find((p: { id: string }) => p.id === item.product_id);
                    if (!dbProd) {
                        return NextResponse.json({ error: `Product not found: ${item.product_id}` }, { status: 400 });
                    }
                    if (isFrioganProteinProduct(dbProd) && frioganMode !== 'LIVE') {
                        return NextResponse.json({ error: 'Producto Friogan no disponible en el modo actual.' }, { status: 403 });
                    }
                    const isCrateDepositItem = item.product_id === STOREFRONT_CRATE_PRODUCT_ID;
                    const parsedWeight = getParsedWeight(item.unit) || getParsedWeight(item.variant_label);
                    const isKgProd = (dbProd.unit_of_measure || '').toLowerCase() === 'kg';
                    const unitFactor = resolvePublicOrderUnitFactor({
                        unit: item.unit,
                        parsedWeightKg: parsedWeight,
                        isKgProd,
                        webConversionFactor: dbProd.web_conversion_factor,
                    });

                    const basePrices: number[] = [];
                    if (isCrateDepositItem && dbProd.base_price && Number(dbProd.base_price) > 0) {
                        basePrices.push(Number(dbProd.base_price));
                    }
                    const agreedUnitPrice = agreementPricesMap.get(item.product_id);
                    if (agreedUnitPrice && agreedUnitPrice > 0) {
                        basePrices.push(agreedUnitPrice);
                    }
                    if (dbProd.pricing_model_prices) {
                        for (const p of dbProd.pricing_model_prices) {
                            if (p.price > 0) basePrices.push(p.price);
                        }
                    }

                    const factors = [unitFactor, 1, 0.5, dbProd.web_conversion_factor || 1];
                    if (parsedWeight !== null) factors.push(parsedWeight);

                    const allowedPrices: number[] = [];
                    for (const bp of basePrices) {
                        if (bp <= 0) continue;
                        for (const f of factors) {
                            if (f <= 0) continue;
                            const unadjusted = Math.ceil((bp * f) / 50) * 50;
                            allowedPrices.push(unadjusted);
                            if (dbProd.product_variants) {
                                for (const v of dbProd.product_variants) {
                                    if (v.price_adjustment_percent) {
                                        const adj = Math.ceil(((bp * (1 + v.price_adjustment_percent / 100)) * f) / 50) * 50;
                                        allowedPrices.push(adj);
                                    }
                                }
                            }
                        }
                    }

                    const positiveAllowed = allowedPrices.filter(p => p > 0);
                    const sentUnitPrice = Number(item.unit_price);
                    const isPriceValid = isCrateDepositItem
                        ? sentUnitPrice >= 0
                        : positiveAllowed.length > 0 && positiveAllowed.some(ap => Math.abs(ap - sentUnitPrice) <= 1);

                    if (!isPriceValid) {
                        console.error(`Price validation rejected: Product: ${item.product_id}, Sent price: ${sentUnitPrice}, Allowed:`, positiveAllowed);
                        return NextResponse.json({ error: 'Invalid item price detected.' }, { status: 400 });
                    }

                    const canonical = resolvePublicOrderItemCanonical({
                        quantity: Number(item.quantity) || 0,
                        unit: item.unit,
                        unitPrice: sentUnitPrice,
                        selectedOptions: item.selected_options || null,
                        isKgProd,
                        isCrateDepositItem,
                        productWebUnit: dbProd.web_unit,
                        webConversionFactor: dbProd.web_conversion_factor,
                        productWeightKg: dbProd.weight_kg,
                        parsedWeightKg: parsedWeight,
                    });

                    calculatedWeight += canonical.lineWeightKg;
                    canonicalItemsToInsert.push({
                        product_id: item.product_id,
                        quantity: canonical.quantity,
                        unit: canonical.unit,
                        unit_price: canonical.unit_price,
                        variant_label: item.variant_label || null,
                        selected_options: canonical.selected_options,
                        nickname: item.nickname || null,
                    });
                }
            }
        } catch (validationErr: unknown) {
            const msg = validationErr instanceof Error ? validationErr.message : String(validationErr);
            console.error("Backend price validation threw exception:", msg);
            return NextResponse.json({ error: 'Unable to verify order pricing' }, { status: 500 });
        }
        // Ensure profile_id is a valid UUID or null
        if (order.profile_id && (typeof order.profile_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order.profile_id))) {
            order.profile_id = null;
        }

        // Automatic B2C Customer Profile Registration / Upsert in CRM (public.profiles)
        try {
            const isB2C = order.type === 'b2c_client' || order.type === 'b2c_guest' || !order.type;
            const cName = customer_info?.name || '';
            const cPhone = customer_info?.phone || '';
            const cEmail = customer_info?.email || '';
            const cId = customer_info?.identification || '';
            const cAddress = customer_info?.address || order.shipping_address || '';
            const cLat = customer_info?.latitude || order.latitude || null;
            const cLng = customer_info?.longitude || order.longitude || null;

            // Recipient data
            const recNameMatch = (order.special_notes || '').match(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:\s*([^|]+)\|/i);
            const recPhoneMatch = (order.special_notes || '').match(/\[DESTINATARIO[^\]]*?Tel:\s*([^\]\n|]+)/i);
            const recName = customer_info?.recipient_name || (recNameMatch ? recNameMatch[1].trim() : null);
            const recPhone = customer_info?.recipient_phone || (recPhoneMatch ? recPhoneMatch[1].trim() : null);

            if (isB2C && (cPhone || cEmail || cName)) {
                let existingProfile: any = null;

                if (order.profile_id) {
                    const { data: pData } = await supabase.from('profiles').select('id, contact_name, address, logistics_data').eq('id', order.profile_id).maybeSingle();
                    if (pData) existingProfile = pData;
                }

                const cleanCPhone = cPhone ? cPhone.replace(/\D/g, '') : '';
                if (!existingProfile && (cleanCPhone || cEmail || cId)) {
                    let query = supabase.from('profiles').select('id, contact_name, address, logistics_data').eq('role', 'b2c_client');
                    if (cleanCPhone.length >= 7) {
                        const phoneTail = cleanCPhone.slice(-10);
                        query = query.or(`contact_phone.ilike.%${phoneTail}%,phone.ilike.%${phoneTail}%`);
                    } else if (cEmail) {
                        query = query.ilike('email', cEmail.trim());
                    } else if (cId) {
                        query = query.eq('nit', cId.trim());
                    }
                    const { data: matchedProfiles } = await query.limit(1).maybeSingle();
                    if (matchedProfiles) {
                        existingProfile = matchedProfiles;
                    }
                }

                const compileBeneficiaries = (existingList: any[] = []) => {
                    const map = new Map<string, any>();
                    (existingList || []).forEach(b => {
                        if (b && b.name) {
                            const k = `${b.name.toLowerCase().trim()}_${(b.phone || '').replace(/\D/g, '')}`;
                            map.set(k, b);
                        }
                    });
                    if (recName) {
                        const newKey = `${recName.toLowerCase().trim()}_${(recPhone || '').replace(/\D/g, '')}`;
                        map.set(newKey, {
                            name: recName,
                            phone: recPhone || '',
                            address: order.shipping_address || cAddress,
                            latitude: cLat,
                            longitude: cLng,
                            last_order_date: new Date().toISOString()
                        });
                    }
                    return Array.from(map.values());
                };

                if (existingProfile) {
                    order.profile_id = existingProfile.id;
                    const prevBeneficiaries = existingProfile.beneficiaries || existingProfile.logistics_data?.beneficiaries || [];
                    const updatedBeneficiaries = compileBeneficiaries(prevBeneficiaries);
                    const updatedLogistics = { ...(existingProfile.logistics_data || {}), beneficiaries: updatedBeneficiaries };

                    const updateFields: any = {
                        address: cAddress || undefined,
                        latitude: cLat || undefined,
                        longitude: cLng || undefined,
                        logistics_data: updatedLogistics,
                        geocoding_status: (cLat && cLng) ? 'VERIFIED' : 'PENDING'
                    };

                    try {
                        await supabase
                            .from('profiles')
                            .update({ ...updateFields, beneficiaries: updatedBeneficiaries })
                            .eq('id', existingProfile.id);
                    } catch {
                        // Fallback without beneficiaries column if table not yet migrated
                        await supabase
                            .from('profiles')
                            .update(updateFields)
                            .eq('id', existingProfile.id);
                    }
                } else if (cName && (cPhone || cEmail)) {
                    const newProfileId = crypto.randomUUID();
                    const initialBeneficiaries = compileBeneficiaries([]);
                    const initialLogistics = { beneficiaries: initialBeneficiaries };

                    const insertFields: any = {
                        id: newProfileId,
                        role: 'b2c_client',
                        company_name: cName,
                        contact_name: cName,
                        contact_phone: cPhone,
                        phone: cPhone,
                        email: cEmail || null,
                        nit: cId || null,
                        address: cAddress || 'Dirección de entrega web',
                        city: 'Bogotá',
                        municipality: 'Bogotá',
                        latitude: cLat || null,
                        longitude: cLng || null,
                        is_active: true,
                        pricing_model_id: CLIENTES_HOGAR_ID,
                        document_type: 'remission',
                        remission_with_prices: true,
                        logistics_data: initialLogistics,
                        geocoding_status: (cLat && cLng) ? 'VERIFIED' : 'PENDING'
                    };

                    let newProfile = null;
                    try {
                        const { data, error } = await supabase
                            .from('profiles')
                            .insert({ ...insertFields, beneficiaries: initialBeneficiaries })
                            .select('id')
                            .single();
                        if (!error) newProfile = data;
                    } catch {
                        // Fallback without beneficiaries column
                    }

                    if (!newProfile) {
                        const { data, error: fbErr } = await supabase
                            .from('profiles')
                            .insert(insertFields)
                            .select('id')
                            .single();
                        if (!fbErr) newProfile = data;
                    }

                    // Blindaje contra Race Conditions: Si la inserción falló por conflicto concurrente, re-consultar el perfil recién creado
                    if (!newProfile && cleanCPhone.length >= 7) {
                        const phoneTail = cleanCPhone.slice(-10);
                        const { data: raceWinner } = await supabase
                            .from('profiles')
                            .select('id')
                            .eq('role', 'b2c_client')
                            .or(`contact_phone.ilike.%${phoneTail}%,phone.ilike.%${phoneTail}%`)
                            .limit(1)
                            .maybeSingle();
                        if (raceWinner) newProfile = raceWinner;
                    }

                    if (newProfile) {
                        order.profile_id = newProfile.id;
                    }
                }
            }
            // Si es modalidad obsequio B2C, enriquecer logistics_data para trazabilidad en remisión física ($0 COP)
            if (customer_info?.is_gift || recName) {
                order.logistics_data = {
                    ...(order.logistics_data || {}),
                    is_b2c_gift: true,
                    is_gift_remission: true,
                    sender_name: cName || 'Cliente FruFresco',
                    recipient_name: recName || '',
                    recipient_phone: recPhone || ''
                };
            }
        } catch (profileSyncErr: any) {
            console.error('Exception during B2C profile sync in checkout:', profileSyncErr.message);
        }

        // 1. Crear la cabecera del pedido (blindaje server-side anti-spoofing de pago + peso real)
        order.payment_status = order.payment_method === 'payroll_deduction' ? 'payroll_authorized' : 'Pendiente';
        order.total_weight_kg = Number(calculatedWeight.toFixed(2));
        delete order.wompi_transaction_id;
        if (order.status !== 'pending_payment') {
            order.status = 'pending_approval';
        }

        let { data: orderData, error: orderError } = await supabase
            .from('orders')
            .insert(order)
            .select()
            .single();

        if (orderError && order.logistics_data) {
            const { logistics_data: _ignored, ...orderWithoutLogistics } = order;
            const retry = await supabase
                .from('orders')
                .insert(orderWithoutLogistics)
                .select()
                .single();
            orderData = retry.data;
            orderError = retry.error;
        }

        if (orderError) {
            console.error('Error inserting public order:', orderError);
            return NextResponse.json({ error: orderError.message }, { status: 500 });
        }

        // 2. Adjuntar el ID del pedido a los items con whitelist estricta de columnas
        const orderItemsData = canonicalItemsToInsert.map((item) => ({
            order_id: orderData.id,
            product_id: item.product_id,
            quantity: item.quantity,
            unit: item.unit,
            unit_price: item.unit_price,
            variant_label: item.variant_label,
            selected_options: item.selected_options,
            nickname: item.nickname,
        }));

        const { error: itemsError } = await supabase
            .from('order_items')
            .insert(orderItemsData);

        if (itemsError) {
            console.error('Error inserting public order items. Compensating by deleting orphan order:', itemsError);
            // Compensación ACID: Eliminar orden huérfana para evitar registros corruptos sin productos
            await supabase.from('orders').delete().eq('id', orderData.id);
            return NextResponse.json({ error: `Error registrando los productos del pedido: ${itemsError.message}` }, { status: 500 });
        }

        try {
            await rebalanceStagingSpacesForDates(supabase, [orderData.delivery_date]);
        } catch (rebErr) {
            console.warn('[Public Order API] Advertencia rebalanceando espacios:', rebErr);
        }

        // Escenario 229 (SDD): Si el pedido es de un colaborador con Deducción de Nómina (Crédito Empleado),
        // registrar de forma atómica en inventory_movements para alimentar la Columna N y la vista de HR.
        if (orderData.payment_method === 'payroll_deduction') {
            try {
                let warehouseId = null;
                const { data: whData } = await supabase.from('warehouses').select('id').limit(1).single();
                if (whData?.id) warehouseId = whData.id;

                const orderTag = orderData.sequence_id ? `#PED-${orderData.sequence_id}` : `#${orderData.id.slice(0, 6).toUpperCase()}`;
                const deliveryIso = orderData.delivery_date ? `${orderData.delivery_date}T12:00:00.000Z` : new Date().toISOString();
                
                const collabName = orderData.logistics_data?.collaborator_name || customer_info?.name || 'Colaborador FruFresco';
                const collabDocId = orderData.logistics_data?.collaborator_document_id || customer_info?.identification || 'S/N';

                const payrollMovements = items.map((item: any) => {
                    const qtyNum = parseFloat(item.quantity?.toString() || '0');
                    const unitPrice = parseFloat(item.unit_price?.toString() || '0');
                    const lineTotal = Math.round(qtyNum * unitPrice);
                    const uom = item.unit || 'Kg';

                    return {
                        product_id: item.product_id,
                        warehouse_id: warehouseId,
                        quantity: -qtyNum,
                        type: 'exit',
                        reference_type: 'employee_sale',
                        reference_id: orderData.id,
                        notes: `[VENTA NÓMINA HOGAR WEB] Pedido ${orderTag} | Columna N: ${qtyNum.toFixed(2)} ${uom} | Empleado: ${collabName} (Doc: ${collabDocId}) | Valor Nómina: ${lineTotal.toLocaleString('es-CO')}`,
                        created_at: deliveryIso
                    };
                });

                if (payrollMovements.length > 0) {
                    const { error: payrollErr } = await supabase
                        .from('inventory_movements')
                        .insert(payrollMovements);
                    if (payrollErr) {
                        console.error('Error insertando movimientos de nómina en pedido público:', payrollErr);
                    }
                }
            } catch (payrollCatchErr) {
                console.error('Exception registrando deducción de nómina en orden pública:', payrollCatchErr);
            }
        }

        return NextResponse.json({ success: true, order: orderData });

    } catch (error: any) {
        console.error('Public Order API Error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
