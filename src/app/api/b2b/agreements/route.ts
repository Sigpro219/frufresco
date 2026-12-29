import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import { parseAgreementSnapshotName } from '@/lib/b2b/b2bAgreementUtils';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';

export const revalidate = 0;

const SAFE_QUOTES_SELECT = `
    id,
    quote_number,
    client_id,
    client_name,
    model_snapshot_name,
    start_date,
    valid_until,
    status,
    created_at,
    pricing_models(name),
    quote_items(
        id,
        quote_id,
        product_id,
        product_name,
        unit_price,
        iva_rate,
        products(
            id,
            accounting_id,
            name,
            name_en,
            unit_of_measure,
            image_url,
            category,
            is_active,
            iva_rate,
            options_config
        )
    )
`;

function filterQuoteItemsActive(quotes: any[]): any[] {
    return quotes.map((q) => {
        const rawItems: any[] = Array.isArray(q.quote_items) ? q.quote_items : [];
        const activeItems = rawItems.filter((qi) => {
            const p = Array.isArray(qi.products) ? qi.products[0] : qi.products;
            return !p || p.is_active !== false;
        });
        return { ...q, quote_items: activeItems };
    });
}

function mergeMasterModelDates(
    masterQuotes: any[],
    specialModel?: { name?: string | null; start_date?: string | null; valid_until?: string | null } | null
): any[] {
    return masterQuotes.map((mq) => {
        const mqEnd = mq.valid_until ? String(mq.valid_until).split('T')[0] : '';
        const smEnd = specialModel?.valid_until ? String(specialModel.valid_until).split('T')[0] : '';
        const useSpecial = Boolean(smEnd && (!mqEnd || smEnd >= mqEnd));
        return {
            ...mq,
            start_date: useSpecial ? (specialModel?.start_date || mq.start_date) : mq.start_date,
            valid_until: useSpecial ? specialModel!.valid_until : mq.valid_until,
            model_snapshot_name: mq.model_snapshot_name || specialModel?.name || `Acuerdo ${mq.quote_number}`,
        };
    });
}

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json({ error: access.error, agreements: [], pricesMap: {} }, { status: access.status });
        }

        const supabase = access.supabaseAdmin;
        const targetClientId = access.effectiveProfileId;
        const todayBogota = getBogotaDateString();

        const { data: currentProfile } = await supabase
            .from('profiles')
            .select('id, parent_id, logistics_data')
            .eq('id', targetClientId)
            .maybeSingle();

        const parentId = currentProfile?.parent_id && currentProfile.parent_id !== targetClientId
            ? currentProfile.parent_id
            : null;

        let parentLogistics: Record<string, any> | null = null;
        const childLogistics: Record<string, any> = currentProfile?.logistics_data || {};
        const needsParentLogistics =
            parentId &&
            (!childLogistics.billing_weight_unit || childLogistics.agreement_discount_pct === undefined);

        const lookupIds = [targetClientId, parentId].filter((id): id is string => Boolean(id));

        const [directQuotesRes, samRes, samClientsRes, parentLogisticsRes] = await Promise.all([
            supabase
                .from('quotes')
                .select(SAFE_QUOTES_SELECT)
                .in('client_id', lookupIds)
                .eq('status', 'agreement')
                .order('created_at', { ascending: false }),
            supabase
                .from('special_agreement_models')
                .select('id, master_quote_id, name, start_date, valid_until'),
            lookupIds.length > 0
                ? supabase
                    .from('special_agreement_model_clients')
                    .select('model_id, client_id')
                    .in('client_id', lookupIds)
                : Promise.resolve({ data: [] as any[] }),
            needsParentLogistics && parentId
                ? supabase.from('profiles').select('logistics_data').eq('id', parentId).maybeSingle()
                : Promise.resolve({ data: null }),
        ]);

        if (parentLogisticsRes.data?.logistics_data) {
            parentLogistics = parentLogisticsRes.data.logistics_data;
        }

        const allDirectQuotes = directQuotesRes.data || [];
        const targetDirectQuotes = allDirectQuotes.filter((q: any) => q.client_id === targetClientId);
        const parentDirectQuotes = parentId ? allDirectQuotes.filter((q: any) => q.client_id === parentId) : [];

        const specialModelByQuoteId = new Map<string, { name?: string | null; start_date?: string | null; valid_until?: string | null }>();
        (samRes.data || []).forEach((sm: any) => {
            if (sm.master_quote_id) {
                specialModelByQuoteId.set(sm.master_quote_id, sm);
            }
        });

        const { linksByQuoteId, authoritativeQuoteIds } = buildUnifiedMasterClientLinks({
            models: samRes.data || [],
            modelClients: samClientsRes.data || [],
            appSettingsRows: [],
        });

        const resolveMasterQuote = async (
            cid: string,
            authoritativeOnly: boolean,
            customLinksByQuoteId: Record<string, string[]>,
            customAuthoritativeIds: Set<string>
        ) => {
            for (const [quoteId, linkedIds] of Object.entries(customLinksByQuoteId)) {
                const isAuth = customAuthoritativeIds.has(quoteId);
                if (authoritativeOnly ? !isAuth : isAuth) continue;
                if (linkedIds.includes(cid)) {
                    const { data: masterQuotes } = await supabase
                        .from('quotes')
                        .select(SAFE_QUOTES_SELECT)
                        .eq('id', quoteId)
                        .eq('status', 'agreement')
                        .order('created_at', { ascending: false });

                    if (masterQuotes && masterQuotes.length > 0) {
                        return mergeMasterModelDates(masterQuotes, specialModelByQuoteId.get(quoteId) || null);
                    }
                }
            }
            return [];
        };

        // Precedencia estricta Escenario 627 F4:
        // (1) target C3 -> (2) target C2 -> (3) parent C3 -> (4) parent C2 -> (5) target app_settings -> (6) parent app_settings
        let activeQuotes: any[] = targetDirectQuotes;

        if (activeQuotes.length === 0) {
            activeQuotes = await resolveMasterQuote(targetClientId, true, linksByQuoteId, authoritativeQuoteIds);
        }
        if (activeQuotes.length === 0 && parentId) {
            activeQuotes = parentDirectQuotes;
        }
        if (activeQuotes.length === 0 && parentId) {
            activeQuotes = await resolveMasterQuote(parentId, true, linksByQuoteId, authoritativeQuoteIds);
        }

        if (activeQuotes.length === 0) {
            const { data: sharedSettingsRows } = await supabase
                .from('app_settings')
                .select('key, value')
                .like('key', 'agreement_clients:%');

            const fallbackLinks = buildUnifiedMasterClientLinks({
                models: samRes.data || [],
                modelClients: samClientsRes.data || [],
                appSettingsRows: sharedSettingsRows || [],
            });

            activeQuotes = await resolveMasterQuote(
                targetClientId,
                false,
                fallbackLinks.linksByQuoteId,
                fallbackLinks.authoritativeQuoteIds
            );
            if (activeQuotes.length === 0 && parentId) {
                activeQuotes = await resolveMasterQuote(
                    parentId,
                    false,
                    fallbackLinks.linksByQuoteId,
                    fallbackLinks.authoritativeQuoteIds
                );
            }
        }

        const sanitizedQuotes = filterQuoteItemsActive(activeQuotes);

        const pricesMap: Record<string, number> = {};
        if (sanitizedQuotes.length > 0 && sanitizedQuotes[0].quote_items) {
            sanitizedQuotes[0].quote_items.forEach((qi: any) => {
                if (qi.product_id && Number(qi.unit_price) > 0) {
                    pricesMap[qi.product_id] = Number(qi.unit_price);
                }
            });
        }

        const rawWeightUnit = childLogistics.billing_weight_unit ?? parentLogistics?.billing_weight_unit;
        const billingWeightUnit: 'lb' | 'kg' = String(rawWeightUnit || '').toLowerCase() === 'lb' ? 'lb' : 'kg';
        const rawProfileDiscount = childLogistics.agreement_discount_pct ?? parentLogistics?.agreement_discount_pct ?? null;
        const primarySnapshot = sanitizedQuotes[0]?.model_snapshot_name || null;
        const parsedTitle = parseAgreementSnapshotName(primarySnapshot, rawProfileDiscount);

        return NextResponse.json({
            agreements: sanitizedQuotes,
            pricesMap,
            todayBogota,
            isMasterAgreement: Boolean(sanitizedQuotes.length > 0 && !sanitizedQuotes[0].client_id),
            clientBillingMeta: {
                billingWeightUnit,
                agreementDiscountPct: parsedTitle.commercialDiscountPct,
            },
        });
    } catch (err: unknown) {
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/agreements',
            route: '/api/b2b/agreements',
            error: err,
        });
        return NextResponse.json({ agreements: [], pricesMap: {}, traceCode }, { status: 500 });
    }
}
