import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const EnrollSchema = z.object({
    collaborator_id: z.string().uuid(),
    model_version: z.string().min(1).max(80),
    portrait_webp_base64: z.string().max(120000).optional(),
    embedding: z
        .array(z.number().finite())
        .refine((arr) => arr.length === 128 || arr.length === 512 || arr.length === 1024, {
            message: 'El vector facial debe tener 128, 512 o 1024 dimensiones.',
        })
        .refine((arr) => arr.some((v) => Math.abs(v) > 0), {
            message: 'El vector facial debe tener norma mayor a cero.',
        }),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const [
            { data: collabs, error: colErr },
            { data: consents, error: docErr },
            { data: templates, error: tplErr },
        ] = await Promise.all([
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, biometric_enabled, is_active, employment_status')
                .eq('is_active', true)
                .not('employment_status', 'in', '("retiro_en_proceso","retirado")')
                .order('contact_name', { ascending: true }),
            supabaseAdmin
                .from('hr_documents')
                .select('collaborator_id')
                .eq('doc_type', 'biometric_consent_1581')
                .eq('is_current', true),
            supabaseAdmin
                .from('hr_biometric_templates')
                .select('collaborator_id, enrolled_at')
                .eq('is_active', true),
        ]);

        if (colErr) {
            return NextResponse.json({ success: false, error: colErr.message }, { status: 500 });
        }
        if (docErr) {
            return NextResponse.json({ success: false, error: docErr.message }, { status: 500 });
        }
        if (tplErr) {
            return NextResponse.json({ success: false, error: tplErr.message }, { status: 500 });
        }

        const consentSet = new Set((consents || []).map((d: any) => d.collaborator_id));
        const tplMap = new Map<string, string | null>(
            (templates || []).map((t: any) => [t.collaborator_id, t.enrolled_at || null])
        );

        const candidates = (collabs || [])
            .map((c: any) => {
                const hasActiveTemplate = tplMap.has(c.id);
                return {
                    collaborator_id: c.id,
                    contact_name: String(c.contact_name || ''),
                    has_consent_1581: consentSet.has(c.id),
                    biometric_enabled: Boolean(c.biometric_enabled && hasActiveTemplate),
                    has_active_template: hasActiveTemplate,
                    enrolled_at: hasActiveTemplate ? tplMap.get(c.id) ?? null : null,
                };
            })
            .sort((a, b) => {
                const aReadyPending = a.has_consent_1581 && !a.has_active_template ? 0 : a.has_consent_1581 ? 1 : 2;
                const bReadyPending = b.has_consent_1581 && !b.has_active_template ? 0 : b.has_consent_1581 ? 1 : 2;
                if (aReadyPending !== bReadyPending) return aReadyPending - bReadyPending;
                return a.contact_name.localeCompare(b.contact_name, 'es');
            });

        return NextResponse.json({ success: true, candidates });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/enroll', { module: 'hr/biometrics/enroll' });
    }
}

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
        const { collaborator_id, model_version, embedding, portrait_webp_base64 } = parsed.data;

        const { data: targetCollab, error: colCheckErr } = await supabaseAdmin
            .from('collaborators')
            .select('id, is_active, employment_status')
            .eq('id', collaborator_id)
            .maybeSingle();

        if (colCheckErr) {
            return NextResponse.json({ success: false, error: colCheckErr.message }, { status: 500 });
        }
        if (!targetCollab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado.' }, { status: 404 });
        }
        if (
            targetCollab.is_active !== true ||
            targetCollab.employment_status === 'retiro_en_proceso' ||
            targetCollab.employment_status === 'retirado'
        ) {
            return NextResponse.json(
                { success: false, error: 'Colaborador inactivo o en retiro; no puede enrolarse.' },
                { status: 422 }
            );
        }

        // Compuerta Ley 1581: exige documento biometric_consent_1581 vigente
        const { data: consentDoc, error: consentErr } = await supabaseAdmin
            .from('hr_documents')
            .select('id')
            .eq('collaborator_id', collaborator_id)
            .eq('doc_type', 'biometric_consent_1581')
            .eq('is_current', true)
            .maybeSingle();

        if (consentErr) {
            return NextResponse.json({ success: false, error: consentErr.message }, { status: 500 });
        }

        if (!consentDoc) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Ley 1581/2012: debes archivar el Consentimiento Biométrico firmado antes de enrolar rostro.',
                },
                { status: 422 }
            );
        }

        let uploadedPortraitPath: string | null = null;
        if (typeof portrait_webp_base64 === 'string' && portrait_webp_base64.trim().length > 0) {
            const match = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(portrait_webp_base64.trim());
            if (!match) {
                return NextResponse.json(
                    { success: false, error: 'Fotografía de enrolamiento inválida (requiere data:image/webp;base64).' },
                    { status: 400 }
                );
            }
            const buf = Buffer.from(match[1], 'base64');
            if (buf.byteLength <= 0 || buf.byteLength > 81920) {
                return NextResponse.json(
                    { success: false, error: 'La fotografía de enrolamiento debe pesar máximo 80 KB.' },
                    { status: 400 }
                );
            }
            const portraitPath = `portraits/${collaborator_id}.webp`;
            const upRes = await supabaseAdmin.storage
                .from('hr-biometrics-evidence')
                .upload(portraitPath, buf, { contentType: 'image/webp', upsert: true });
            if (upRes.error) {
                return NextResponse.json(
                    { success: false, error: `Error guardando fotografía de enrolamiento: ${upRes.error.message}` },
                    { status: 500 }
                );
            }
            uploadedPortraitPath = portraitPath;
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
            if (uploadedPortraitPath) {
                await supabaseAdmin.storage.from('hr-biometrics-evidence').remove([uploadedPortraitPath]).catch(() => {});
            }
            return NextResponse.json({ success: false, error: upErr.message }, { status: 500 });
        }

        const collabUpdate: Record<string, unknown> = { biometric_enabled: true };
        if (uploadedPortraitPath) {
            collabUpdate.photo_path = uploadedPortraitPath;
        }
        const { error: colUpErr } = await supabaseAdmin
            .from('collaborators')
            .update(collabUpdate)
            .eq('id', collaborator_id);

        if (colUpErr) {
            if (uploadedPortraitPath) {
                await supabaseAdmin.storage.from('hr-biometrics-evidence').remove([uploadedPortraitPath]).catch(() => {});
            }
            return NextResponse.json({ success: false, error: colUpErr.message }, { status: 500 });
        }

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

        const { error: tplRevErr } = await supabaseAdmin
            .from('hr_biometric_templates')
            .update({ is_active: false, revoked_at: new Date().toISOString() })
            .eq('collaborator_id', collaboratorId);

        if (tplRevErr) {
            return NextResponse.json({ success: false, error: tplRevErr.message }, { status: 500 });
        }

        const { error: colRevErr } = await supabaseAdmin
            .from('collaborators')
            .update({
                biometric_enabled: false,
                photo_path: null,
                photo_display_consent: false,
            })
            .eq('id', collaboratorId);

        if (colRevErr) {
            return NextResponse.json({ success: false, error: colRevErr.message }, { status: 500 });
        }

        await supabaseAdmin.storage
            .from('hr-biometrics-evidence')
            .remove([`portraits/${collaboratorId}.webp`])
            .catch(() => {});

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
