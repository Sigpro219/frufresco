import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';

export const revalidate = 0;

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

        const parentId = currentProfile?.parent_id || null;
        let parentProfile: { id: string; parent_id?: string | null; logistics_data?: any } | null = null;
        if (parentId) {
            const { data: pData } = await supabase
                .from('profiles')
                .select('id, parent_id, logistics_data')
                .eq('id', parentId)
                .maybeSingle();
            parentProfile = pData;
        }

        const fetchQuoteWithItems = async (filterCol: string, filterVal: string) => {
            const { data: quotesData } = await supabase
                .from('quotes')
                .select(`
                    *,
                    quote_items(
                        *,
                        products(id, accounting_id, name, name_en, unit_of_measure, image_url, category, is_active)
                    )
                `)
                .eq(filterCol, filterVal)
                .eq('status', 'agreement')
                .order('created_at', { ascending: false });
            return quotesData || [];
        };

        // Escenario 627 F4: (1) targetClientId C3 -> (2) targetClientId C2 -> (3) parentId C3 -> (4) parentId C2 -> (5) fallback app_settings targetClientId -> (6) fallback app_settings parentId
        let activeQuotes = await fetchQuoteWithItems('client_id', targetClientId);

        const resolveMasterQuote = async (
            cid: string,
            authoritativeOnly: boolean,
            linksByQuoteId: Record<string, string[]>,
            authoritativeQuoteIds: Set<string>
        ) => {
            for (const [quoteId, linkedIds] of Object.entries(linksByQuoteId)) {
                const isAuth = authoritativeQuoteIds.has(quoteId);
                if (authoritativeOnly ? !isAuth : isAuth) continue;
                if (linkedIds.includes(cid)) {
                    const masterQuotes = await fetchQuoteWithItems('id', quoteId);
                    if (masterQuotes.length > 0) {
                        const { data: specialModel } = await supabase
                            .from('special_agreement_models')
                            .select('name, start_date, valid_until')
                            .eq('master_quote_id', quoteId)
                            .maybeSingle();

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
                }
            }
            return [];
        };

        if (activeQuotes.length === 0) {
            const lookupIds = [targetClientId, parentId].filter((id): id is string => Boolean(id));
            const [samRes, samClientsRes, sharedSettingsRes] = await Promise.all([
                supabase.from('special_agreement_models').select('id, master_quote_id'),
                lookupIds.length > 0
                    ? supabase.from('special_agreement_model_clients').select('model_id, client_id').in('client_id', lookupIds)
                    : Promise.resolve({ data: [] }),
                supabase.from('app_settings').select('key, value').ilike('key', 'agreement_clients:%')
            ]);

            const { linksByQuoteId, authoritativeQuoteIds } = buildUnifiedMasterClientLinks({
                models: samRes.data || [],
                modelClients: samClientsRes.data || [],
                appSettingsRows: sharedSettingsRes.data || []
            });

            // (2) targetClientId C2
            activeQuotes = await resolveMasterQuote(targetClientId, true, linksByQuoteId, authoritativeQuoteIds);

            // (3) parentId C3
            if (activeQuotes.length === 0 && parentId) {
                activeQuotes = await fetchQuoteWithItems('client_id', parentId);
            }

            // (4) parentId C2
            if (activeQuotes.length === 0 && parentId) {
                activeQuotes = await resolveMasterQuote(parentId, true, linksByQuoteId, authoritativeQuoteIds);
            }

            // (5) fallback app_settings targetClientId
            if (activeQuotes.length === 0) {
                activeQuotes = await resolveMasterQuote(targetClientId, false, linksByQuoteId, authoritativeQuoteIds);
            }

            // (6) fallback app_settings parentId
            if (activeQuotes.length === 0 && parentId) {
                activeQuotes = await resolveMasterQuote(parentId, false, linksByQuoteId, authoritativeQuoteIds);
            }
        }

        const pricesMap: Record<string, number> = {};
        if (activeQuotes.length > 0 && activeQuotes[0].quote_items) {
            activeQuotes[0].quote_items.forEach((qi: any) => {
                if (qi.product_id && Number(qi.unit_price) > 0) {
                    pricesMap[qi.product_id] = Number(qi.unit_price);
                }
            });
        }

        return NextResponse.json({
            agreements: activeQuotes,
            pricesMap,
            todayBogota,
            isMasterAgreement: Boolean(activeQuotes.length > 0 && !activeQuotes[0].client_id),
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
