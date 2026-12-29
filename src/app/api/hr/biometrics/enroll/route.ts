import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const EnrollSchema = z.object({
    collaborator_id: z.string().uuid(),
    model_version: z.string().min(1).max(80),
    embedding: z
        .array(z.number().finite())
        .refine((arr) => arr.length === 128 || arr.length === 512 || arr.length === 1024, {
            message: 'El vector facial debe tener 128, 512 o 1024 dimensiones.',
        }),
});

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = EnrollSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Datos de enrolamiento inválidos.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const { collaborator_id, model_version, embedding } = parsed.data;

        // Compuerta Ley 1581: exige documento biometric_consent_1581 vigente
        const { data: consentDoc } = await supabaseAdmin
            .from('hr_documents')
            .select('id')
            .eq('collaborator_id', collaborator_id)
            .eq('doc_type', 'biometric_consent_1581')
            .eq('is_current', true)
            .maybeSingle();

        if (!consentDoc) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Ley 1581/2012: debes archivar el Consentimiento Biométrico firmado antes de enrolar rostro.',
                },
                { status: 422 }
            );
        }

        const nowIso = new Date().toISOString();
        const { data: tpl, error: upErr } = await supabaseAdmin
            .from('hr_biometric_templates')
            .upsert(
                {
                    collaborator_id,
                    model_version,
                    embedding,
                    consent_document_id: consentDoc.id,
                    enrolled_by: auth.userId!,
                    enrolled_at: nowIso,
                    revoked_at: null,
                    is_active: true,
                },
                { onConflict: 'collaborator_id' }
            )
            .select('id, collaborator_id, model_version, consent_document_id, enrolled_at, is_active')
            .single();

        if (upErr) {
            return NextResponse.json({ success: false, error: upErr.message }, { status: 500 });
        }

        await supabaseAdmin
            .from('collaborators')
            .update({ biometric_enabled: true })
            .eq('id', collaborator_id);

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'BIOMETRIC_ENROLL',
            module: 'BIOMETRICS',
            details: {
                target_collaborator_id: collaborator_id,
                consent_document_id: consentDoc.id,
                dims: embedding.length,
            },
        });

        return NextResponse.json({ success: true, template: tpl });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/enroll', { module: 'hr/biometrics/enroll' });
    }
}

export async function DELETE(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const collaboratorId = searchParams.get('collaboratorId') || '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(collaboratorId)) {
            return NextResponse.json({ success: false, error: 'collaboratorId UUID válido requerido.' }, { status: 400 });
        }

        await supabaseAdmin
            .from('hr_biometric_templates')
            .update({ is_active: false, revoked_at: new Date().toISOString() })
            .eq('collaborator_id', collaboratorId);

        await supabaseAdmin
            .from('collaborators')
            .update({ biometric_enabled: false })
            .eq('id', collaboratorId);

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'BIOMETRIC_REVOKE',
            module: 'BIOMETRICS',
            details: { target_collaborator_id: collaboratorId },
        });

        return NextResponse.json({ success: true });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/enroll', { module: 'hr/biometrics/enroll' });
    }
}
