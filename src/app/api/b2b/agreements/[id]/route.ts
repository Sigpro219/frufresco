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

        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { data: agreement, error: agreementErr } = await supabaseAdmin
            .from('quotes')
            .select('*, pricing_models(*)')
            .eq('id', id)
            .maybeSingle();

        if (agreementErr) {
            return NextResponse.json({ error: agreementErr.message }, { status: 500 });
        }
        if (!agreement) {
            return NextResponse.json({ error: 'Acuerdo comercial no encontrado' }, { status: 404 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        const isStaff = isStaffB2BAuthorized(callerProfile);

        if (!isStaff) {
            const memberships = await resolveUserB2BMemberships(supabaseAdmin, user.id);
            const allowedIds = new Set<string>();
            for (const m of memberships) {
                allowedIds.add(m.profile_id);
                if (m.parent_id) allowedIds.add(m.parent_id);
                for (const b of m.branches) allowedIds.add(b.id);
            }

            let authorized = Boolean(agreement.client_id && allowedIds.has(agreement.client_id));

            if (!authorized && allowedIds.size > 0) {
                const allowedArr = Array.from(allowedIds);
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
                authorized = linkedClients.some((cid) => allowedIds.has(cid));
            }

            if (!authorized) {
                return NextResponse.json({ error: 'No tienes permiso para consultar este acuerdo comercial' }, { status: 403 });
            }
        }

        const [clientRes, itemsRes, settingsRes] = await Promise.all([
            agreement.client_id
                ? supabaseAdmin
                    .from('profiles')
                    .select('company_name, contact_name, nit, phone, address')
                    .eq('id', agreement.client_id)
                    .maybeSingle()
                : Promise.resolve({ data: null, error: null }),
            supabaseAdmin
                .from('quote_items')
                .select('id, quote_id, product_id, product_name, quantity, unit_price, products(name, name_en, unit_of_measure)')
                .eq('quote_id', id),
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', ['provider_logo_url', 'app_logo_url']),
        ]);

        if (itemsRes.error) {
            return NextResponse.json({ error: itemsRes.error.message }, { status: 500 });
        }

        const settingsMap: Record<string, string> = {};
        (settingsRes.data || []).forEach((s: any) => {
            settingsMap[s.key] = s.value;
        });

        return NextResponse.json({
            agreement,
            clientProfile: clientRes.data || null,
            items: itemsRes.data || [],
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
