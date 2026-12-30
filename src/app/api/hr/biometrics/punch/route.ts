import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { verifyBiometricsKioskOrHr } from '@/lib/hr/biometricsAuth';
import { checkHrRateLimit, getClientIp } from '@/lib/hr/hrRateLimit';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getAvatarPresetSrc, resolvePublicAvatarUrl } from '@/lib/hr/hrAvatarCatalog';
import {
    DEFAULT_FACE_MATCH_MIN_SCORE,
    DEFAULT_FACE_MIN_LIVENESS,
    evaluatePunchSequenceTransition,
    isWithinDebounceWindow,
    resolveEffectivePunchAt,
    resolvePunchWorkDate,
} from '@/lib/hr/biometricsHelpers';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

async function resolvePunchAvatarUrl(
    supabaseAdmin: ReturnType<typeof createAdminClient>,
    collab: { photo_path?: string | null; photo_display_consent?: boolean | null; avatar_preset?: string | null } | null | undefined
): Promise<string> {
    const fallback = getAvatarPresetSrc(collab?.avatar_preset);
    if (collab?.photo_display_consent === true && collab?.photo_path) {
        try {
            const signed = await supabaseAdmin.storage
                .from('hr-biometrics-evidence')
                .createSignedUrl(collab.photo_path, 60);
            return resolvePublicAvatarUrl({
                photoDisplayConsent: true,
                portraitSignedUrl: signed.data?.signedUrl || null,
                avatarPreset: collab.avatar_preset,
            });
        } catch {
            return fallback;
        }
    }
    return fallback;
}

const PostPunchSchema = z.object({
    client_event_id: z.string().uuid(),
    collaborator_id: z.string().uuid().optional(),
    fallback_code: z.string().min(3).max(64).optional(),
    punch_type: z.enum(['clock_in', 'lunch_out', 'lunch_in', 'clock_out', 'break_out', 'break_in']),
    captured_at_client: z.string().min(10),
    method: z.enum(['face_liveness', 'qr_fallback', 'doc_fallback', 'manual_hr']),
    match_score: z.number().min(0).max(1).optional(),
    liveness_score: z.number().min(0).max(1).optional(),
    evidence_webp_base64: z.string().optional(),
    manual_reason: z.string().min(3).max(400).optional(),
});

const PatchPunchSchema = z.object({
    punch_id: z.string().uuid(),
    verification_status: z.enum(['approved', 'rejected']),
    manual_reason: z.string().min(3).max(400),
    effective_at: z.string().optional(),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const { searchParams } = new URL(req.url);
        const workDate = searchParams.get('workDate') || getBogotaDateString();
        const onlyOdd = searchParams.get('onlyOdd') === 'true';

        let query = supabaseAdmin
            .from('hr_attendance_punches')
            .select('*, collaborators(id, contact_name, document_id, role)')
            .eq('work_date', workDate)
            .order('effective_at', { ascending: false })
            .limit(400);

        if (onlyOdd) {
            query = query.eq('is_odd_unresolved', true);
        }

        const { data, error } = await query;
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        return NextResponse.json({ success: true, workDate, punches: data || [] });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/punch', { module: 'hr/biometrics/punch' });
    }
}

export async function POST(req: Request) {
    try {
        const rl = checkHrRateLimit(`bio_punch:${getClientIp(req)}`, 60, 60_000);
        if (!rl.allowed) {
            return NextResponse.json(
                { success: false, error: 'Demasiadas marcaciones desde esta estación. Espere unos segundos.' },
                { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
            );
        }
        const supabaseAdmin = createAdminClient();
        const auth = await verifyBiometricsKioskOrHr(req, supabaseAdmin, 'kiosk_or_operate');
        if (!auth.ok) {
            const errAuth = auth as { status: number; error: string };
            return NextResponse.json({ success: false, error: errAuth.error }, { status: errAuth.status });
        }

        const parsed = PostPunchSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        if (body.method === 'face_liveness') {
            if (
                typeof body.match_score !== 'number' ||
                body.match_score < DEFAULT_FACE_MATCH_MIN_SCORE ||
                typeof body.liveness_score !== 'number' ||
                body.liveness_score < DEFAULT_FACE_MIN_LIVENESS
            ) {
                return NextResponse.json(
                    {
                        success: false,
                        error: 'Puntaje biométrico o antisuplantación insuficiente; actualiza el kiosco o usa respaldo QR/Cédula.',
                    },
                    { status: 422 }
                );
            }
        }

        if (body.method === 'manual_hr' && (auth.source !== 'hr' || !body.manual_reason)) {
            return NextResponse.json(
                { success: false, error: 'Marcación manual requiere sesión RH y motivo obligatorio.' },
                { status: 403 }
            );
        }

        // Idempotencia por client_event_id
        const { data: existingEvent } = await supabaseAdmin
            .from('hr_attendance_punches')
            .select('*')
            .eq('client_event_id', body.client_event_id)
            .maybeSingle();

        if (existingEvent) {
            const { data: existingCollab } = await supabaseAdmin
                .from('collaborators')
                .select('contact_name, photo_path, photo_display_consent, avatar_preset')
                .eq('id', existingEvent.collaborator_id)
                .maybeSingle();
            const idempAvatarUrl = await resolvePunchAvatarUrl(supabaseAdmin, existingCollab);
            return NextResponse.json({
                success: true,
                idempotent: true,
                collaborator_name: existingCollab?.contact_name || 'Colaborador',
                avatar_url: idempAvatarUrl,
                punch: existingEvent,
            });
        }

        // Resolver colaborador por collaborator_id o fallback_code (QR / cédula)
        const collabSelect = 'id, contact_name, biometric_enabled, employment_status, is_active, photo_path, photo_display_consent, avatar_preset';
        let collab: any = null;
        if (body.collaborator_id) {
            const { data } = await supabaseAdmin
                .from('collaborators')
                .select(collabSelect)
                .eq('id', body.collaborator_id)
                .maybeSingle();
            collab = data;
        } else if (body.fallback_code) {
            const code = body.fallback_code.trim();
            if (!/^[A-Za-z0-9_-]{3,64}$/.test(code)) {
                return NextResponse.json({ success: false, error: 'Código QR o documento inválido.' }, { status: 400 });
            }
            const byQr = await supabaseAdmin
                .from('collaborators')
                .select(collabSelect)
                .eq('qr_token', code)
                .maybeSingle();
            if (byQr.data) {
                collab = byQr.data;
            } else {
                const byDoc = await supabaseAdmin
                    .from('collaborators')
                    .select(collabSelect)
                    .eq('document_id', code)
                    .maybeSingle();
                collab = byDoc.data;
            }
        }

        if (!collab) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado.' }, { status: 404 });
        }
        if (!collab.is_active || collab.employment_status === 'retiro_en_proceso' || collab.employment_status === 'retirado') {
            return NextResponse.json({ success: false, error: 'Colaborador inactivo o en retiro.' }, { status: 422 });
        }

        const receivedAtIso = new Date().toISOString();
        const { effectiveAtIso, clockSkewSeconds, requiresReview } = resolveEffectivePunchAt(body.captured_at_client, receivedAtIso);
        const punchBogotaDate = getBogotaDateString(effectiveAtIso);

        // Leer configuración de antirrebote y turno asignado
        const [{ data: debounceRow }, { data: assignments }, { data: lastPunch }] = await Promise.all([
            supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'hr_biometrics_debounce_min')
                .maybeSingle(),
            supabaseAdmin
                .from('hr_shift_assignments')
                .select('effective_from, effective_to, hr_shifts(start_time, end_time, crosses_midnight)')
                .eq('collaborator_id', collab.id)
                .order('effective_from', { ascending: false })
                .limit(10),
            supabaseAdmin
                .from('hr_attendance_punches')
                .select('effective_at')
                .eq('collaborator_id', collab.id)
                .neq('verification_status', 'rejected')
                .order('effective_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ]);

        const debounceMin = Math.max(1, Number(debounceRow?.value) || 2);
        if (body.method !== 'manual_hr' && isWithinDebounceWindow(lastPunch?.effective_at, effectiveAtIso, debounceMin)) {
            return NextResponse.json(
                { success: false, error: `Ventana antirrebote (${debounceMin} min) activa.` },
                { status: 409 }
            );
        }

        const activeAssign = (assignments || []).find(
            (a: any) =>
                (!a.effective_from || a.effective_from <= punchBogotaDate) &&
                (!a.effective_to || a.effective_to >= punchBogotaDate)
        );
        const shift = activeAssign ? (Array.isArray(activeAssign.hr_shifts) ? activeAssign.hr_shifts[0] : activeAssign.hr_shifts) : null;
        const workDate = resolvePunchWorkDate(effectiveAtIso, shift);

        if (body.method !== 'manual_hr') {
            const { data: dayPunches, error: seqErr } = await supabaseAdmin
                .from('hr_attendance_punches')
                .select('id, punch_type, effective_at, received_at_server, verification_status')
                .eq('collaborator_id', collab.id)
                .eq('work_date', workDate)
                .neq('verification_status', 'rejected')
                .order('effective_at', { ascending: true })
                .order('received_at_server', { ascending: true })
                .order('id', { ascending: true });

            if (seqErr) {
                return NextResponse.json({ success: false, error: seqErr.message }, { status: 500 });
            }

            const seq = evaluatePunchSequenceTransition((dayPunches || []) as any, body.punch_type);
            if (!seq.ok) {
                return NextResponse.json(
                    {
                        success: false,
                        code: seq.code || 'INVALID_PUNCH_SEQUENCE',
                        error: seq.error,
                        allowed_next: seq.allowedNext,
                        work_date: workDate,
                    },
                    { status: 409 }
                );
            }
        }

        // Subir evidencia WebP <= 80KB si viene adjunta; en face_liveness sin evidencia -> pending_review
        let evidencePhotoPath: string | null = null;
        if (typeof body.evidence_webp_base64 === 'string' && body.evidence_webp_base64.trim() !== '') {
            const match = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(body.evidence_webp_base64.trim());
            if (!match) {
                return NextResponse.json(
                    { success: false, error: 'Formato de evidencia WebP inválido.' },
                    { status: 400 }
                );
            }
            const buf = Buffer.from(match[1], 'base64');
            if (buf.byteLength <= 0 || buf.byteLength > 81920) {
                return NextResponse.json(
                    { success: false, error: 'La evidencia fotográfica excede el límite de 80 KB.' },
                    { status: 400 }
                );
            }
            const path = `${collab.id}/${workDate}/${body.client_event_id}.webp`;
            const upRes = await supabaseAdmin.storage
                .from('hr-biometrics-evidence')
                .upload(path, buf, { contentType: 'image/webp', upsert: true });
            if (!upRes.error) {
                evidencePhotoPath = path;
            }
        }

        const isFallback = body.method === 'qr_fallback' || body.method === 'doc_fallback';
        const missingFaceEvidence = body.method === 'face_liveness' && !evidencePhotoPath;
        const verificationStatus =
            body.method === 'manual_hr'
                ? 'approved'
                : requiresReview || isFallback || missingFaceEvidence
                    ? 'pending_review'
                    : 'verified';

        const { data: inserted, error: insErr } = await supabaseAdmin
            .from('hr_attendance_punches')
            .insert({
                client_event_id: body.client_event_id,
                collaborator_id: collab.id,
                work_date: workDate,
                punch_type: body.punch_type,
                captured_at_client: body.captured_at_client,
                received_at_server: receivedAtIso,
                effective_at: effectiveAtIso,
                clock_skew_seconds: clockSkewSeconds,
                method: body.method,
                match_score: body.match_score ?? null,
                liveness_score: body.liveness_score ?? null,
                evidence_photo_path: evidencePhotoPath,
                verification_status: verificationStatus,
                manual_reason: body.manual_reason ?? null,
                reviewed_by: body.method === 'manual_hr' ? auth.actorUserId : null,
                reviewed_at: body.method === 'manual_hr' ? receivedAtIso : null,
            })
            .select()
            .single();

        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        // Si registra clock_out, resolver cualquier is_odd_unresolved del mismo work_date
        if (body.punch_type === 'clock_out') {
            await supabaseAdmin
                .from('hr_attendance_punches')
                .update({ is_odd_unresolved: false })
                .eq('collaborator_id', collab.id)
                .eq('work_date', workDate)
                .eq('is_odd_unresolved', true);
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.source === 'hr' ? auth.actorCollaboratorId : collab.id,
            collaboratorName: auth.source === 'hr' ? 'RH Kiosco/Manual' : collab.contact_name,
            action: 'BIOMETRIC_PUNCH',
            module: 'BIOMETRICS',
            details: {
                punch_id: inserted.id,
                target_collaborator_id: collab.id,
                punch_type: body.punch_type,
                method: body.method,
                verification_status: verificationStatus,
                work_date: workDate,
            },
        });

        const avatarUrl = await resolvePunchAvatarUrl(supabaseAdmin, collab);

        return NextResponse.json({
            success: true,
            collaborator_name: collab.contact_name,
            avatar_url: avatarUrl,
            punch: inserted,
            message: verificationStatus === 'pending_review'
                ? 'Marcación registrada pendiente de validación RH.'
                : 'Marcación verificada.',
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/punch', { module: 'hr/biometrics/punch' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const parsed = PatchPunchSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;
        const nowIso = new Date().toISOString();

        const updateData: Record<string, any> = {
            verification_status: body.verification_status,
            manual_reason: body.manual_reason,
            reviewed_by: auth.userId,
            reviewed_at: nowIso,
            is_odd_unresolved: false,
        };
        if (body.effective_at) {
            updateData.effective_at = body.effective_at;
        }

        const { data, error } = await supabaseAdmin
            .from('hr_attendance_punches')
            .update(updateData)
            .eq('id', body.punch_id)
            .select()
            .single();

        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'BIOMETRIC_PUNCH_REVIEW',
            module: 'BIOMETRICS',
            details: {
                punch_id: body.punch_id,
                verification_status: body.verification_status,
                manual_reason: body.manual_reason,
            },
        });

        return NextResponse.json({ success: true, punch: data });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/biometrics/punch', { module: 'hr/biometrics/punch' });
    }
}
