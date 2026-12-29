import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { MULTI_RECORD_DOC_TYPES, type HrDocumentType } from '@/lib/hr/hrCatalogs';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const VALID_DOC_TYPES = new Set<string>([
    'medical_exam',
    'uniform_delivery',
    'driver_license',
    'invima_food_handler',
    'background_check',
    'apprenticeship_stage_cert',
    'resume_cv',
    'national_id',
    'signed_contract',
    'biometric_consent_1581',
    'loan_signed_receipt',
    'termination_clearance',
    'vacation_notice',
    'final_settlement',
    'bank_certificate',
    'eps_certificate',
    'afp_certificate',
    'cesantias_certificate',
    'arl_affiliation',
    'ccf_affiliation',
    'child_birth_certificate',
    'diploma_cert',
]);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const collaboratorId = String(searchParams.get('collaboratorId') || '').trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(collaboratorId)) {
            return NextResponse.json({ success: false, error: 'collaboratorId inválido' }, { status: 400 });
        }

        const { data: docs, error } = await supabaseAdmin
            .from('hr_documents')
            .select('*')
            .eq('collaborator_id', collaboratorId)
            .eq('is_current', true)
            .order('uploaded_at', { ascending: false });

        if (error) {
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        const withUrls = await Promise.all(
            (docs || []).map(async (doc: any) => {
                let signedUrl: string | null = null;
                if (doc.file_path) {
                    const { data: signed } = await supabaseAdmin.storage
                        .from('hr-documents')
                        .createSignedUrl(doc.file_path, 300);
                    signedUrl = signed?.signedUrl || null;
                }
                return { ...doc, signedUrl, expiresInSeconds: 300 };
            })
        );

        return NextResponse.json({ success: true, documents: withUrls });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/documents', { module: 'hr/documents' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const formData = await req.formData();
        const file = formData.get('file') as File | null;
        const collaboratorId = String(formData.get('collaboratorId') || '').trim();
        const docType = String(formData.get('docType') || '').trim();
        const subtypeLabel = String(formData.get('subtypeLabel') || '').trim() || null;
        const issuedAt = String(formData.get('issuedAt') || '').trim() || null;
        const expiresAt = String(formData.get('expiresAt') || '').trim() || null;

        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(collaboratorId)) {
            return NextResponse.json({ success: false, error: 'collaboratorId inválido' }, { status: 400 });
        }
        if (!VALID_DOC_TYPES.has(docType)) {
            return NextResponse.json({ success: false, error: 'docType no permitido' }, { status: 400 });
        }
        if (!file) {
            return NextResponse.json({ success: false, error: 'Archivo requerido' }, { status: 400 });
        }
        if (!ALLOWED_MIME_TYPES.has(file.type)) {
            return NextResponse.json(
                { success: false, error: 'Formato no permitido. Solo PDF, JPG, PNG o WebP.' },
                { status: 400 }
            );
        }
        if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
            return NextResponse.json(
                { success: false, error: 'El archivo debe pesar entre 1 byte y 10 MB.' },
                { status: 400 }
            );
        }

        const ext = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1] || 'bin';
        const storagePath = `${collaboratorId}/${docType}/${randomUUID()}.${ext}`;
        const buffer = Buffer.from(await file.arrayBuffer());

        const { error: upErr } = await supabaseAdmin.storage
            .from('hr-documents')
            .upload(storagePath, buffer, {
                contentType: file.type,
                upsert: false,
            });

        if (upErr) {
            return NextResponse.json({ success: false, error: upErr.message }, { status: 500 });
        }

        let nextVersion = 1;
        if (!MULTI_RECORD_DOC_TYPES.has(docType as HrDocumentType)) {
            const { data: prevDocs } = await supabaseAdmin
                .from('hr_documents')
                .select('id, version')
                .eq('collaborator_id', collaboratorId)
                .eq('doc_type', docType)
                .eq('is_current', true);

            if (prevDocs && prevDocs.length > 0) {
                nextVersion = Math.max(...prevDocs.map((d: any) => Number(d.version) || 1)) + 1;
                await supabaseAdmin
                    .from('hr_documents')
                    .update({ is_current: false })
                    .eq('collaborator_id', collaboratorId)
                    .eq('doc_type', docType)
                    .eq('is_current', true);
            }
        }

        const { data: docRow, error: insErr } = await supabaseAdmin
            .from('hr_documents')
            .insert({
                collaborator_id: collaboratorId,
                doc_type: docType,
                subtype_label: subtypeLabel,
                file_path: storagePath,
                mime_type: file.type,
                file_size_bytes: file.size,
                issued_at: issuedAt && /^\d{4}-\d{2}-\d{2}$/.test(issuedAt) ? issuedAt : null,
                expires_at: expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt) ? expiresAt : null,
                version: nextVersion,
                is_current: true,
                uploaded_by: auth.userId,
            })
            .select()
            .single();

        if (insErr) {
            await supabaseAdmin.storage.from('hr-documents').remove([storagePath]);
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_DOCUMENT_UPLOADED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                document_id: docRow.id,
                target_collaborator_id: collaboratorId,
                doc_type: docType,
                version: nextVersion,
            },
        });

        return NextResponse.json({ success: true, document: docRow }, { status: 201 });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/documents', { module: 'hr/documents' });
    }
}

export async function DELETE(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const id = String(searchParams.get('id') || '').trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            return NextResponse.json({ success: false, error: 'id inválido' }, { status: 400 });
        }

        const { data: doc, error: fErr } = await supabaseAdmin
            .from('hr_documents')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (fErr || !doc) {
            return NextResponse.json({ success: false, error: 'Documento no encontrado' }, { status: 404 });
        }

        const { error: updErr } = await supabaseAdmin
            .from('hr_documents')
            .update({ is_current: false })
            .eq('id', id);

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }

        if (doc.file_path) {
            await supabaseAdmin.storage.from('hr-documents').remove([doc.file_path]);
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_DOCUMENT_DELETED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                document_id: id,
                target_collaborator_id: doc.collaborator_id,
                doc_type: doc.doc_type,
            },
        });

        return NextResponse.json({ success: true });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/documents', { module: 'hr/documents' });
    }
}
