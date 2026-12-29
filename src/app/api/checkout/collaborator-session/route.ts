import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const ELIGIBLE_EMP_STATUSES = new Set(['active', 'incapacitated', 'vacation']);

export async function GET(req: Request) {
    try {
        const authHeader = req.headers.get('authorization') || '';
        const token = authHeader.toLowerCase().startsWith('bearer ')
            ? authHeader.slice(7).trim()
            : '';

        if (!token) {
            return NextResponse.json({ eligible: false, error: 'Token requerido' }, { status: 401 });
        }

        const supabaseAdmin = createAdminClient();
        const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
        const authUser = userData?.user;
        if (userErr || !authUser) {
            return NextResponse.json({ eligible: false, error: 'Sesión inválida' }, { status: 401 });
        }

        const { data: profile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, is_active, collaborator_id')
            .eq('id', authUser.id)
            .maybeSingle();

        if (!profile || profile.is_active === false || !profile.collaborator_id) {
            return NextResponse.json({ eligible: false });
        }

        const normRole = String(profile.role || '').trim().toLowerCase();
        if (normRole === 'b2b_client') {
            return NextResponse.json({ eligible: false });
        }

        let collabRow: any = null;
        const cRes = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name, role, is_active, employment_status, store_payroll_enabled')
            .eq('id', profile.collaborator_id)
            .maybeSingle();

        if (cRes.error && cRes.error.code === '42703') {
            const fbRes = await supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, role, is_active')
                .eq('id', profile.collaborator_id)
                .maybeSingle();
            collabRow = fbRes.data;
        } else {
            collabRow = cRes.data;
        }

        if (!collabRow || collabRow.is_active === false) {
            return NextResponse.json({ eligible: false });
        }
        const empStatus = String(collabRow.employment_status || 'active').toLowerCase();
        if (!ELIGIBLE_EMP_STATUSES.has(empStatus) || collabRow.store_payroll_enabled === false) {
            return NextResponse.json({ eligible: false });
        }

        const [{ data: shipSettings }, quota] = await Promise.all([
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', ['employee_free_shipping_min', 'employee_delivery_fee']),
            getCollaboratorMonthlyQuota(supabaseAdmin, collabRow.id),
        ]);

        const shipMap = new Map<string, number>();
        (shipSettings || []).forEach((r: any) => shipMap.set(r.key, Number(r.value)));

        return NextResponse.json({
            eligible: true,
            collaboratorId: collabRow.id,
            contactName: collabRow.contact_name || '',
            role: collabRow.role || '',
            remainingCapCop: quota ? quota.availableCop : 0,
            exceeded: quota ? quota.exceeded : true,
            freeShippingMinCop: shipMap.get('employee_free_shipping_min') ?? 150000,
            deliveryFeeCop: shipMap.get('employee_delivery_fee') ?? 5000,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/checkout/collaborator-session', { module: 'checkout' });
    }
}
