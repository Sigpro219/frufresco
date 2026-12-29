import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const punchId = searchParams.get('punchId')?.trim() || '';
        let path = searchParams.get('path')?.trim() || '';

        if (punchId) {
            const { data: punch } = await supabaseAdmin
                .from('hr_attendance_punches')
                .select('evidence_photo_path')
                .eq('id', punchId)
                .maybeSingle();
            path = String(punch?.evidence_photo_path || '');
        } else if (path) {
            const { data: punchByPath } = await supabaseAdmin
                .from('hr_attendance_punches')
                .select('evidence_photo_path')
                .eq('evidence_photo_path', path)
                .maybeSingle();
            if (!punchByPath) path = '';
        }

        if (!path || path.includes('..')) {
            return NextResponse.json({ success: false, error: 'Evidencia no encontrada o ruta inválida.' }, { status: 404 });
        }

        const { data, error } = await supabaseAdmin.storage
            .from('hr-biometrics-evidence')
            .createSignedUrl(path, 300);

        if (error || !data?.signedUrl) {
            return NextResponse.json(
                { success: false, error: error?.message || 'No se pudo generar URL firmada.' },
                { status: 404 }
            );
        }

        return NextResponse.json({ success: true, signedUrl: data.signedUrl, expiresInSeconds: 300 });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/evidence', { module: 'hr/biometrics/evidence' });
    }
}
