import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        // Exclusivo admin | sys_admin | admin.hr.manager | admin.hr.auditor (excluye assistant)
        const auth = await verifyHrPermission(req, supabaseAdmin, 'payroll_read_sensitive');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const { searchParams } = new URL(req.url);
        const mod = searchParams.get('module');
        const limit = Math.min(300, Math.max(20, Number(searchParams.get('limit')) || 120));

        let q = supabaseAdmin
            .from('audit_logs')
            .select('id, collaborator_id, collaborator_name, action, module, details, created_at')
            .order('created_at', { ascending: false })
            .limit(limit);

        if (mod && ['HR', 'PAYROLL', 'BIOMETRICS', 'SECURITY', 'SETTINGS'].includes(mod)) {
            q = q.eq('module', mod);
        } else {
            q = q.in('module', ['HR', 'PAYROLL', 'BIOMETRICS', 'SECURITY', 'SETTINGS']);
        }

        const { data, error } = await q;
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        const rows = (data || []).filter((r: any) => {
            if (r.module === 'HR' || r.module === 'PAYROLL' || r.module === 'BIOMETRICS') return true;
            if (r.module === 'SETTINGS') {
                const k = String(r.details?.key || '');
                return k.startsWith('hr_') || k.startsWith('employee_') || Boolean(r.details?.section);
            }
            if (r.module === 'SECURITY') {
                return Boolean(r.collaborator_id || r.details?.target_profile_id || String(r.action || '').includes('ROLE'));
            }
            return false;
        });

        return NextResponse.json({ success: true, logs: rows });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/audit-logs', { module: 'hr/audit-logs' });
    }
}
