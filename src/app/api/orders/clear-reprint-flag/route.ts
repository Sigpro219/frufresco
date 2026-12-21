import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';

function getSupabaseAdmin() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    if (!supabaseUrl || !serviceRoleKey) {
        throw new Error('Supabase admin environment variables are missing');
    }
    return createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false },
    });
}

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const orderIds: string[] = Array.isArray(body?.orderIds)
            ? body.orderIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
            : [];
        const flag: 'remission_reprint' | 'invoice_adjustment' =
            body?.flag === 'invoice_adjustment' ? 'invoice_adjustment' : 'remission_reprint';

        if (orderIds.length === 0) {
            return NextResponse.json({ success: true, cleared: 0 });
        }

        const supabaseAdmin = getSupabaseAdmin();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: 'error' in auth ? auth.error : 'No autorizado' },
                { status: 'status' in auth ? auth.status : 401 }
            );
        }

        const { data: rows, error: fetchErr } = await supabaseAdmin
            .from('orders')
            .select('id, logistics_data')
            .in('id', orderIds);

        if (fetchErr) {
            return NextResponse.json({ success: false, error: fetchErr.message }, { status: 500 });
        }

        const nowIso = new Date().toISOString();
        let cleared = 0;

        for (const row of rows || []) {
            const log = row.logistics_data && typeof row.logistics_data === 'object'
                ? { ...(row.logistics_data as Record<string, any>) }
                : {};

            if (flag === 'invoice_adjustment') {
                if (log.requires_invoice_adjustment !== true) continue;
                log.requires_invoice_adjustment = false;
                log.invoice_adjustment_resolved_at = nowIso;
                log.invoice_adjustment_resolved_by = auth.actorName;

                const { error: updErr } = await supabaseAdmin
                    .from('orders')
                    .update({ logistics_data: log })
                    .eq('id', row.id);
                if (!updErr) {
                    cleared++;
                    await insertAuditLogSafe(supabaseAdmin, {
                        action: 'RESOLVE_INVOICE_ADJUSTMENT_ALERT',
                        module: 'BILLING',
                        collaboratorId: auth.userId,
                        collaboratorName: auth.actorName,
                        details: { order_id: row.id, resolved_at: nowIso },
                    });
                }
                continue;
            }

            if (log.requires_remission_reprint !== true) continue;
            log.requires_remission_reprint = false;
            log.remission_reprinted_at = nowIso;
            log.remission_reprinted_by = auth.actorName;

            const { error: updErr } = await supabaseAdmin
                .from('orders')
                .update({ logistics_data: log })
                .eq('id', row.id);
            if (!updErr) cleared++;
        }

        return NextResponse.json({ success: true, cleared });
    } catch (err: any) {
        return NextResponse.json(
            { success: false, error: err?.message || 'Error interno' },
            { status: 500 }
        );
    }
}
