import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const NON_STAFF_ROLES = new Set(['b2b_client', 'b2c_client', 'client', '']);

const LinkProfilesSchema = z.object({
    links: z
        .array(
            z.object({
                profileId: z.string().uuid(),
                collaboratorId: z.string().uuid(),
            })
        )
        .min(1),
});

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const [{ data: profiles }, { data: collabs }] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('id, email, contact_name, role, is_active, collaborator_id')
                .is('collaborator_id', null),
            supabaseAdmin
                .from('collaborators')
                .select('id, contact_name, email, role, document_id, employment_status, is_active'),
        ]);

        const collabByEmail = new Map<string, any>();
        for (const c of (collabs || []) as any[]) {
            if (c.employment_status === 'retirado') continue;
            const em = String(c.email || '').trim().toLowerCase();
            if (em) collabByEmail.set(em, c);
        }

        const candidates: any[] = [];
        for (const p of (profiles || []) as any[]) {
            const normRole = String(p.role || '').trim().toLowerCase();
            if (NON_STAFF_ROLES.has(normRole)) continue;
            const em = String(p.email || '').trim().toLowerCase();
            const matched = em ? collabByEmail.get(em) : null;
            if (matched) {
                candidates.push({
                    profileId: p.id,
                    profileEmail: p.email,
                    profileRole: p.role,
                    profileActive: p.is_active !== false,
                    collaboratorId: matched.id,
                    collaboratorName: matched.contact_name,
                    collaboratorDoc: matched.document_id || null,
                });
            }
        }

        return NextResponse.json({ success: true, candidates });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/link-profiles', { module: 'hr/day-zero/link-profiles' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const body = await req.json();
        const parsed = LinkProfilesSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' }, { status: 400 });
        }

        const linked: Array<{ profileId: string; collaboratorId: string }> = [];

        for (const item of parsed.data.links) {
            const [{ data: prof }, { data: collab }, { data: existingOwner }] = await Promise.all([
                supabaseAdmin.from('profiles').select('id, role, collaborator_id').eq('id', item.profileId).maybeSingle(),
                supabaseAdmin.from('collaborators').select('id, employment_status').eq('id', item.collaboratorId).maybeSingle(),
                supabaseAdmin.from('profiles').select('id').eq('collaborator_id', item.collaboratorId).maybeSingle(),
            ]);

            if (!prof || !collab) {
                return NextResponse.json({ success: false, error: 'Perfil o colaborador no encontrado.' }, { status: 404 });
            }
            const normRole = String(prof.role || '').trim().toLowerCase();
            if (NON_STAFF_ROLES.has(normRole) || collab.employment_status === 'retirado') {
                return NextResponse.json(
                    { success: false, error: 'No se permite enlazar perfiles cliente o colaboradores retirados.' },
                    { status: 422 }
                );
            }
            if (existingOwner && existingOwner.id !== item.profileId) {
                return NextResponse.json(
                    { success: false, error: `Colisión 2:1: el colaborador ${item.collaboratorId} ya está enlazado a otro perfil.` },
                    { status: 409 }
                );
            }

            // Escribe ÚNICAMENTE profiles.collaborator_id preservando role, custom_permissions e is_active
            const { error: updErr } = await supabaseAdmin
                .from('profiles')
                .update({ collaborator_id: item.collaboratorId })
                .eq('id', item.profileId);

            if (updErr) {
                return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
            }
            linked.push(item);
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_DAY_ZERO_LINK_PROFILES',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: { linked_count: linked.length, links: linked },
        });

        return NextResponse.json({ success: true, linkedCount: linked.length });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/link-profiles', { module: 'hr/day-zero/link-profiles' });
    }
}
