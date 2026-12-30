import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { captureApiFailure, reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(request, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const profileId = request.nextUrl.searchParams.get('profileId') || '';
        if (!UUID_REGEX.test(profileId)) {
            return NextResponse.json({ error: 'profileId inválido o faltante' }, { status: 400 });
        }

        const { data: profile, error: profErr } = await supabaseAdmin
            .from('profiles')
            .select('id, parent_id, payment_days, logistics_data')
            .eq('id', profileId)
            .maybeSingle();

        if (profErr) {
            return NextResponse.json({ error: profErr.message }, { status: 500 });
        }
        if (!profile) {
            return NextResponse.json({ error: 'Perfil de cliente no encontrado' }, { status: 404 });
        }

        const groupRootId = profile.parent_id || profile.id;

        const [
            { data: dossierRow, error: dossierErr },
            { data: guardSetting, error: guardErr },
        ] = await Promise.all([
            supabaseAdmin
                .from('client_credit_dossiers')
                .select('cupo_aprobado, plazo_aprobado, credito_aprobado')
                .eq('profile_id', groupRootId)
                .maybeSingle(),
            supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'billing_credit_guard_mode')
                .maybeSingle(),
        ]);

        if (dossierErr || guardErr) {
            const firstErr = dossierErr || guardErr;
            await reportServerErrorToBlackBox({
                source: 'api',
                module: 'billing_credit_status',
                route: '/api/commercial/billing/credit-status',
                error: firstErr,
                metadata: { profileId, groupRootId },
            });
            return NextResponse.json(
                { error: firstErr?.message || 'Error consultando estado de cartera del cliente.' },
                { status: 500 }
            );
        }

        const PAGE_SIZE = 1000;
        const openBalances: Array<{
            id: string;
            net_balance: number | null;
            due_date: string | null;
            derived_payment_status: string | null;
        }> = [];
        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: batch, error: balErr } = await supabaseAdmin
                .from('v_billing_invoice_balances')
                .select('id, net_balance, due_date, derived_payment_status')
                .or(`profile_id.eq.${groupRootId},parent_id.eq.${groupRootId}`)
                .neq('derived_payment_status', 'paid')
                .order('id', { ascending: true })
                .range(from, from + PAGE_SIZE - 1);

            if (balErr) {
                await reportServerErrorToBlackBox({
                    source: 'api',
                    module: 'billing_credit_status',
                    route: '/api/commercial/billing/credit-status',
                    error: balErr,
                    metadata: { profileId, groupRootId, from },
                });
                return NextResponse.json(
                    { error: balErr.message || 'Error consultando saldos de cartera del cliente.' },
                    { status: 500 }
                );
            }
            const rows = batch || [];
            openBalances.push(...rows);
            if (rows.length < PAGE_SIZE) break;
        }

        const guardMode: 'alert' | 'block' =
            String(guardSetting?.value || 'alert').trim().toLowerCase() === 'block' ? 'block' : 'alert';

        const logisticsData =
            profile.logistics_data && typeof profile.logistics_data === 'object'
                ? (profile.logistics_data as { credit_limit?: number | string | null })
                : null;
        const creditLimit = Number(dossierRow?.cupo_aprobado ?? logisticsData?.credit_limit ?? 0) || 0;
        const paymentDays = Number(dossierRow?.plazo_aprobado ?? profile.payment_days ?? 0) || 0;

        const todayBogota = getBogotaDateString();
        let pendingDebt = 0;
        let hasOverdue = false;
        let overdueCount = 0;

        for (const inv of openBalances || []) {
            pendingDebt += Number(inv.net_balance) || 0;
            if (inv.due_date && diffBogotaDays(String(inv.due_date), todayBogota) > 0) {
                hasOverdue = true;
                overdueCount++;
            }
        }

        return NextResponse.json({
            creditLimit,
            paymentDays,
            pendingDebt,
            hasOverdue,
            overdueCount,
            guardMode,
        });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/commercial/billing/credit-status', { module: 'billing' });
    }
}
