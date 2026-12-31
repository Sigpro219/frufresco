import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { isCollaboratorPayrollReady } from '@/lib/hr/hrCatalogs';
import { normalizeColombianPhone } from '@/lib/hr/hrUiLabels';
import { parseSystemRolesSetting } from '@/lib/audit/governancePolicy';
import { buildAssignableRolesCatalog } from '@/lib/hr/hrAccessPolicy';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const UpdateCollaboratorSchema = z
    .object({
        contact_name: z.string().trim().min(2).max(150).optional(),
        first_names: z.string().trim().max(100).nullable().optional(),
        last_names: z.string().trim().max(100).nullable().optional(),
        dane_dept_code: z.string().trim().max(5).optional(),
        dane_city_code: z.string().trim().max(5).optional(),
        vacation_opening_balance_days: z.number().nonnegative().optional(),
        document_type: z.enum(['CC', 'CE', 'PPT']).optional(),
        document_id: z.string().trim().min(4).max(30).optional(),
        document_issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        document_issue_place: z.string().trim().max(100).nullable().optional(),
        birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        gender: z.string().trim().max(30).nullable().optional(),
        marital_status: z.string().trim().max(40).nullable().optional(),
        blood_type: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable().optional(),
        role: z.string().trim().min(2).max(80).optional(),
        specialty: z.string().trim().max(80).nullable().optional(),
        phone: z.string().trim().max(40).nullable().optional(),
        email: z.string().trim().email().nullable().optional().or(z.literal('')),
        personal_email: z.string().trim().email().nullable().optional().or(z.literal('')),
        address: z.string().trim().max(200).nullable().optional(),
        neighborhood: z.string().trim().max(100).nullable().optional(),
        city: z.string().trim().max(80).nullable().optional(),
        emergency_contact_name: z.string().trim().max(120).nullable().optional(),
        emergency_contact_relation: z.string().trim().max(60).nullable().optional(),
        emergency_contact_phone: z.string().trim().max(40).nullable().optional(),
        has_children: z.boolean().optional(),
        children_count: z.number().int().min(0).max(20).optional(),
        contract_type: z.enum(['termino_indefinido', 'aprendizaje']).optional(),
        apprenticeship_stage: z.enum(['lectiva', 'practica']).nullable().optional(),
        apprenticeship_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        hire_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        cost_center: z.string().trim().max(60).nullable().optional(),
        site: z.string().trim().max(80).nullable().optional(),
        site_id: z.string().uuid().nullable().optional(),
        manager_id: z.string().uuid().nullable().optional(),
        uniform_shirt_size: z.string().trim().max(20).nullable().optional(),
        uniform_pants_size: z.string().trim().max(20).nullable().optional(),
        uniform_shoe_size: z.string().trim().max(20).nullable().optional(),
        last_uniform_delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        next_uniform_delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        base_salary: z.number().nonnegative().optional(),
        salary_modality: z.enum(['ordinario', 'integral']).optional(),
        mobility_allowance_monthly: z.number().nonnegative().optional(),
        has_transport_allowance: z.boolean().optional(),
        bank_name: z.string().trim().max(80).nullable().optional(),
        bank_account_type: z.enum(['ahorros', 'corriente', 'billetera']).nullable().optional(),
        bank_account: z.string().trim().max(30).nullable().optional(),
        custom_store_cap_pct: z.number().min(0).max(100).nullable().optional(),
        store_payroll_enabled: z.boolean().optional(),
        biometric_enabled: z.boolean().optional(),
        photo_display_consent: z.boolean().optional(),
        avatar_preset: z.enum(['m_01', 'm_02', 'm_03', 'm_04', 'f_01', 'f_02', 'f_03', 'f_04', 'neutral_01']).optional(),
        eps_name: z.string().trim().max(80).nullable().optional(),
        afp_name: z.string().trim().max(80).nullable().optional(),
        arl_name: z.string().trim().max(80).nullable().optional(),
        arl_risk_class: z.number().int().min(1).max(5).nullable().optional(),
        ccf_name: z.string().trim().max(80).nullable().optional(),
        cesantias_fund: z.string().trim().max(80).nullable().optional(),
    })
    .strict();

export async function GET(
    req: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { id } = await context.params;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            return NextResponse.json({ success: false, error: 'ID inválido' }, { status: 400 });
        }

        const [collabRes, historyRes, opRolesRes, profileRes, loansRes, segundasRes, rncRes, settingsRes, activeRolesRes, sitesRes] = await Promise.all([
            supabaseAdmin.from('collaborators').select('*').eq('id', id).maybeSingle(),
            supabaseAdmin
                .from('hr_employment_history')
                .select('*')
                .eq('collaborator_id', id)
                .order('event_date', { ascending: false })
                .order('created_at', { ascending: false }),
            supabaseAdmin
                .from('collaborator_operational_roles')
                .select('*')
                .eq('collaborator_id', id)
                .order('granted_at', { ascending: false }),
            supabaseAdmin
                .from('profiles')
                .select('id, email, role, is_active, custom_permissions')
                .eq('collaborator_id', id)
                .maybeSingle(),
            supabaseAdmin
                .from('hr_loans')
                .select('id, remaining_balance_cop, status, hr_loan_installments(total_installment_cop, status)')
                .eq('collaborator_id', id)
                .eq('status', 'active'),
            supabaseAdmin
                .from('hr_segundas_sales')
                .select('id, total_cop')
                .eq('collaborator_id', id)
                .is('voided_at', null)
                .is('applied_period_id', null)
                .is('applied_settlement_id', null),
            supabaseAdmin
                .from('hr_rnc_deductions')
                .select('id, approved_amount_cop, original_amount_cop, status')
                .eq('collaborator_id', id)
                .in('status', ['pending_collaborator_map', 'pending_hr_review', 'approved_for_payroll', 'postponed']),
            supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle(),
            supabaseAdmin
                .from('profiles')
                .select('role')
                .eq('is_active', true),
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
        if (!collabRes.data) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }
        if (loansRes.error || segundasRes.error || rncRes.error || sitesRes.error) {
            const msg = loansRes.error?.message || segundasRes.error?.message || rncRes.error?.message || sitesRes.error?.message || 'Error consultando saldos de retiro';
            return NextResponse.json({ success: false, error: msg }, { status: 500 });
        }

        const loansBalance = (loansRes.data || []).reduce((acc: number, loan: any) => {
            const insts = Array.isArray(loan.hr_loan_installments) ? loan.hr_loan_installments : [];
            const pendingSum = insts.length > 0
                ? insts
                      .filter((i: any) => i.status === 'pending' || i.status === 'deferred')
                      .reduce((s: number, i: any) => s + (Number(i.total_installment_cop) || 0), 0)
                : Number(loan.remaining_balance_cop) || 0;
            return acc + pendingSum;
        }, 0);
        const storeBalance = (segundasRes.data || []).reduce((acc: number, s: any) => acc + (Number(s.total_cop) || 0), 0);
        const rncBalance = (rncRes.data || []).reduce(
            (acc: number, r: any) => acc + (Number(r.approved_amount_cop ?? r.original_amount_cop) || 0),
            0
        );

        let portraitSignedUrl: string | null = null;
        if (collabRes.data.photo_path) {
            try {
                const signed = await supabaseAdmin.storage
                    .from('hr-biometrics-evidence')
                    .createSignedUrl(String(collabRes.data.photo_path), 300);
                portraitSignedUrl = signed.data?.signedUrl || null;
            } catch {
                portraitSignedUrl = null;
            }
        }

        const readyCheck = isCollaboratorPayrollReady(collabRes.data);
        const collaboratorPayload =
            auth.hrRole === 'assistant'
                ? {
                      ...collabRes.data,
                      base_salary: null,
                      mobility_allowance_monthly: null,
                      bank_name: null,
                      bank_account_type: null,
                      bank_account: null,
                  }
                : collabRes.data;

        const systemRoles = parseSystemRolesSetting(settingsRes.data?.value);
        const assignableRoles = buildAssignableRolesCatalog(
            auth.hrRole,
            systemRoles,
            (activeRolesRes.data || []).map((r: any) => r.role),
            collabRes.data.role
        );

        return NextResponse.json({
            success: true,
            collaborator: collaboratorPayload,
            portrait_signed_url: portraitSignedUrl,
            documents: [],
            history: historyRes.data || [],
            operationalRoles: opRolesRes.data || [],
            linkedProfile: profileRes.data || null,
            assignableRoles,
            sites: sitesRes.data || [],
            payrollReady: readyCheck.ready,
            is_payroll_ready: readyCheck.ready,
            payrollMissingFields: readyCheck.missingFields,
            termination_balances: {
                loans: Math.round(loansBalance),
                store: Math.round(storeBalance),
                rnc: Math.round(rncBalance),
            },
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators/[id]', { module: 'hr/collaborators/[id]' });
    }
}

export async function PATCH(
    req: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { id } = await context.params;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
            return NextResponse.json({ success: false, error: 'ID inválido' }, { status: 400 });
        }

        const rawBody = await req.json();
        if (rawBody && ('employment_status' in rawBody || 'is_active' in rawBody)) {
            return NextResponse.json(
                { success: false, error: 'Use /api/hr/collaborators/[id]/lifecycle para cambios de estado o retiro.' },
                { status: 400 }
            );
        }

        const parsed = UpdateCollaboratorSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Campos inválidos' },
                { status: 400 }
            );
        }

        const { data: current, error: curErr } = await supabaseAdmin
            .from('collaborators')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (curErr || !current) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado' }, { status: 404 });
        }

        const updates: Record<string, unknown> = { ...parsed.data };
        if (auth.hrRole === 'assistant') {
            const sensitiveKeys = [
                'base_salary',
                'salary_modality',
                'mobility_allowance_monthly',
                'bank_name',
                'bank_account_type',
                'bank_account',
                'custom_store_cap_pct',
            ];
            if (sensitiveKeys.some((k) => k in updates)) {
                return NextResponse.json(
                    { success: false, error: 'El rol Auxiliar de TH no está autorizado para modificar salario, banco o cupo.' },
                    { status: 403 }
                );
            }
        }
        if ('phone' in updates) {
            const pn = normalizeColombianPhone(updates.phone as string | null | undefined);
            if (!pn.ok) {
                return NextResponse.json(
                    { success: false, error: 'error' in pn ? pn.error : 'Teléfono inválido.' },
                    { status: 400 }
                );
            }
            updates.phone = pn.value;
        }
        if ('emergency_contact_phone' in updates) {
            const epn = normalizeColombianPhone(updates.emergency_contact_phone as string | null | undefined);
            if (!epn.ok) {
                return NextResponse.json(
                    { success: false, error: 'error' in epn ? epn.error : 'Teléfono de emergencia inválido.' },
                    { status: 400 }
                );
            }
            updates.emergency_contact_phone = epn.value;
        }
        if (updates.email === '') updates.email = null;
        if (updates.personal_email === '') updates.personal_email = null;

        if ('site_id' in updates) {
            if (updates.site_id === null) {
                updates.site_id = null;
                updates.site = null;
            } else if (typeof updates.site_id === 'string') {
                const { data: wh, error: whErr } = await supabaseAdmin
                    .from('warehouses')
                    .select('id, name, is_active, is_hr_enabled')
                    .eq('id', updates.site_id)
                    .maybeSingle();
                if (whErr) {
                    return NextResponse.json({ success: false, error: whErr.message }, { status: 500 });
                }
                const keepingExisting = current.site_id === updates.site_id;
                if (!wh || (!keepingExisting && (!wh.is_active || !wh.is_hr_enabled))) {
                    return NextResponse.json(
                        { success: false, error: 'La sede seleccionada no existe, está inactiva o no está habilitada para Talento Humano.' },
                        { status: 400 }
                    );
                }
                updates.site_id = wh.id;
                updates.site = wh.name;
            }
        } else if ('site' in updates) {
            if (updates.site === null || String(updates.site).trim() === '') {
                updates.site_id = null;
                updates.site = null;
            } else {
                const cleanSite = String(updates.site).trim().toUpperCase();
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
                        { success: false, error: `La sede "${updates.site}" no existe en el catálogo maestro de Gobernanza.` },
                        { status: 400 }
                    );
                }
                updates.site_id = matched.id;
                updates.site = matched.name;
            }
        }

        if (updates.photo_display_consent === true) {
            const { data: consentDoc } = await supabaseAdmin
                .from('hr_documents')
                .select('id')
                .eq('collaborator_id', id)
                .eq('doc_type', 'biometric_consent_1581')
                .eq('is_current', true)
                .maybeSingle();
            if (!consentDoc) {
                return NextResponse.json(
                    {
                        success: false,
                        error: 'Ley 1581/2012: debes archivar el Consentimiento Biométrico firmado antes de autorizar exhibición en pantallas.',
                    },
                    { status: 422 }
                );
            }
        }

        if (updates.document_id && updates.document_id !== current.document_id) {
            const { data: dupDoc } = await supabaseAdmin
                .from('collaborators')
                .select('id')
                .eq('document_id', String(updates.document_id))
                .neq('id', id)
                .maybeSingle();
            if (dupDoc) {
                return NextResponse.json({ success: false, error: 'Documento ya asignado a otro colaborador.' }, { status: 409 });
            }
        }

        const { data: updated, error: updErr } = await supabaseAdmin
            .from('collaborators')
            .update(updates)
            .eq('id', id)
            .select()
            .single();

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }

        // Registrar cambio salarial para novedad PILA VSP
        if (
            typeof parsed.data.base_salary === 'number' &&
            parsed.data.base_salary !== Number(current.base_salary)
        ) {
            await supabaseAdmin.from('hr_employment_history').insert({
                collaborator_id: id,
                event_type: 'salary_change',
                event_date: getBogotaDateString(),
                contract_type: updated.contract_type || null,
                base_salary_snapshot: parsed.data.base_salary,
                reason: `Cambio salarial de $${Number(current.base_salary || 0).toLocaleString('es-CO')} a $${parsed.data.base_salary.toLocaleString('es-CO')}`,
                actor_id: auth.userId,
            });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_COLLABORATOR_UPDATED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: id,
                fields: Object.keys(updates),
            },
        });

        const safeUpdated =
            auth.hrRole === 'assistant'
                ? {
                      ...updated,
                      base_salary: null,
                      mobility_allowance_monthly: null,
                      bank_name: null,
                      bank_account_type: null,
                      bank_account: null,
                  }
                : updated;

        return NextResponse.json({ success: true, collaborator: safeUpdated });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/collaborators/[id]', { module: 'hr/collaborators/[id]' });
    }
}
