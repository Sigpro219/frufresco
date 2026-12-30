import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyBiometricsKioskOrHr } from '@/lib/hr/biometricsAuth';
import { checkHrRateLimit, getClientIp } from '@/lib/hr/hrRateLimit';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

/**
 * GET /api/hr/biometrics/roster
 * Entrega únicamente { collaborator_id, contact_name, embedding } de colaboradores con
 * biometric_enabled = true y consentimiento Ley 1581 vigente (cero cédulas, salarios ni PII).
 */
export async function GET(req: Request) {
    try {
        const rl = checkHrRateLimit(`bio_roster:${getClientIp(req)}`, 30, 60_000);
        if (!rl.allowed) {
            return NextResponse.json(
                { success: false, error: 'Demasiadas solicitudes al padrón biométrico. Intente en unos segundos.' },
                { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
            );
        }
        const supabaseAdmin = createAdminClient();
        const auth = await verifyBiometricsKioskOrHr(req, supabaseAdmin, 'kiosk_or_operate');
        if (!auth.ok) {
            const errAuth = auth as { status: number; error: string };
            return NextResponse.json({ success: false, error: errAuth.error }, { status: errAuth.status });
        }

        const { data: templates, error } = await supabaseAdmin
            .from('hr_biometric_templates')
            .select('collaborator_id, embedding, model_version, consent_document_id, collaborators!inner(id, contact_name, biometric_enabled, is_active, employment_status)')
            .eq('is_active', true);

        if (error) {
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        const roster = (templates || [])
            .filter((t: any) => {
                const col = Array.isArray(t.collaborators) ? t.collaborators[0] : t.collaborators;
                return (
                    col &&
                    col.is_active === true &&
                    col.biometric_enabled === true &&
                    col.employment_status !== 'retiro_en_proceso' &&
                    col.employment_status !== 'retirado' &&
                    Boolean(t.consent_document_id) &&
                    Array.isArray(t.embedding)
                );
            })
            .map((t: any) => {
                const col = Array.isArray(t.collaborators) ? t.collaborators[0] : t.collaborators;
                return {
                    collaborator_id: t.collaborator_id,
                    contact_name: String(col.contact_name || ''),
                    embedding: t.embedding,
                    model_version: String(t.model_version || 'human-v3'),
                };
            });

        return NextResponse.json({ success: true, roster });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/roster', { module: 'hr/biometrics/roster' });
    }
}
