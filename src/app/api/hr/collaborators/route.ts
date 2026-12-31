import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    getDocumentExpiryStatus,
    isBirthdayWithinDays,
    isCollaboratorPayrollReady,
} from '@/lib/hr/hrCatalogs';
import { normalizeColombianPhone } from '@/lib/hr/hrUiLabels';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const CreateCollaboratorSchema = z.object({
    contact_name: z.string().trim().min(2).max(150),
    first_names: z.string().trim().max(100).optional().nullable(),
    last_names: z.string().trim().max(100).optional().nullable(),
    document_type: z.enum(['CC', 'CE', 'PPT']).optional().default('CC'),
    document_id: z.string().trim().min(4).max(30),
    role: z.string().trim().min(2).max(80),
    specialty: z.string().trim().max(80).optional().nullable(),
    hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    contract_type: z.enum(['termino_indefinido', 'aprendizaje']).optional().default('termino_indefinido'),
    apprenticeship_stage: z.enum(['lectiva', 'practica']).optional().nullable(),
    apprenticeship_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    base_salary: z.number().nonnegative().optional().default(0),
    salary_modality: z.enum(['ordinario', 'integral']).optional().default('ordinario'),
    mobility_allowance_monthly: z.number().nonnegative().optional().default(0),
    has_transport_allowance: z.boolean().optional().default(true),
    phone: z.string().trim().max(40).optional().nullable(),
    email: z.string().trim().email().optional().nullable().or(z.literal('')),
    cost_center: z.string().trim().max(60).optional().nullable(),
    site: z.string().trim().max(80).optional().nullable(),
    site_id: z.string().uuid().optional().nullable(),
});

const BulkAssignSiteSchema = z
    .object({
        action: z.literal('bulk_assign_site'),
        collaborator_ids: z.array(z.string().uuid()).min(1).max(200),
        site_id: z.string().uuid().nullable(),
    })
    .strict();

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
        const includeRetired = searchParams.get('includeRetired') === 'true';
        const includePortraits = searchParams.get('includePortraits') === '1';
        const todayBogota = getBogotaDateString();

        let collabQuery = supabaseAdmin
            .from('collaborators')
            .select('*')
            .order('contact_name', { ascending: true });

        if (!includeRetired) {
            collabQuery = collabQuery.neq('employment_status', 'retirado');
        }

        const [collabRes, profilesRes, docsRes, rolesRes, ssRes, sitesRes] = await Promise.all([
            collabQuery,
            supabaseAdmin
                .from('profiles')
                .select('id, collaborator_id, email, role, is_active, custom_permissions')
                .not('collaborator_id', 'is', null),
            supabaseAdmin
                .from('hr_documents')
                .select('id, collaborator_id, doc_type, expires_at, is_current')
                .eq('is_current', true),
            supabaseAdmin
                .from('collaborator_operational_roles')
                .select('id, collaborator_id, role_key, source, expires_at, revoked_at')
                .is('revoked_at', null),
            supabaseAdmin
                .from('hr_social_security_entities')
                .select('*')
                .eq('is_active', true)
                .order('name', { ascending: true }),
            supabaseAdmin
                .from('warehouses')
                .select('id, name, code, location, site_type, address, city, is_active, is_hr_enabled, is_inventory_enabled')
                .eq('is_active', true)
                .eq('is_hr_enabled', true)
                .order('name', { ascending: true }),
        ]);

        if (collabRes.error) {
            return NextResponse.json({ success: false, error: collabRes.error.message }, { status: 500 });
        }
        if (sitesRes.error) {
            return NextResponse.json({ success: false, error: sitesRes.error.message }, { status: 500 });
        }

        const profileByCollab = new Map<string, any>();
        for (const p of (profilesRes.data || []) as any[]) {
            if (p.collaborator_id) profileByCollab.set(p.collaborator_id, p);
        }

        const docsByCollab = new Map<string, any[]>();
        for (const d of (docsRes.data || []) as any[]) {
            const arr = docsByCollab.get(d.collaborator_id) || [];
            arr.push(d);
            docsByCollab.set(d.collaborator_id, arr);
        }

        const opRolesByCollab = new Map<string, any[]>();
        for (const r of (rolesRes.data || []) as any[]) {
            const arr = opRolesByCollab.get(r.collaborator_id) || [];
            arr.push(r);
            opRolesByCollab.set(r.collaborator_id, arr);
        }

        let portraitMap = new Map<string, string>();
        if (includePortraits) {
            const paths = Array.from(
                new Set(
                    (collabRes.data || [])
                        .map((c: any) => (typeof c.photo_path === 'string' ? c.photo_path.trim() : ''))
                        .filter(Boolean)
                )
            );
            if (paths.length > 0) {
                try {
                    const signedBatch = await supabaseAdmin.storage
                        .from('hr-biometrics-evidence')
                        .createSignedUrls(paths, 300);
                    for (const row of signedBatch.data || []) {
                        if (row?.path && row?.signedUrl) {
                            portraitMap.set(row.path, row.signedUrl);
                        }
                    }
                } catch {
                    portraitMap = new Map();
                }
            }
        }

        const enriched = (collabRes.data || []).map((c: any) => {
            const linkedProfile = profileByCollab.get(c.id) || null;
            const docs = docsByCollab.get(c.id) || [];
            const activeOpRoles = opRolesByCollab.get(c.id) || [];
            const readyCheck = isCollaboratorPayrollReady(c);

            let expiredDocs = 0;
            let expiringSoonDocs = 0;
            for (const doc of docs) {
                const st = getDocumentExpiryStatus(doc.expires_at, todayBogota);
                if (st === 'expired') expiredDocs++;
                else if (st === 'expiring_soon') expiringSoonDocs++;
            }

            const birthdaySoon = isBirthdayWithinDays(c.birth_date, todayBogota, 7);
            const hideSensitive = auth.hrRole === 'assistant';

            return {
                ...c,
                ...(hideSensitive
                    ? {
                          base_salary: null,
                          mobility_allowance_monthly: null,
                          bank_name: null,
                          bank_account_type: null,
                          bank_account: null,
                      }
                    : {}),
                portrait_signed_url: c.photo_path ? (portraitMap.get(c.photo_path) || null) : null,
                linkedProfile: linkedProfile
                    ? {
                          id: linkedProfile.id,
                          email: linkedProfile.email,
                          role: linkedProfile.role,
                          is_active: linkedProfile.is_active,
                      }
                    : null,
                docsSummary: {
                    totalCurrent: docs.length,
                    expiredCount: expiredDocs,
                    expiringSoonCount: expiringSoonDocs,
                },
                activeOperationalRolesCount: activeOpRoles.length,
                payrollReady: readyCheck.ready,
                is_payroll_ready: readyCheck.ready,
                payrollMissingFields: readyCheck.missingFields,
                birthdaySoon,
            };
        });

        return NextResponse.json({
            success: true,
            collaborators: enriched,
            socialSecurityEntities: ssRes.data || [],
            sites: sitesRes.data || [],
            todayBogota,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators', { module: 'hr/collaborators' });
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

        const body = await req.json();
        if (auth.hrRole === 'assistant' && body && typeof body === 'object') {
            const forbiddenRawKeys = ['bank_name', 'bank_account_type', 'bank_account', 'custom_store_cap_pct'];
            const hasForbiddenRaw = forbiddenRawKeys.some((k) => body[k] !== undefined && body[k] !== null && body[k] !== '');
            if (hasForbiddenRaw) {
                return NextResponse.json(
                    { success: false, error: 'El rol Auxiliar de TH no está autorizado para fijar datos bancarios o cupo.' },
                    { status: 403 }
                );
            }
        }
        const parsed = CreateCollaboratorSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' },
                { status: 400 }
            );
        }

        const d = parsed.data;

        if (
            auth.hrRole === 'assistant' &&
            ((d.base_salary ?? 0) > 0 || (d.mobility_allowance_monthly ?? 0) > 0 || d.salary_modality === 'integral')
        ) {
            return NextResponse.json(
                { success: false, error: 'El rol Auxiliar de TH no está autorizado para fijar salarios o auxilios.' },
                { status: 403 }
            );
        }

        const phoneNorm = normalizeColombianPhone(d.phone);
        if (!phoneNorm.ok) {
            return NextResponse.json(
                { success: false, error: 'error' in phoneNorm ? phoneNorm.error : 'Teléfono inválido.' },
                { status: 400 }
            );
        }

        const { data: existingDoc } = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name')
            .eq('document_id', d.document_id)
            .maybeSingle();

        if (existingDoc) {
            return NextResponse.json(
                { success: false, error: `Ya existe un colaborador con documento ${d.document_id} (${existingDoc.contact_name}).` },
                { status: 409 }
            );
        }

        let resolvedSiteId: string | null = null;
        let resolvedSiteName: string | null = null;
        if (d.site_id !== undefined) {
            if (d.site_id === null) {
                resolvedSiteId = null;
                resolvedSiteName = null;
            } else {
                const { data: wh, error: whErr } = await supabaseAdmin
                    .from('warehouses')
                    .select('id, name, is_active, is_hr_enabled')
                    .eq('id', d.site_id)
                    .maybeSingle();
                if (whErr) {
                    return NextResponse.json({ success: false, error: whErr.message }, { status: 500 });
                }
                if (!wh || !wh.is_active || !wh.is_hr_enabled) {
                    return NextResponse.json(
                        { success: false, error: 'La sede seleccionada no existe, está inactiva o no está habilitada para Talento Humano.' },
                        { status: 400 }
                    );
                }
                resolvedSiteId = wh.id;
                resolvedSiteName = wh.name;
            }
        } else if (d.site && d.site.trim().length > 0) {
            const cleanSite = d.site.trim().toUpperCase();
            const { data: hrSites, error: hrSitesErr } = await supabaseAdmin
                .from('warehouses')
                .select('id, name, code')
                .eq('is_active', true)
                .eq('is_hr_enabled', true);
            if (hrSitesErr) {
                return NextResponse.json({ success: false, error: hrSitesErr.message }, { status: 500 });
            }
            const matched = ((hrSites ?? []) as Array<{ id: string; name: string; code: string | null }>).find(
                (s) =>
                    s.name.trim().toUpperCase() === cleanSite ||
                    (s.code && s.code.trim().toUpperCase() === cleanSite)
            );
            if (!matched) {
                return NextResponse.json(
                    { success: false, error: `La sede "${d.site}" no existe en el catálogo maestro de Gobernanza.` },
                    { status: 400 }
                );
            }
            resolvedSiteId = matched.id;
            resolvedSiteName = matched.name;
        }

        const { data: created, error: insErr } = await supabaseAdmin
            .from('collaborators')
            .insert({
                contact_name: d.contact_name,
                first_names: d.first_names || null,
                last_names: d.last_names || null,
                document_type: d.document_type,
                document_id: d.document_id,
                role: d.role,
                specialty: d.specialty || null,
                hire_date: d.hire_date,
                contract_type: d.contract_type,
                apprenticeship_stage: d.contract_type === 'aprendizaje' ? (d.apprenticeship_stage || 'lectiva') : null,
                apprenticeship_end_date: d.contract_type === 'aprendizaje' ? (d.apprenticeship_end_date || null) : null,
                base_salary: d.base_salary,
                salary_modality: d.salary_modality,
                mobility_allowance_monthly: d.mobility_allowance_monthly,
                has_transport_allowance: d.has_transport_allowance,
                phone: phoneNorm.value,
                email: d.email || null,
                cost_center: d.cost_center || null,
                site_id: resolvedSiteId,
                site: resolvedSiteName,
                employment_status: 'active',
                is_active: true,
                store_payroll_enabled: true,
            })
            .select()
            .single();

        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await supabaseAdmin.from('hr_employment_history').insert({
            collaborator_id: created.id,
            event_type: 'hire',
            event_date: d.hire_date,
            contract_type: d.contract_type,
            base_salary_snapshot: d.base_salary,
            reason: 'Alta inicial en módulo Talento Humano',
            actor_id: auth.userId,
        });

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_COLLABORATOR_CREATED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: created.id,
                contact_name: created.contact_name,
                document_id: created.document_id,
                contract_type: created.contract_type,
            },
        });

        return NextResponse.json({ success: true, collaborator: created }, { status: 201 });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators', { module: 'hr/collaborators' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const body: unknown = await req.json();
        const parsed = BulkAssignSiteSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Solicitud inválida' },
                { status: 400 }
            );
        }

        const { collaborator_ids: rawIds, site_id } = parsed.data;
        const uniqueIds = Array.from(new Set(rawIds));

        let siteName: string | null = null;
        if (site_id !== null) {
            const { data: wh, error: whErr } = await supabaseAdmin
                .from('warehouses')
                .select('id, name, is_active, is_hr_enabled')
                .eq('id', site_id)
                .maybeSingle();
            if (whErr) {
                return NextResponse.json({ success: false, error: whErr.message }, { status: 500 });
            }
            if (!wh || !wh.is_active || !wh.is_hr_enabled) {
                return NextResponse.json(
                    { success: false, error: 'La sede seleccionada no existe, está inactiva o no está habilitada para Talento Humano.' },
                    { status: 400 }
                );
            }
            siteName = wh.name;
        }

        const { data: foundRows, error: fetchErr } = await supabaseAdmin
            .from('collaborators')
            .select('id, employment_status')
            .in('id', uniqueIds);
        if (fetchErr) {
            return NextResponse.json({ success: false, error: fetchErr.message }, { status: 500 });
        }

        const rows = (foundRows ?? []) as Array<{ id: string; employment_status: string | null }>;
        const foundIdSet = new Set(rows.map((r) => r.id));
        const skippedMissingCount = uniqueIds.filter((cid) => !foundIdSet.has(cid)).length;
        const activeTargetIds = rows
            .filter((r) => r.employment_status !== 'retirado')
            .map((r) => r.id);
        const skippedRetiredCount = rows.length - activeTargetIds.length;

        if (activeTargetIds.length > 0) {
            const { error: updErr } = await supabaseAdmin
                .from('collaborators')
                .update({
                    site_id,
                    site: siteName,
                })
                .in('id', activeTargetIds);
            if (updErr) {
                return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_BULK_SITE_ASSIGNED',
                module: 'HR',
                collaboratorId: null,
                collaboratorName: auth.actorName || 'Staff FruFresco',
                details: {
                    site_id,
                    site: siteName,
                    updated_count: activeTargetIds.length,
                    collaborator_ids: activeTargetIds,
                },
            });
        }

        return NextResponse.json({
            success: true,
            updated_count: activeTargetIds.length,
            skipped_retired_count: skippedRetiredCount,
            skipped_missing_count: skippedMissingCount,
            site_id,
            site_name: siteName,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators', { module: 'hr/collaborators' });
    }
}
