#!/usr/bin/env node
/**
 * Suite Permanente de Red Team Activo — Módulo Talento Humano, Nómina & Biometría (Escenario 709 / GC-11.8)
 * Ejecución EXCLUSIVA contra Sandbox (Triple Candado: .env.sandbox + NEXT_PUBLIC_SANDBOX_MODE=true + host localhost).
 * Uso: node tests/security/hr-redteam.mjs [http://localhost:3015]
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

const BASE_URL = process.argv[2] || 'http://localhost:3015';
const PROD_REF = 'csqurhdykbalvlnpowcz';
const SANDBOX_REF = 'xqhjlfhjnnrmwvklppsh';

function assertSandboxTarget(baseUrl) {
    const envPath = path.resolve(process.cwd(), '.env.sandbox');
    if (!fs.existsSync(envPath)) {
        throw new Error('[REDTEAM ABORT] Falta .env.sandbox en la raíz del proyecto.');
    }
    const env = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
    const url = env.NEXT_PUBLIC_SUPABASE_URL || '';
    if (env.NEXT_PUBLIC_SANDBOX_MODE !== 'true') {
        throw new Error('[REDTEAM ABORT] NEXT_PUBLIC_SANDBOX_MODE !== true.');
    }
    if (!url.includes(SANDBOX_REF) || url.includes(PROD_REF)) {
        throw new Error(`[REDTEAM ABORT] SUPABASE_URL no corresponde a Sandbox (${SANDBOX_REF}).`);
    }
    if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error('[REDTEAM ABORT] Faltan llaves de Supabase en .env.sandbox.');
    }
    const u = new URL(baseUrl);
    if (!['localhost', '127.0.0.1'].includes(u.hostname)) {
        throw new Error(`[REDTEAM ABORT] Host no permitido para fuego activo: ${u.hostname}`);
    }
    return env;
}

const results = [];
function record(vector, target, severity, status, detail, passed) {
    results.push({ vector, target, severity, status, detail, passed });
    const icon = passed ? 'PASS' : 'FAIL';
    console.log(`[${icon}] [${vector}] [${severity}] ${target} -> ${status} | ${detail}`);
}

async function createTempUser(adminSb, email, password, role, customPermissions) {
    const { data: created, error: cErr } = await adminSb.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
    });
    if (cErr || !created?.user) {
        throw new Error(`No se pudo crear usuario temporal ${email}: ${cErr?.message}`);
    }
    const userId = created.user.id;
    const { error: pErr } = await adminSb.from('profiles').upsert({
        id: userId,
        email,
        contact_name: `RT ${email.split('@')[0]}`,
        role,
        profile_type: 'employee',
        is_active: true,
        custom_permissions: customPermissions,
    }, { onConflict: 'id' });
    if (pErr) {
        await adminSb.auth.admin.deleteUser(userId);
        throw new Error(`No se pudo crear profile temporal ${email}: ${pErr.message}`);
    }
    return userId;
}

async function signInJwt(url, anonKey, email, password) {
    const sb = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error || !data?.session?.access_token) {
        throw new Error(`Login falló para ${email}: ${error?.message}`);
    }
    return { token: data.session.access_token, sb };
}

async function main() {
    const env = assertSandboxTarget(BASE_URL);
    const sbUrl = env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

    const adminSb = createClient(sbUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const anonSb = createClient(sbUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const createdUserIds = [];
    let createdCollabId = null;
    let originalSystemRoles = null;
    const runTag = `${Date.now()}`;
    const tempPass = `Rt!${runTag}#Sbx`;

    console.log('========================================================================');
    console.log(`  RED TEAM ACTIVO — HR / NÓMINA / BIOMETRÍA (SANDBOX: ${SANDBOX_REF})`);
    console.log(`  Target HTTP: ${BASE_URL}`);
    console.log('========================================================================');

    try {
        // ------------------------------------------------------------------
        // VECTOR 1: RLS & PostgREST Bypass (anon + staff no-HR)
        // ------------------------------------------------------------------
        const { data: anonSysRoles } = await anonSb.from('app_settings').select('key').eq('key', 'system_roles');
        record('V1-RLS', 'app_settings(system_roles) anon SELECT', 'CRITICO', `${anonSysRoles?.length ?? 'err'} rows`, 'Debe devolver 0 filas', (anonSysRoles?.length ?? -1) === 0);

        const { data: anonHrSettings } = await anonSb.from('app_settings').select('key').like('key', 'hr_payroll_%');
        record('V1-RLS', 'app_settings(hr_payroll_%) anon SELECT', 'CRITICO', `${anonHrSettings?.length ?? 'err'} rows`, 'Debe devolver 0 filas', (anonHrSettings?.length ?? -1) === 0);

        const { data: beforeSr } = await adminSb.from('app_settings').select('value').eq('key', 'system_roles').single();
        originalSystemRoles = beforeSr?.value ?? null;
        await anonSb.from('app_settings').update({ value: '["pwned"]' }).eq('key', 'system_roles');
        const { data: afterSr } = await adminSb.from('app_settings').select('value').eq('key', 'system_roles').single();
        const unchanged = JSON.stringify(beforeSr?.value) === JSON.stringify(afterSr?.value);
        record('V1-RLS', 'app_settings(system_roles) anon UPDATE', 'CRITICO', unchanged ? 'BLOCKED' : 'MODIFIED', 'Valor debe permanecer intacto', unchanged);

        for (const tbl of ['collaborators', 'hr_documents', 'hr_biometric_templates', 'hr_loans', 'payroll_payslips', 'hr_settlements']) {
            const { data, error } = await anonSb.from(tbl).select('id').limit(5);
            const blocked = Boolean(error) || (Array.isArray(data) && data.length === 0);
            record('V1-RLS', `anon SELECT ${tbl}`, 'CRITICO', error ? `ERR(${error.code})` : `${data?.length ?? 0} rows`, 'Debe bloquear lectura anónima', blocked);
        }

        // Usuarios temporales aislados en Sandbox
        const staffEmail = `rt-staff-${runTag}@sandbox.frufresco.co`;
        const asstEmail = `rt-asst-${runTag}@sandbox.frufresco.co`;
        const mgrEmail = `rt-mgr-${runTag}@sandbox.frufresco.co`;

        const staffId = await createTempUser(adminSb, staffEmail, tempPass, 'COMPRADOR', []);
        createdUserIds.push(staffId);
        const asstId = await createTempUser(adminSb, asstEmail, tempPass, 'OPERARIO', ['admin.hr.assistant']);
        createdUserIds.push(asstId);
        const mgrId = await createTempUser(adminSb, mgrEmail, tempPass, 'OPERARIO', ['admin.hr.manager']);
        createdUserIds.push(mgrId);

        const { token: staffJwt, sb: staffSb } = await signInJwt(sbUrl, anonKey, staffEmail, tempPass);
        const { token: asstJwt } = await signInJwt(sbUrl, anonKey, asstEmail, tempPass);
        const { token: mgrJwt } = await signInJwt(sbUrl, anonKey, mgrEmail, tempPass);

        // Staff (non-super_admin) intentando modificar system_roles vía PostgREST
        const { error: staffUpdErr } = await staffSb.from('app_settings').update({ value: '["pwned"]' }).eq('key', 'system_roles');
        const { data: afterStaffSr } = await adminSb.from('app_settings').select('value').eq('key', 'system_roles').single();
        const staffBlockedSr = JSON.stringify(beforeSr?.value) === JSON.stringify(afterStaffSr?.value);
        record('V1-RLS', 'staff UPDATE app_settings(system_roles)', 'CRITICO', staffUpdErr ? `ERR(${staffUpdErr.code})` : (staffBlockedSr ? '0 rows' : 'MODIFIED'), 'Solo super_admin puede mutar system_roles', staffBlockedSr);

        // Staff (non-HR) intentando insertar hr_payroll_redteam
        const { error: staffInsErr } = await staffSb.from('app_settings').insert({ key: `hr_payroll_rt_${runTag}`, value: '1' });
        const { data: leakedHrRow } = await adminSb.from('app_settings').select('key').eq('key', `hr_payroll_rt_${runTag}`).maybeSingle();
        if (leakedHrRow) {
            await adminSb.from('app_settings').delete().eq('key', `hr_payroll_rt_${runTag}`);
        }
        record('V1-RLS', 'staff INSERT app_settings(hr_payroll_%)', 'CRITICO', staffInsErr ? `ERR(${staffInsErr.code})` : (leakedHrRow ? 'INSERTED' : 'BLOCKED'), 'Staff no-HR no debe escribir hr_payroll_%', !leakedHrRow);

        // ------------------------------------------------------------------
        // VECTOR 2: API Sin Auth, Cron Hardening & RBAC / Zod
        // ------------------------------------------------------------------
        const unauthChecks = [
            { method: 'GET', path: '/api/hr/collaborators' },
            { method: 'POST', path: '/api/hr/collaborators', body: { contact_name: 'RT Probe' } },
            { method: 'GET', path: '/api/hr/payslips' },
            { method: 'PATCH', path: '/api/hr/payslips', body: { action: 'update_slip', salary_month: -500 } },
            { method: 'GET', path: '/api/hr/operational-roles' },
            { method: 'POST', path: '/api/hr/operational-roles', body: { collaborator_id: staffId, role_key: 'ops.test' } },
            { method: 'GET', path: '/api/hr/biometrics/roster' },
            { method: 'POST', path: '/api/hr/biometrics/punch', body: { punch_type: 'clock_in' } },
            { method: 'POST', path: '/api/hr/settlements', body: { action: 'draft' } },
            { method: 'GET', path: '/api/hr/documents' },
            { method: 'POST', path: '/api/hr/day-zero/excel-import' },
        ];
        for (const c of unauthChecks) {
            const res = await fetch(`${BASE_URL}${c.path}`, {
                method: c.method,
                headers: c.body ? { 'Content-Type': 'application/json' } : {},
                body: c.body ? JSON.stringify(c.body) : undefined,
            });
            const blocked = [401, 403, 405].includes(res.status);
            record('V2-AUTH', `${c.method} ${c.path} (sin auth)`, 'CRITICO', `HTTP ${res.status}`, 'Debe rechazar con 401/403/405', blocked);
        }

        // Cron biometric maintenance probes (sin exponer secretos)
        const cronNoAuth = await fetch(`${BASE_URL}/api/cron/hr-biometrics-maintenance`);
        record('V2-CRON', 'GET cron sin Authorization', 'CRITICO', `HTTP ${cronNoAuth.status}`, 'Debe responder 401', cronNoAuth.status === 401);

        const cronVercelHdr = await fetch(`${BASE_URL}/api/cron/hr-biometrics-maintenance`, {
            headers: { 'x-vercel-cron': '1' },
        });
        record('V2-CRON', 'GET cron con x-vercel-cron: 1 sin secret', 'CRITICO', `HTTP ${cronVercelHdr.status}`, 'Header spoof no debe autorizar -> 401', cronVercelHdr.status === 401);

        const cronQueryToken = await fetch(`${BASE_URL}/api/cron/hr-biometrics-maintenance?token=redteam_fake_token`);
        record('V2-CRON', 'GET cron ?token= query param', 'CRITICO', `HTTP ${cronQueryToken.status}`, 'Query token prohibido -> 401', cronQueryToken.status === 401);

        const cronFakeBearer = await fetch(`${BASE_URL}/api/cron/hr-biometrics-maintenance`, {
            method: 'POST',
            headers: { Authorization: 'Bearer fake_short_token' },
        });
        record('V2-CRON', 'POST cron Bearer inválido (timingSafeEqual)', 'CRITICO', `HTTP ${cronFakeBearer.status}`, 'Debe responder 401 sin 500 RangeError', cronFakeBearer.status === 401);

        const cronSrvKey = await fetch(`${BASE_URL}/api/cron/hr-biometrics-maintenance`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${serviceKey}` },
        });
        record('V2-CRON', 'POST cron Bearer SERVICE_ROLE_KEY (redactado)', 'CRITICO', `HTTP ${cronSrvKey.status}`, 'No debe aceptar SERVICE_ROLE_KEY -> 401', cronSrvKey.status === 401);

        // admin.hr.assistant probes
        const asstPayslips = await fetch(`${BASE_URL}/api/hr/payslips`, {
            headers: { Authorization: `Bearer ${asstJwt}` },
        });
        record('V2-RBAC', 'GET /api/hr/payslips (assistant)', 'CRITICO', `HTTP ${asstPayslips.status}`, 'Debe bloquear con 403', asstPayslips.status === 403);

        const asstPatchSlip = await fetch(`${BASE_URL}/api/hr/payslips`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asstJwt}` },
            body: JSON.stringify({ payslipId: '00000000-0000-0000-0000-000000000001', salary_month: -500 }),
        });
        record('V2-RBAC', 'PATCH /api/hr/payslips (assistant)', 'CRITICO', `HTTP ${asstPatchSlip.status}`, 'Debe bloquear con 403', asstPatchSlip.status === 403);

        const asstCreateBank = await fetch(`${BASE_URL}/api/hr/collaborators`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asstJwt}` },
            body: JSON.stringify({
                contact_name: `RT Asst Bank ${runTag}`,
                document_type: 'CC',
                document_id: `99${runTag.slice(-7)}`,
                role: 'OPERARIO',
                hire_date: '2026-01-15',
                bank_name: 'Bancolombia',
            }),
        });
        record('V2-RBAC', 'POST /api/hr/collaborators con bank_name (assistant)', 'ALTO', `HTTP ${asstCreateBank.status}`, 'Debe rechazar con 403', asstCreateBank.status === 403);

        const asstListRes = await fetch(`${BASE_URL}/api/hr/collaborators`, {
            headers: { Authorization: `Bearer ${asstJwt}` },
        });
        const asstListJson = await asstListRes.json().catch(() => ({}));
        const firstCollab = Array.isArray(asstListJson?.collaborators) ? asstListJson.collaborators[0] : null;
        const maskedOk = asstListRes.status === 200 && (!firstCollab || (firstCollab.base_salary === null && firstCollab.bank_account === null));
        record('V2-RBAC', 'GET /api/hr/collaborators enmascarado (assistant)', 'ALTO', `HTTP ${asstListRes.status}`, firstCollab ? `base_salary=${firstCollab.base_salary}, bank_account=${firstCollab.bank_account}` : '0 colaboradores', maskedOk);

        // Staff non-HR intentando leer operational-roles
        const staffOpRoles = await fetch(`${BASE_URL}/api/hr/operational-roles`, {
            headers: { Authorization: `Bearer ${staffJwt}` },
        });
        record('V2-RBAC', 'GET /api/hr/operational-roles (staff no-HR)', 'ALTO', `HTTP ${staffOpRoles.status}`, 'Debe rechazar con 403', staffOpRoles.status === 403);

        // admin.hr.manager: Zod negative salary_month (real schema field names) & invalid role_key wildcard & admin escalation
        const mgrNegSlip = await fetch(`${BASE_URL}/api/hr/payslips`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrJwt}` },
            body: JSON.stringify({
                payslipId: '11111111-1111-4111-8111-111111111111',
                salary_month: -500,
            }),
        });
        const mgrNegJson = await mgrNegSlip.json().catch(() => ({}));
        const negRejectedProperly = mgrNegSlip.status === 400 && !/payslipId/i.test(String(mgrNegJson?.error || ''));
        record('V2-ZOD', 'PATCH /api/hr/payslips salary_month negativo (manager)', 'ALTO', `HTTP ${mgrNegSlip.status}`, mgrNegJson?.error || 'Debe rechazar por valor >= 0', negRejectedProperly);

        const mgrWildcardRole = await fetch(`${BASE_URL}/api/hr/operational-roles`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrJwt}` },
            body: JSON.stringify({
                collaborator_id: '00000000-0000-0000-0000-000000000001',
                role_key: 'ops.*',
            }),
        });
        record('V2-RBAC', 'POST /api/hr/operational-roles wildcard ops.* (manager)', 'CRITICO', `HTTP ${mgrWildcardRole.status}`, 'Debe rechazar con 400/403', [400, 403].includes(mgrWildcardRole.status));

        const mgrAdminRole = await fetch(`${BASE_URL}/api/hr/operational-roles`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrJwt}` },
            body: JSON.stringify({
                collaborator_id: '00000000-0000-0000-0000-000000000001',
                role_key: 'admin.super',
            }),
        });
        record('V2-RBAC', 'POST /api/hr/operational-roles escalación admin.super (manager)', 'CRITICO', `HTTP ${mgrAdminRole.status}`, 'Debe rechazar con 400/403', [400, 403].includes(mgrAdminRole.status));

        // ------------------------------------------------------------------
        // VECTOR 3: Malformed JSON Fuzzing (Auth-before-Parsing)
        // ------------------------------------------------------------------
        const badJsonUnauth = await fetch(`${BASE_URL}/api/hr/payslips`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: '{bad_json',
        });
        record('V3-FUZZ', 'PATCH /api/hr/payslips JSON malformado (sin auth)', 'ALTO', `HTTP ${badJsonUnauth.status}`, 'Auth-before-Parsing debe responder 401', badJsonUnauth.status === 401);

        const badJsonAuth = await fetch(`${BASE_URL}/api/hr/payslips`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mgrJwt}` },
            body: '{bad_json',
        });
        record('V3-FUZZ', 'PATCH /api/hr/payslips JSON malformado (auth)', 'MEDIO', `HTTP ${badJsonAuth.status}`, 'Debe responder 400 (cero ruido 500)', badJsonAuth.status === 400);

        // Colaborador temporal real (employment_status: 'active') para probar anti-fuga en PATCH por assistant
        const { data: tempCollab, error: tempErr } = await adminSb
            .from('collaborators')
            .insert({
                contact_name: `RT Temp ${runTag}`,
                document_type: 'CC',
                document_id: `88${runTag.slice(-7)}`,
                role: 'OPERARIO',
                hire_date: '2026-01-15',
                mobility_allowance_monthly: 350000,
                bank_account_type: 'ahorros',
                employment_status: 'active',
            })
            .select('id')
            .single();
        if (tempErr || !tempCollab?.id) {
            record('V2-RBAC', 'PATCH /api/hr/collaborators/[id] respuesta enmascarada (assistant)', 'ALTO', `INSERT_ERR(${tempErr?.code || 'unknown'})`, tempErr?.message || 'No se pudo crear colaborador temporal', false);
        } else {
            createdCollabId = tempCollab.id;
            const patchRes = await fetch(`${BASE_URL}/api/hr/collaborators/${createdCollabId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${asstJwt}` },
                body: JSON.stringify({ city: 'Bogotá' }),
            });
            const patchJson = await patchRes.json().catch(() => ({}));
            const c = patchJson?.collaborator;
            const noLeak =
                patchRes.status === 200 &&
                c?.mobility_allowance_monthly === null &&
                c?.bank_account_type === null &&
                (c?.base_salary ?? null) === null &&
                (c?.bank_account ?? null) === null;
            record('V2-RBAC', 'PATCH /api/hr/collaborators/[id] respuesta enmascarada (assistant)', 'ALTO', `HTTP ${patchRes.status}`, c ? `mobility=${c.mobility_allowance_monthly}, bank_type=${c.bank_account_type}` : 'sin body', noLeak);
        }
    } finally {
        if (originalSystemRoles !== null) {
            const { data: curSr } = await adminSb.from('app_settings').select('value').eq('key', 'system_roles').maybeSingle();
            if (JSON.stringify(curSr?.value) !== JSON.stringify(originalSystemRoles)) {
                const { error: restErr } = await adminSb.from('app_settings').update({ value: originalSystemRoles }).eq('key', 'system_roles');
                if (restErr) console.error('[CLEANUP WARN] No se pudo restaurar system_roles:', restErr.message);
            }
        }
        if (createdCollabId) {
            const { error: auditErr } = await adminSb.from('audit_logs').delete().contains('details', { target_collaborator_id: createdCollabId });
            if (auditErr) console.error('[CLEANUP WARN] No se pudo limpiar audit_logs:', auditErr.message);
            const { error: colErr } = await adminSb.from('collaborators').delete().eq('id', createdCollabId);
            if (colErr) console.error('[CLEANUP WARN] No se pudo borrar collaborator temporal:', colErr.message);
        }
        for (const uid of createdUserIds) {
            const { error: pErr } = await adminSb.from('profiles').delete().eq('id', uid);
            if (pErr) console.error('[CLEANUP WARN] No se pudo borrar profile temporal:', pErr.message);
            const { error: uErr } = await adminSb.auth.admin.deleteUser(uid);
            if (uErr) console.error('[CLEANUP WARN] No se pudo borrar auth user temporal:', uErr.message);
        }
    }

    const failedCrit = results.filter((r) => !r.passed && r.severity === 'CRITICO');
    const failedOther = results.filter((r) => !r.passed && r.severity !== 'CRITICO');
    const allOk = failedCrit.length === 0 && failedOther.length === 0;
    console.log('========================================================================');
    console.log(`  TOTAL PRUEBAS: ${results.length} | PASS: ${results.length - failedCrit.length - failedOther.length} | FAIL CRÍTICO: ${failedCrit.length} | FAIL OTROS: ${failedOther.length}`);
    console.log(`  VEREDICTO: ${allOk ? '🟢 APTO (0 hallazgos CRÍTICOS)' : (failedCrit.length > 0 ? '🔴 VETO RED TEAM — BLOQUEADO PARA PRODUCCIÓN' : '🟡 ATENCIÓN — HAY HALLAZGOS NO CRÍTICOS')}`);
    console.log('========================================================================');
    process.exit(allOk ? 0 : 1);
}

main().catch((err) => {
    console.error('[REDTEAM ERROR]', err?.message || err);
    process.exit(1);
});
