import { NextResponse } from 'next/server';
import { resolvePricingModelId, isB2BProfile, CLIENTES_HOGAR_ID, GENERAL_INSTITUCIONAL_ID } from '@/lib/pricingUtils';
import { resolveAgreementPricingServer } from '@/lib/orders/resolveAgreementPricingServer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';
import { getBogotaDateString } from '@/lib/dateUtils';
import { rebalanceStagingSpacesForDates } from '@/lib/server/rebalanceStagingSpacesServer';
import { getParsedWeight as parseCanonicalWeight } from '@/lib/orderUtils';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';
import { calculateCollaboratorCheckoutPricing } from '@/lib/hr/collaboratorCheckoutPricing';
import { parseStoreVacationConfig } from '@/lib/colombianHolidays';
import { validatePublicOrderDeliveryGate, type PublicOrderStoreStatus } from '@/lib/orders/deliveryDateGate';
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

        // Blindaje server-side de store_status, receso operativo, corte horario y días permitidos
        const { data: gateSettings, error: gateError } = await supabase
            .from('app_settings')
            .select('key, value')
            .in('key', [
                'store_status',
                'store_vacation_config',
                'enable_cutoff_rules',
                'cutoff_hour_public',
                'allow_sunday_deliveries',
                'allow_holiday_deliveries',
                'b2c_delivery_allowed_days',
            ]);

        if (gateError) {
            console.error('Delivery gate settings query failed:', gateError.message);
            return NextResponse.json(
                {
                    error: 'No se pudo verificar la disponibilidad operativa de la tienda. Intenta nuevamente.',
                    code: 'STORE_GATE_UNAVAILABLE',
                },
                { status: 503 }
            );
        }

        const gateMap = new Map<string, string>();
        (gateSettings || []).forEach((s: any) => {
            if (s?.key) gateMap.set(s.key, String(s.value ?? ''));
        });

        const rawGateStatus = (gateMap.get('store_status') || 'open').trim();
        const storeStatus: PublicOrderStoreStatus =
            rawGateStatus === 'closed' || rawGateStatus === 'vacation_preorder' ? rawGateStatus : 'open';
        const cutoffHourParsed = Number(gateMap.get('cutoff_hour_public'));
        const cutoffHourPublic = Number.isFinite(cutoffHourParsed) && cutoffHourParsed > 0 ? cutoffHourParsed : 17;
        let b2cAllowedDays: number[] | null = null;
        const rawAllowedDays = gateMap.get('b2c_delivery_allowed_days');
        if (rawAllowedDays) {
            try {
                const parsedDays = JSON.parse(rawAllowedDays);
                if (Array.isArray(parsedDays) && parsedDays.length > 0) {
                    b2cAllowedDays = parsedDays.map((n) => Number(n));
                }
            } catch {}
        }

        const isOrderB2B = order.type === 'b2b_client';
        const isOrderWarehousePickup =
            order.fulfillment_mode === 'warehouse_pickup' ||
            order.logistics_data?.fulfillment_mode === 'warehouse_pickup';

        const deliveryGate = validatePublicOrderDeliveryGate({
            storeStatus,
            vacationConfig: parseStoreVacationConfig(gateMap.get('store_vacation_config')),
            deliveryDate: order.delivery_date,
            cutoffEnabled: gateMap.get('enable_cutoff_rules') !== 'false',
            cutoffHourPublic,
            allowSundays: gateMap.get('allow_sunday_deliveries') === 'true',
            allowHolidays: gateMap.get('allow_holiday_deliveries') === 'true',
            b2cAllowedDays,
            isB2B: isOrderB2B,
            isWarehousePickup: isOrderWarehousePickup,
        });

        if ('code' in deliveryGate) {
            return NextResponse.json(
                {
                    error: deliveryGate.error,
                    code: deliveryGate.code,
                    next_valid_date: deliveryGate.nextValidDate || null,
                },
                { status: deliveryGate.httpStatus }
            );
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
        let isVerifiedCollabOrder = false;
        const ivaRateByProductId = new Map<string, number>();
        const grossUnitPriceByProductId = new Map<string, number>();

        // Validate prices securely against database precalculated cache
        try {
            const authHeader = request.headers.get('authorization') || '';
            const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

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

            let userId: string | undefined;
            if (bearerToken) {
                const { data: tokenUser } = await supabase.auth.getUser(bearerToken);
                userId = tokenUser?.user?.id;
            }
            if (!userId) {
                const { data: cookieUser } = await serverSupabase.auth.getUser();
                userId = cookieUser?.user?.id;
            }

            let pricingModelId = (order.type === 'b2c_client')
                ? CLIENTES_HOGAR_ID
                : GENERAL_INSTITUCIONAL_ID;
            const agreementPricesMap = new Map<string, number>();
            let isAuthenticatedB2B = false;
            let allowOffAgreementB2B = true;
            let agreementProductIdsB2B = new Set<string>();

            if (userId) {
                const { data: profile } = await serverSupabase
                    .from('profiles')
                    .select('id, role, profile_type, company_name, pricing_model_id, parent_id, is_active, logistics_data, parent:parent_id(pricing_model_id)')
                    .eq('id', userId)
                    .single();
                if (profile) {
                    const normalizedProfile = { ...profile, parent: Array.isArray(profile.parent) ? profile.parent[0] : profile.parent };
                    isAuthenticatedB2B = isB2BProfile(normalizedProfile) && profile.role !== 'b2c_client';
                    if (isAuthenticatedB2B) {
                        if (profile.is_active === false) {
                            return NextResponse.json({ error: 'Tu cuenta o sucursal se encuentra inactiva.' }, { status: 403 });
                        }
                        const todayBogota = getBogotaDateString();
                        const pRes = await resolveAgreementPricingServer(
                            userId,
                            order.delivery_date || todayBogota,
                            'B2B',
                            todayBogota
                        );
                        if (pRes.status !== 200 || !pRes.data?.success) {
                            return NextResponse.json({ error: pRes.data?.error || 'Error resolviendo acuerdo comercial B2B.' }, { status: 500 });
                        }
                        if (pRes.data.isUnpricedNoAgreement || pRes.data.isExpiredOver30Days) {
                            return NextResponse.json(
                                { error: 'Tu cuenta B2B no cuenta con un acuerdo comercial vigente para confirmar pedidos web.' },
                                { status: 403 }
                            );
                        }
                        allowOffAgreementB2B = pRes.data.allowOffAgreementPurchases !== false;
                        agreementProductIdsB2B = new Set<string>(Array.isArray(pRes.data.agreementProductIds) ? pRes.data.agreementProductIds : []);
                        const cPrices = pRes.data.contractPrices || {};
                        for (const [pid, priceVal] of Object.entries(cPrices)) {
                            if (Number(priceVal) > 0) {
                                agreementPricesMap.set(pid, Number(priceVal));
                            }
                        }
                    } else {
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
                                if (sam?.master_quote_id) targetAgreementId = sam.master_quote_id;
                            }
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
            }

            const getParsedWeight = (text?: string): number | null => parseCanonicalWeight(text);

            const { data: frioganSetting } = await supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'friogan_storefront_mode')
                .maybeSingle();
            const frioganMode = parseFrioganStorefrontMode(frioganSetting?.value);

            // Escenario 544: Excluir modelos manual_fixed (ej. Lista Colaboradores & Segundas) del checkout público (anti-spoofing)
            const manualFixedModelIds = new Set<string>();
            const mfRes = await supabase
                .from('pricing_models')
                .select('id, name, pricing_mode');
            if (!mfRes.error && mfRes.data) {
                for (const m of mfRes.data as any[]) {
                    if (m.pricing_mode === 'manual_fixed' || m.name === 'Lista Colaboradores & Segundas') {
                        manualFixedModelIds.add(m.id);
                    }
                }
            }

            // Escenario 695 Bloque 1: Verificación server-side por sesión autenticada (prohibido lookup anónimo por body)
            let verifiedCollaborator: { id: string; contact_name: string; document_id: string; role: string } | null = null;
            let authProfileForCollab: any = null;
            if (userId && !isAuthenticatedB2B) {
                const { data: authProf } = await supabase
                    .from('profiles')
                    .select('id, role, is_active, collaborator_id')
                    .eq('id', userId)
                    .maybeSingle();
                authProfileForCollab = authProf;
                if (authProf && authProf.is_active !== false && authProf.collaborator_id) {
                    const cRes = await supabase
                        .from('collaborators')
                        .select('id, contact_name, document_id, role, is_active, employment_status, store_payroll_enabled')
                        .eq('id', authProf.collaborator_id)
                        .maybeSingle();
                    const cRow = cRes.data as any;
                    const empStatus = String(cRow?.employment_status || 'active').toLowerCase();
                    if (
                        cRow &&
                        cRow.is_active !== false &&
                        ['active', 'incapacitated', 'vacation'].includes(empStatus) &&
                        cRow.store_payroll_enabled !== false
                    ) {
                        verifiedCollaborator = {
                            id: cRow.id,
                            contact_name: cRow.contact_name,
                            document_id: cRow.document_id || '',
                            role: cRow.role || '',
                        };
                    }
                }
            }

            if (order.payment_method === 'payroll_deduction' && !verifiedCollaborator) {
                return NextResponse.json(
                    { error: 'Solo los colaboradores activos autenticados de FruFresco pueden usar Deducción de Nómina.' },
                    { status: 403 }
                );
            }
            if (verifiedCollaborator) {
                if (order.payment_method && order.payment_method !== 'payroll_deduction') {
                    return NextResponse.json(
                        { error: 'Los colaboradores autenticados operan exclusivamente con Deducción de Nómina.' },
                        { status: 400 }
                    );
                }
                order.payment_method = 'payroll_deduction';
                order.profile_id = authProfileForCollab?.id || userId;
                order.logistics_data = {
                    ...(order.logistics_data || {}),
                    is_employee_order: true,
                    collaborator_id: verifiedCollaborator.id,
                    collaborator_name: verifiedCollaborator.contact_name,
                    collaborator_document_id: verifiedCollaborator.document_id || 'S/N',
                    collaborator_discount_pct: 5,
                };
                isVerifiedCollabOrder = true;
            }

            const productIds = items.map((item: { product_id: string }) => item.product_id);
            const { data: dbProducts, error: dbErr } = await supabase
                .from('products')
                .select('id, category, inventory_group, tags, web_unit, web_conversion_factor, weight_kg, unit_of_measure, iva_rate, pricing_model_prices(price, model_id), product_variants(sku, price_adjustment_percent, is_active, options)')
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
                    const agreedUnitPrice = agreementPricesMap.get(item.product_id);
                    if (agreedUnitPrice && agreedUnitPrice > 0) {
                        basePrices.push(agreedUnitPrice);
                    }
                    if (isAuthenticatedB2B && !isCrateDepositItem) {
                        if (!agreementProductIdsB2B.has(item.product_id) && !allowOffAgreementB2B) {
                            return NextResponse.json({ error: 'Producto fuera de acuerdo comercial para esta cuenta B2B.' }, { status: 403 });
                        }
                        // Escenario 626: Cuenta B2B autenticada jamás hereda pricing_model_prices (ni General Institucional)
                    } else if (verifiedCollaborator && !isCrateDepositItem) {
                        // Escenario 695: Colaborador autenticado toma exclusivamente tarifa pública CLIENTES_HOGAR_ID
                        if (dbProd.pricing_model_prices) {
                            for (const p of dbProd.pricing_model_prices) {
                                if (manualFixedModelIds.has(p.model_id)) continue;
                                if (p.model_id === CLIENTES_HOGAR_ID && p.price > 0) {
                                    basePrices.push(p.price);
                                }
                            }
                        }
                    } else if (dbProd.pricing_model_prices) {
                        for (const p of dbProd.pricing_model_prices) {
                            if (manualFixedModelIds.has(p.model_id)) continue;
                            if (p.price > 0 && !(agreementPricesMap.size > 0 && p.model_id === GENERAL_INSTITUCIONAL_ID)) {
                                basePrices.push(p.price);
                            }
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
                            if (verifiedCollaborator && !isCrateDepositItem) {
                                allowedPrices.push(Math.round(unadjusted * 0.95));
                                allowedPrices.push(Math.ceil((unadjusted * 0.95) / 50) * 50);
                            }
                            if (dbProd.product_variants) {
                                for (const v of dbProd.product_variants) {
                                    if (v.price_adjustment_percent) {
                                        const adj = Math.ceil(((bp * (1 + v.price_adjustment_percent / 100)) * f) / 50) * 50;
                                        allowedPrices.push(adj);
                                        if (verifiedCollaborator && !isCrateDepositItem) {
                                            allowedPrices.push(Math.round(adj * 0.95));
                                            allowedPrices.push(Math.ceil((adj * 0.95) / 50) * 50);
                                        }
                                    }
                                }
                            }
                        }
                    }

                    const positiveAllowed = allowedPrices.filter(p => p > 0);
                    const sentUnitPrice = Number(item.unit_price);
                    const isAllowedB2BOffAgreementZero = isAuthenticatedB2B && !isCrateDepositItem && allowOffAgreementB2B && !agreementProductIdsB2B.has(item.product_id) && sentUnitPrice === 0;
                    const isPriceValid = isCrateDepositItem
                        ? sentUnitPrice >= 0
                        : isAllowedB2BOffAgreementZero || (positiveAllowed.length > 0 && positiveAllowed.some(ap => Math.abs(ap - sentUnitPrice) <= 2));

                    if (!isPriceValid) {
                        console.error(`Price validation rejected: Product: ${item.product_id}, Sent price: ${sentUnitPrice}, Allowed:`, positiveAllowed);
                        return NextResponse.json({ error: 'Invalid item price detected.' }, { status: 400 });
                    }

                    ivaRateByProductId.set(item.product_id, Number((dbProd as any).iva_rate) || 0);
                    if (verifiedCollaborator && !isCrateDepositItem && basePrices.length > 0) {
                        const grossBp = Math.ceil((basePrices[0] * unitFactor) / 50) * 50;
                        grossUnitPriceByProductId.set(item.product_id, grossBp);
                    } else {
                        grossUnitPriceByProductId.set(item.product_id, sentUnitPrice);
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
            const isB2C = !isVerifiedCollabOrder && (order.type === 'b2c_client' || order.type === 'b2c_guest' || !order.type);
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

        // 1. Crear la cabecera del pedido (blindaje server-side anti-spoofing de pago + peso real + tope nómina)
        const resolvedFulfillmentMode = (order.fulfillment_mode === 'warehouse_pickup' || order.logistics_data?.fulfillment_mode === 'warehouse_pickup')
            ? 'warehouse_pickup'
            : 'delivery';

        order.fulfillment_mode = resolvedFulfillmentMode;
        order.payment_status = order.payment_method === 'payroll_deduction' ? 'payroll_authorized' : 'Pendiente';
        order.total_weight_kg = Number(calculatedWeight.toFixed(2));
        delete order.wompi_transaction_id;
        if (order.payment_method === 'payroll_deduction') {
            order.status = 'pending_approval';
        } else if (order.status !== 'pending_payment') {
            order.status = 'pending_approval';
        }

        if (order.payment_method === 'payroll_deduction') {
            const { data: empShipSettings } = await supabase
                .from('app_settings')
                .select('key, value')
                .in('key', ['employee_free_shipping_min', 'employee_delivery_fee']);
            const shipMap = new Map<string, number>();
            (empShipSettings || []).forEach((s: any) => shipMap.set(s.key, Number(s.value)));
            const empFreeMin = shipMap.get('employee_free_shipping_min') ?? 150000;
            const empFee = shipMap.get('employee_delivery_fee') ?? 5000;

            const pricing = calculateCollaboratorCheckoutPricing({
                items: canonicalItemsToInsert.map((it) => ({
                    productId: it.product_id,
                    quantity: Number(it.quantity) || 0,
                    unitPrice: grossUnitPriceByProductId.get(it.product_id) ?? Number(it.unit_price) ?? 0,
                    ivaRate: ivaRateByProductId.get(it.product_id) ?? 0,
                })),
                fulfillmentMode: resolvedFulfillmentMode,
                employeeFreeShippingMin: empFreeMin,
                employeeDeliveryFee: empFee,
                discountPct: 5,
            });

            // Fijar unit_price descontado canónico por ítem alimentario
            const lineByProd = new Map(pricing.lines.map((l) => [l.productId, l]));
            canonicalItemsToInsert = canonicalItemsToInsert.map((it) => {
                if (it.product_id === STOREFRONT_CRATE_PRODUCT_ID) return it;
                const line = lineByProd.get(it.product_id);
                return line ? { ...it, unit_price: line.discountedUnitPrice } : it;
            });

            order.delivery_fee = pricing.deliveryFee;
            order.subtotal = pricing.subtotal;
            order.tax = pricing.informativeTaxTotal;
            order.total = pricing.total;
            order.logistics_data = {
                ...(order.logistics_data || {}),
                crates_deposit_cop: pricing.cratesDepositTotal,
                gross_food_total_cop: pricing.grossFoodTotal,
            };

            const collabId = order.logistics_data?.collaborator_id || null;
            if (collabId) {
                const quota = await getCollaboratorMonthlyQuota(supabase, collabId, order.delivery_date);
                if (quota && (quota.consumedCop + order.total) > quota.monthlyCapCop) {
                    return NextResponse.json(
                        {
                            error: `Cupo mensual de nómina excedido. Disponible: $${quota.availableCop.toLocaleString('es-CO')} COP, Pedido: $${order.total.toLocaleString('es-CO')} COP.`,
                            code: 'PAYROLL_CAP_EXCEEDED',
                            availableCop: quota.availableCop,
                            monthlyCapCop: quota.monthlyCapCop,
                        },
                        { status: 422 }
                    );
                }
            }
        }

        let { data: orderData, error: orderError } = await supabase
            .from('orders')
            .insert(order)
            .select()
            .single();

        if (orderError && orderError.code === '42703') {
            const {
                fulfillment_mode: _fm,
                delivery_fee: _df,
                ...orderCore
            } = order;
            const retry1 = await supabase
                .from('orders')
                .insert(orderCore)
                .select()
                .single();
            orderData = retry1.data;
            orderError = retry1.error;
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

        if (resolvedFulfillmentMode !== 'warehouse_pickup') {
            try {
                await rebalanceStagingSpacesForDates(supabase, [orderData.delivery_date]);
            } catch (rebErr) {
                console.warn('[Public Order API] Advertencia rebalanceando espacios:', rebErr);
            }
        }

        // Escenario 695 Bloque 1: Registro atómico en inventory_movements (employee_sale) sin try/catch silencioso
        if (orderData.payment_method === 'payroll_deduction') {
            const foodItems = canonicalItemsToInsert.filter(
                (item) => item.product_id !== STOREFRONT_CRATE_PRODUCT_ID && item.quantity > 0
            );
            if (foodItems.length > 0) {
                let warehouseId = null;
                const { data: whData } = await supabase
                    .from('warehouses')
                    .select('id')
                    .eq('is_active', true)
                    .eq('is_inventory_enabled', true)
                    .order('id', { ascending: true })
                    .limit(1)
                    .maybeSingle();
                if (whData?.id) warehouseId = whData.id;

                const orderTag = orderData.sequence_id ? `#PED-${orderData.sequence_id}` : `#${orderData.id.slice(0, 6).toUpperCase()}`;
                const deliveryIso = orderData.delivery_date ? `${orderData.delivery_date}T17:00:00.000Z` : new Date().toISOString();
                const collabId = orderData.logistics_data?.collaborator_id || order.logistics_data?.collaborator_id || null;
                const collabName = orderData.logistics_data?.collaborator_name || customer_info?.name || 'Colaborador FruFresco';
                const collabDocId = orderData.logistics_data?.collaborator_document_id || customer_info?.identification || 'S/N';

                const payrollMovements = foodItems.map((item) => {
                    const qtyNum = Number(item.quantity) || 0;
                    const unitPrice = Number(item.unit_price) || 0;
                    const lineTotal = Math.round(qtyNum * unitPrice);
                    const uom = item.unit || 'Kg';

                    return {
                        product_id: item.product_id,
                        warehouse_id: warehouseId,
                        quantity: -qtyNum,
                        type: 'exit',
                        reference_type: 'employee_sale',
                        reference_id: orderData.id,
                        payroll_amount_cop: lineTotal,
                        collaborator_id: collabId,
                        notes: `[VENTA NÓMINA HOGAR WEB] Pedido ${orderTag} | Columna N: ${qtyNum.toFixed(2)} ${uom} | Empleado: ${collabName} (Doc: ${collabDocId}) | Valor Nómina: $${lineTotal.toLocaleString('es-CO')}`,
                        created_at: deliveryIso
                    };
                });

                const insRes = await supabase.from('inventory_movements').insert(payrollMovements);
                if (insRes.error) {
                    console.error('Error atómico insertando employee_sale; compensando orden:', insRes.error);
                    await supabase.from('order_items').delete().eq('order_id', orderData.id);
                    await supabase.from('orders').delete().eq('id', orderData.id);
                    return NextResponse.json(
                        { error: `No se pudo registrar el consumo en Columna N: ${insRes.error.message}` },
                        { status: 500 }
                    );
                }
            }
        }

        return NextResponse.json({ success: true, order: orderData });

    } catch (error: unknown) {
        return captureApiFailure(error, '/api/orders/public', {
            module: 'orders/public',
            source: 'api',
        });
    }
}
