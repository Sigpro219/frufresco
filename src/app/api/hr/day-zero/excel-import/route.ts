import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { parseExcelDateToBogotaIso, resolveBankAchCode } from '@/lib/hr/hrCatalogs';
import { getBogotaDateString } from '@/lib/dateUtils';
import { normalizeColombianPhone } from '@/lib/hr/hrUiLabels';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const MAX_EXCEL_BYTES = 5 * 1024 * 1024;
const MAX_EXCEL_ROWS = 500;

const READ_ONLY_COLUMNS = [
    'estado_acceso_sistema',
    'email_login_actual',
    'rol_sistema_actual',
    'acceso_activo',
] as const;

const EDITABLE_COLUMNS = [
    'first_names',
    'last_names',
    'vacation_opening_balance_days',
    'document_type',
    'document_id',
    'hire_date',
    'contract_type',
    'apprenticeship_stage',
    'apprenticeship_end_date',
    'base_salary',
    'salary_modality',
    'mobility_allowance_monthly',
    'has_transport_allowance',
    'cost_center',
    'site',
    'phone',
    'personal_email',
    'birth_date',
    'gender',
    'marital_status',
    'blood_type',
    'address',
    'neighborhood',
    'city',
    'emergency_contact_name',
    'emergency_contact_relation',
    'emergency_contact_phone',
    'bank_name',
    'bank_account_type',
    'bank_account',
    'eps_name',
    'afp_name',
    'arl_name',
    'arl_risk_class',
    'ccf_name',
    'cesantias_fund',
] as const;

const DATE_FIELDS = new Set(['hire_date', 'apprenticeship_end_date', 'birth_date']);
const NUM_FIELDS = new Set(['vacation_opening_balance_days', 'base_salary', 'mobility_allowance_monthly', 'arl_risk_class']);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const [{ data: collabs }, { data: profiles }] = await Promise.all([
            supabaseAdmin.from('collaborators').select('*').order('contact_name', { ascending: true }),
            supabaseAdmin.from('profiles').select('id, collaborator_id, email, role, is_active'),
        ]);

        const profileByCollab = new Map<string, any>();
        const profileByEmail = new Map<string, any>();
        for (const p of (profiles || []) as any[]) {
            if (p.collaborator_id) profileByCollab.set(p.collaborator_id, p);
            if (p.email) profileByEmail.set(String(p.email).trim().toLowerCase(), p);
        }

        const rows = (collabs || []).map((c: any) => {
            const linked = profileByCollab.get(c.id);
            const emailMatch = !linked && c.email ? profileByEmail.get(String(c.email).trim().toLowerCase()) : null;
            const refProf = linked || emailMatch;
            const accessStatus = linked
                ? 'CON_ACCESO_VINCULADO'
                : emailMatch
                    ? 'PERFIL_POR_EMAIL_SIN_VINCULAR'
                    : 'SIN_ACCESO';

            const rowObj: Record<string, unknown> = {
                collaborator_id: c.id,
                contact_name: c.contact_name || '',
                '[SOLO LECTURA — NO EDITAR] estado_acceso_sistema': accessStatus,
                '[SOLO LECTURA — NO EDITAR] email_login_actual': refProf?.email || '',
                '[SOLO LECTURA — NO EDITAR] rol_sistema_actual': refProf?.role || '',
                '[SOLO LECTURA — NO EDITAR] acceso_activo': refProf ? (refProf.is_active !== false ? 'SI' : 'NO') : '',
            };
            for (const col of EDITABLE_COLUMNS) {
                rowObj[col] = c[col] ?? '';
            }
            return rowObj;
        });

        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Colaboradores_HR');
        const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

        return new NextResponse(buffer, {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': 'attachment; filename="frufresco_dia_cero_colaboradores.xlsx"',
            },
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/excel-import', { module: 'hr/day-zero/excel-import' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const formData = await req.formData();
        const file = formData.get('file') as File | null;
        const mode = String(formData.get('mode') || 'dry_run') === 'commit' ? 'commit' : 'dry_run';

        if (!file) {
            return NextResponse.json({ success: false, error: 'Archivo .xlsx requerido' }, { status: 400 });
        }
        if (file.size <= 0 || file.size > MAX_EXCEL_BYTES) {
            return NextResponse.json({ success: false, error: 'El archivo Excel no debe superar 5 MB.' }, { status: 400 });
        }

        const buf = Buffer.from(await file.arrayBuffer());
        const wb = XLSX.read(buf, { type: 'buffer' });
        const sheetName = wb.SheetNames.includes('Colaboradores_HR') ? 'Colaboradores_HR' : wb.SheetNames[0];
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '' });

        if (rawRows.length === 0) {
            return NextResponse.json({ success: false, error: 'La hoja no contiene filas.' }, { status: 400 });
        }
        if (rawRows.length > MAX_EXCEL_ROWS) {
            return NextResponse.json({ success: false, error: `Máximo ${MAX_EXCEL_ROWS} filas permitidas.` }, { status: 400 });
        }

        const [{ data: existingCollabs }, { data: ssEntities }, { data: hrSites, error: hrSitesErr }] = await Promise.all([
            supabaseAdmin.from('collaborators').select('id, document_id, base_salary, contract_type'),
            supabaseAdmin.from('hr_social_security_entities').select('entity_type, name').eq('is_active', true),
            supabaseAdmin.from('warehouses').select('id, name, code').eq('is_active', true).eq('is_hr_enabled', true),
        ]);
        if (hrSitesErr) {
            return NextResponse.json({ success: false, error: hrSitesErr.message }, { status: 500 });
        }

        const docOwnerMap = new Map<string, string>();
        const prevCollabMap = new Map<string, { base_salary: number; contract_type: string | null }>();
        for (const ec of (existingCollabs || []) as any[]) {
            if (ec.document_id) docOwnerMap.set(String(ec.document_id).trim(), ec.id);
            prevCollabMap.set(ec.id, {
                base_salary: Number(ec.base_salary) || 0,
                contract_type: ec.contract_type || null,
            });
        }

        const ssByType = new Map<string, Set<string>>();
        for (const ent of (ssEntities || []) as any[]) {
            const set = ssByType.get(ent.entity_type) || new Set<string>();
            set.add(String(ent.name).trim().toLowerCase());
            ssByType.set(ent.entity_type, set);
        }

        const siteLookup = new Map<string, { id: string; name: string }>();
        for (const s of (hrSites || []) as Array<{ id: string; name: string; code: string | null }>) {
            siteLookup.set(s.name.trim().toUpperCase(), { id: s.id, name: s.name });
            if (s.code && s.code.trim()) {
                siteLookup.set(s.code.trim().toUpperCase(), { id: s.id, name: s.name });
            }
        }

        const errors: Array<{ row: number; field: string; message: string }> = [];
        const prepared: Array<{ collaboratorId: string | null; payload: Record<string, unknown> }> = [];
        let toUpdate = 0;
        let toCreate = 0;

        rawRows.forEach((row, idx) => {
            const rowNum = idx + 2;
            const collabIdRaw = String(row.collaborator_id || '').trim();
            const collaboratorId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(collabIdRaw)
                ? collabIdRaw
                : null;
            const contactName = String(row.contact_name || '').trim();

            const payload: Record<string, unknown> = {};
            if (contactName) payload.contact_name = contactName;

            for (const col of EDITABLE_COLUMNS) {
                const rawVal = row[col];
                if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') continue;

                if (DATE_FIELDS.has(col)) {
                    const iso = parseExcelDateToBogotaIso(rawVal);
                    if (!iso) {
                        errors.push({ row: rowNum, field: col, message: `Fecha inválida '${String(rawVal)}'` });
                    } else {
                        payload[col] = iso;
                    }
                    continue;
                }

                if (NUM_FIELDS.has(col)) {
                    const num = Number(String(rawVal).replace(/[^\d.,-]/g, '').replace(',', '.'));
                    if (!Number.isFinite(num) || num < 0) {
                        errors.push({ row: rowNum, field: col, message: `Número inválido '${String(rawVal)}'` });
                    } else {
                        payload[col] = col === 'arl_risk_class' ? Math.trunc(num) : num;
                    }
                    continue;
                }

                if (col === 'has_transport_allowance') {
                    const v = String(rawVal).trim().toLowerCase();
                    payload[col] = ['true', 'si', 'sí', '1', 'yes'].includes(v);
                    continue;
                }

                const cleanStr = String(rawVal).trim();
                if (col === 'phone' || col === 'emergency_contact_phone') {
                    const pn = normalizeColombianPhone(cleanStr);
                    if (!pn.ok) {
                        errors.push({ row: rowNum, field: col, message: 'error' in pn ? pn.error : `Teléfono inválido: '${cleanStr}'` });
                    } else {
                        payload[col] = pn.value;
                    }
                    continue;
                }
                if (col === 'bank_name') {
                    const resolved = resolveBankAchCode(cleanStr);
                    if (!resolved) {
                        errors.push({ row: rowNum, field: 'bank_name', message: `Banco no encontrado en catálogo ACH: '${cleanStr}'` });
                    } else {
                        payload[col] = resolved.name;
                    }
                    continue;
                }

                const ssTypeMap: Record<string, string> = {
                    eps_name: 'eps',
                    afp_name: 'afp',
                    arl_name: 'arl',
                    ccf_name: 'ccf',
                    cesantias_fund: 'cesantias',
                };
                if (ssTypeMap[col]) {
                    const validSet = ssByType.get(ssTypeMap[col]);
                    if (validSet && validSet.size > 0 && !validSet.has(cleanStr.toLowerCase())) {
                        errors.push({ row: rowNum, field: col, message: `Entidad SS no catalogada: '${cleanStr}'` });
                    } else {
                        payload[col] = cleanStr;
                    }
                    continue;
                }

                if (col === 'site') {
                    const matchedSite = siteLookup.get(cleanStr.toUpperCase());
                    if (!matchedSite) {
                        errors.push({
                            row: rowNum,
                            field: 'site',
                            message: `Sede no catalogada o inactiva para Talento Humano: '${cleanStr}'`,
                        });
                    } else {
                        payload.site_id = matchedSite.id;
                        payload.site = matchedSite.name;
                    }
                    continue;
                }

                payload[col] = cleanStr;
            }

            if (payload.document_id) {
                const owner = docOwnerMap.get(String(payload.document_id));
                if (owner && owner !== collaboratorId) {
                    errors.push({ row: rowNum, field: 'document_id', message: `Documento duplicado: '${String(payload.document_id)}'` });
                }
            }

            if (!collaboratorId && !payload.contact_name) {
                errors.push({ row: rowNum, field: 'contact_name', message: 'Nombre requerido para crear colaborador nuevo.' });
            }

            if (Object.keys(payload).length > 0) {
                if (collaboratorId) toUpdate++;
                else toCreate++;
                prepared.push({ collaboratorId, payload });
            }
        });

        if (mode === 'dry_run' || errors.length > 0) {
            return NextResponse.json({
                success: errors.length === 0,
                mode: 'dry_run',
                validRows: prepared.length,
                toUpdate,
                toCreate,
                ignoredReadOnlyCols: READ_ONLY_COLUMNS,
                errors,
            }, { status: errors.length > 0 && mode === 'commit' ? 422 : 200 });
        }

        const todayBogota = getBogotaDateString();
        for (const item of prepared) {
            if (item.collaboratorId) {
                const { error: uErr } = await supabaseAdmin
                    .from('collaborators')
                    .update(item.payload)
                    .eq('id', item.collaboratorId);
                if (uErr) return NextResponse.json({ success: false, error: uErr.message }, { status: 500 });

                const prev = prevCollabMap.get(item.collaboratorId);
                if (
                    prev &&
                    typeof item.payload.base_salary === 'number' &&
                    item.payload.base_salary !== prev.base_salary
                ) {
                    await supabaseAdmin.from('hr_employment_history').insert({
                        collaborator_id: item.collaboratorId,
                        event_type: 'salary_change',
                        event_date: todayBogota,
                        contract_type: (item.payload.contract_type as string) || prev.contract_type,
                        base_salary_snapshot: item.payload.base_salary,
                        reason: `Actualización masiva Día Cero ($${prev.base_salary.toLocaleString('es-CO')} -> $${item.payload.base_salary.toLocaleString('es-CO')})`,
                        actor_id: auth.userId,
                    });
                }
            } else {
                const { error: iErr } = await supabaseAdmin
                    .from('collaborators')
                    .insert({ ...item.payload, role: 'OPERARIO', is_active: true });
                if (iErr) return NextResponse.json({ success: false, error: iErr.message }, { status: 500 });
            }
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_DAY_ZERO_EXCEL_IMPORT',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: { to_update: toUpdate, to_create: toCreate },
        });

        return NextResponse.json({
            success: true,
            mode: 'commit',
            updated: toUpdate,
            created: toCreate,
            ignoredReadOnlyCols: READ_ONLY_COLUMNS,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/day-zero/excel-import', { module: 'hr/day-zero/excel-import' });
    }
}
