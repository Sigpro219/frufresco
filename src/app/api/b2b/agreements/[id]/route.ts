import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import {
    authenticateRequestUser,
    getB2BSupabaseAdmin,
    isStaffB2BAuthorized,
    resolveUserB2BMemberships,
} from '@/lib/b2b/b2bAuthServer';
import { isValidUuid } from '@/lib/b2b/b2bAccessRequests';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import { getBogotaDateString } from '@/lib/dateUtils';
import { parseAgreementSnapshotName } from '@/lib/b2b/b2bAgreementUtils';

export const dynamic = 'force-dynamic';

export async function GET(
    request: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await context.params;
        if (!isValidUuid(id)) {
            return NextResponse.json({ error: 'ID de acuerdo inválido' }, { status: 400 });
        }

        const { searchParams } = new URL(request.url);
        const queryClientId = searchParams.get('clientId')?.trim() || '';
        const queryBranchId = searchParams.get('branchId')?.trim() || '';

        if ((queryClientId && !isValidUuid(queryClientId)) || (queryBranchId && !isValidUuid(queryBranchId))) {
            return NextResponse.json({ error: 'Parámetro de cliente o sede inválido' }, { status: 400 });
        }

        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const [agreementRes, callerProfileRes] = await Promise.all([
            supabaseAdmin
                .from('quotes')
                .select('id, quote_number, client_id, client_name, model_snapshot_name, start_date, valid_until, status, created_at, pricing_models(name)')
                .eq('id', id)
                .maybeSingle(),
            supabaseAdmin
                .from('profiles')
                .select('id, role, custom_permissions, profile_type')
                .eq('id', user.id)
                .maybeSingle(),
        ]);

        if (agreementRes.error) {
            return NextResponse.json({ error: agreementRes.error.message }, { status: 500 });
        }

        const agreement = agreementRes.data;
        if (!agreement) {
            return NextResponse.json({ error: 'Acuerdo comercial no encontrado' }, { status: 404 });
        }

        // Compuerta contractual P0: jamás emitir documento de acuerdo sobre cotizaciones draft/sent/cancelled/expired
        if (agreement.status !== 'agreement') {
            return NextResponse.json(
                { error: 'Este documento no corresponde a un Acuerdo Comercial vigente.' },
                { status: 403 }
            );
        }

        const isStaff = isStaffB2BAuthorized(callerProfileRes.data);
        let fallbackDisplayProfileId: string | null = null;

        if (!isStaff) {
            const memberships = await resolveUserB2BMemberships(supabaseAdmin, user.id);
            const allowedIdsForAuth = new Set<string>();
            const allowedDisplayIds = new Set<string>();

            for (const m of memberships) {
                allowedIdsForAuth.add(m.profile_id);
                allowedDisplayIds.add(m.profile_id);
                if (m.parent_id) {
                    allowedIdsForAuth.add(m.parent_id);
                    if (m.scope === 'parent_and_branches') {
                        allowedDisplayIds.add(m.parent_id);
                    }
                }
                for (const b of m.branches) {
                    allowedIdsForAuth.add(b.id);
                    allowedDisplayIds.add(b.id);
                }
            }

            // Validación Anti-IDOR sobre parámetros de querystring para display
            if (queryBranchId && !allowedDisplayIds.has(queryBranchId)) {
                return NextResponse.json({ error: 'No tienes permiso para consultar esta sucursal' }, { status: 403 });
            }
            if (queryClientId && !allowedDisplayIds.has(queryClientId)) {
                return NextResponse.json({ error: 'No tienes permiso para consultar este cliente' }, { status: 403 });
            }

            let authorized = Boolean(agreement.client_id && allowedIdsForAuth.has(agreement.client_id));

            if (!authorized && allowedIdsForAuth.size > 0) {
                const allowedArr = Array.from(allowedIdsForAuth);
                const [samRes, samClientsRes, sharedSettingsRes] = await Promise.all([
                    supabaseAdmin.from('special_agreement_models').select('id, master_quote_id').eq('master_quote_id', id),
                    supabaseAdmin.from('special_agreement_model_clients').select('model_id, client_id').in('client_id', allowedArr),
                    supabaseAdmin.from('app_settings').select('key, value').eq('key', `agreement_clients:${id}`),
                ]);

                const { linksByQuoteId } = buildUnifiedMasterClientLinks({
                    models: samRes.data || [],
                    modelClients: samClientsRes.data || [],
                    appSettingsRows: sharedSettingsRes.data || [],
                });

                const linkedClients = linksByQuoteId[id] || [];
                authorized = linkedClients.some((cid) => allowedIdsForAuth.has(cid));
            }

            if (!authorized) {
                return NextResponse.json({ error: 'No tienes permiso para consultar este acuerdo comercial' }, { status: 403 });
            }

            fallbackDisplayProfileId = queryBranchId || queryClientId || memberships[0]?.profile_id || null;
        } else {
            fallbackDisplayProfileId = queryBranchId || queryClientId || null;
        }

        const profileLookupId = agreement.client_id || fallbackDisplayProfileId;

        const [clientRes, itemsRes, specialModelRes, settingsRes] = await Promise.all([
            profileLookupId
                ? supabaseAdmin
                    .from('profiles')
                    .select('id, parent_id, company_name, contact_name, nit, phone, address, logistics_data')
                    .eq('id', profileLookupId)
                    .maybeSingle()
                : Promise.resolve({ data: null, error: null }),
            supabaseAdmin
                .from('quote_items')
                .select('id, quote_id, product_id, product_name, unit_price, iva_rate, products(id, accounting_id, name, name_en, unit_of_measure, category, is_active, iva_rate)')
                .eq('quote_id', id),
            supabaseAdmin
                .from('special_agreement_models')
                .select('name, start_date, valid_until')
                .eq('master_quote_id', id)
                .maybeSingle(),
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', ['provider_logo_url', 'app_logo_url']),
        ]);

        if (itemsRes.error) {
            return NextResponse.json({ error: itemsRes.error.message }, { status: 500 });
        }

        const specialModel = specialModelRes.data;
        const mqEnd = agreement.valid_until ? String(agreement.valid_until).split('T')[0] : '';
        const smEnd = specialModel?.valid_until ? String(specialModel.valid_until).split('T')[0] : '';
        const useSpecial = Boolean(smEnd && (!mqEnd || smEnd >= mqEnd));

        const mergedAgreement = {
            ...agreement,
            start_date: useSpecial ? (specialModel?.start_date || agreement.start_date) : agreement.start_date,
            valid_until: useSpecial ? specialModel!.valid_until : agreement.valid_until,
            model_snapshot_name: agreement.model_snapshot_name || specialModel?.name || `Acuerdo ${agreement.quote_number}`,
        };

        const activeItems = (itemsRes.data || []).filter((it: any) => {
            const p = Array.isArray(it.products) ? it.products[0] : it.products;
            return !p || p.is_active !== false;
        });

        const clientProfile = clientRes.data || null;
        let parentLogistics: Record<string, any> | null = null;
        const childLogistics: Record<string, any> = clientProfile?.logistics_data || {};
        if (
            clientProfile?.parent_id &&
            clientProfile.parent_id !== clientProfile.id &&
            (!childLogistics.billing_weight_unit || childLogistics.agreement_discount_pct === undefined)
        ) {
            const { data: parentData } = await supabaseAdmin
                .from('profiles')
                .select('logistics_data')
                .eq('id', clientProfile.parent_id)
                .maybeSingle();
            parentLogistics = parentData?.logistics_data || null;
        }

        const rawWeightUnit = childLogistics.billing_weight_unit ?? parentLogistics?.billing_weight_unit;
        const billingWeightUnit: 'lb' | 'kg' = String(rawWeightUnit || '').toLowerCase() === 'lb' ? 'lb' : 'kg';
        const rawProfileDiscount = childLogistics.agreement_discount_pct ?? parentLogistics?.agreement_discount_pct ?? null;
        const parsedTitle = parseAgreementSnapshotName(mergedAgreement.model_snapshot_name, rawProfileDiscount);

        const settingsMap: Record<string, string> = {};
        (settingsRes.data || []).forEach((s: any) => {
            settingsMap[s.key] = s.value;
        });

        return NextResponse.json({
            agreement: mergedAgreement,
            clientProfile,
            items: activeItems,
            todayBogota: getBogotaDateString(),
            isMasterAgreement: Boolean(!agreement.client_id),
            clientBillingMeta: {
                billingWeightUnit,
                agreementDiscountPct: parsedTitle.commercialDiscountPct,
            },
            branding: {
                providerLogoUrl: settingsMap.provider_logo_url || null,
                appLogoUrl: settingsMap.app_logo_url || null,
            },
        });
    } catch (err: any) {
        console.error('Error en GET /api/b2b/agreements/[id]:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/agreements/detail',
            route: '/api/b2b/agreements/[id]',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno', traceCode }, { status: 500 });
    }
}
