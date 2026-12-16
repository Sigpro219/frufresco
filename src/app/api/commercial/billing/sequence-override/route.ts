import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function getSupabaseAdmin(): SupabaseClient {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
        throw new Error('Missing Supabase environment variables');
    }
    return createClient(url, key);
}

async function authorizeBillingConfig(req: Request, supabaseAdmin: SupabaseClient) {
    const auth = await verifyStaffBearer(req, supabaseAdmin);
    if (auth.ok === false) {
        return { ok: false as const, status: auth.status, error: auth.error };
    }

    const [{ data: profileRow }, { data: rolesSetting }] = await Promise.all([
        supabaseAdmin
            .from('profiles')
            .select('role, custom_permissions')
            .eq('id', auth.userId)
            .maybeSingle(),
        supabaseAdmin
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle(),
    ]);

    let rolesConfig: RoleConfigLike[] = [];
    if (rolesSetting?.value) {
        try {
            const parsed = typeof rolesSetting.value === 'string'
                ? JSON.parse(rolesSetting.value)
                : rolesSetting.value;
            if (Array.isArray(parsed)) rolesConfig = parsed;
        } catch {
            rolesConfig = [];
        }
    }

    const permProfile = {
        role: profileRow?.role || auth.role,
        custom_permissions: Array.isArray(profileRow?.custom_permissions) ? profileRow.custom_permissions : [],
    };

    const allowed =
        permProfile.role === 'admin' ||
        permProfile.role === 'sys_admin' ||
        checkUserPermission(permProfile, 'admin.commercial.billing.config', rolesConfig) ||
        checkUserPermission(permProfile, 'admin.commercial.billing', rolesConfig) ||
        checkUserPermission(permProfile, 'admin.commercial', rolesConfig) ||
        checkUserPermission(permProfile, 'billing_config_access', rolesConfig);

    if (!allowed) {
        return {
            ok: false as const,
            status: 403 as const,
            error: 'No tienes permisos para sincronizar consecutivos de facturación.',
        };
    }

    return { ok: true as const, auth };
}

async function loadSequenceSnapshot(supabaseAdmin: SupabaseClient) {
    const { data: settingsRows } = await supabaseAdmin
        .from('app_settings')
        .select('key, value')
        .in('key', [
            'billing_invoice_prefix',
            'billing_nc_prefix',
            'billing_invoice_next_number',
            'billing_nc_next_number',
            'billing_range_from',
            'billing_range_to',
        ]);

    const settingsMap = new Map<string, string>();
    (settingsRows || []).forEach((r: any) => {
        if (r?.key) settingsMap.set(String(r.key), String(r.value ?? '').trim());
    });

    const fvPrefix = (settingsMap.get('billing_invoice_prefix') || 'FV').toUpperCase();
    const ncPrefix = (settingsMap.get('billing_nc_prefix') || 'DMC').toUpperCase();
    const rangeFrom = Number(settingsMap.get('billing_range_from') || 0) || 0;
    const rangeTo = Number(settingsMap.get('billing_range_to') || 0) || 0;

    const [{ data: maxFvRow }, { data: maxNcRow }, { data: lastFvAudit }, { data: lastNcAudit }] = await Promise.all([
        supabaseAdmin
            .from('billing_invoices')
            .select('invoice_number_raw')
            .eq('invoice_prefix', fvPrefix)
            .not('invoice_number_raw', 'is', null)
            .order('invoice_number_raw', { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabaseAdmin
            .from('billing_invoices')
            .select('invoice_number_raw')
            .eq('invoice_prefix', ncPrefix)
            .not('invoice_number_raw', 'is', null)
            .order('invoice_number_raw', { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabaseAdmin
            .from('audit_logs')
            .select('created_at, collaborator_name, details')
            .eq('action', 'MANUAL_SEQUENCE_OVERRIDE')
            .eq('details->>setting_key', 'billing_invoice_next_number')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        supabaseAdmin
            .from('audit_logs')
            .select('created_at, collaborator_name, details')
            .eq('action', 'MANUAL_SEQUENCE_OVERRIDE')
            .eq('details->>setting_key', 'billing_nc_next_number')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
    ]);

    const fvMaxRaw = Number(maxFvRow?.invoice_number_raw || 0) || 0;
    const fvMinAllowed = fvMaxRaw + 1;
    const fvCurrentNext = Number(settingsMap.get('billing_invoice_next_number') || 0) || fvMinAllowed;

    const ncMaxRaw = Number(maxNcRow?.invoice_number_raw || 0) || 0;
    const ncMinAllowed = ncMaxRaw + 1;
    const ncCurrentNext = Number(settingsMap.get('billing_nc_next_number') || 0) || ncMinAllowed;

    const formatOverride = (row: any) =>
        row
            ? {
                  createdAt: row.created_at,
                  actorName: row.collaborator_name || 'Staff FruFresco',
                  previousNextNumber: Number(row.details?.previous_next_number ?? 0),
                  newNextNumber: Number(row.details?.new_next_number ?? 0),
                  prefix: String(row.details?.prefix || ''),
                  reason: String(row.details?.reason || ''),
                  skippedFromEmitted: Number(row.details?.skipped_from_emitted ?? 0),
              }
            : null;

    return {
        invoice: {
            persistedPrefix: fvPrefix,
            currentNextNumber: fvCurrentNext,
            maxEmittedRaw: fvMaxRaw,
            minAllowed: fvMinAllowed,
            rangeFrom,
            rangeTo,
            lastOverride: formatOverride(lastFvAudit),
        },
        creditNote: {
            persistedPrefix: ncPrefix,
            currentNextNumber: ncCurrentNext,
            maxEmittedRaw: ncMaxRaw,
            minAllowed: ncMinAllowed,
            rangeFrom,
            rangeTo,
            lastOverride: formatOverride(lastNcAudit),
        },
    };
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const gate = await authorizeBillingConfig(req, supabaseAdmin);
        if (!gate.ok) {
            return NextResponse.json({ error: gate.error }, { status: gate.status });
        }

        const snapshot = await loadSequenceSnapshot(supabaseAdmin);
        return NextResponse.json(snapshot, { status: 200 });
    } catch (err: any) {
        console.error('[API billing/sequence-override GET] Error:', err?.message || err);
        return NextResponse.json(
            { error: err?.message || 'Error consultando consecutivos de facturación.' },
            { status: 500 }
        );
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = getSupabaseAdmin();
        const gate = await authorizeBillingConfig(req, supabaseAdmin);
        if (!gate.ok) {
            return NextResponse.json({ error: gate.error }, { status: gate.status });
        }

        const body = await req.json();
        const isCreditNote = Boolean(body?.isCreditNote);
        const expectedPrefix = String(body?.expectedPrefix || '').trim().toUpperCase();
        const newNextNumber = Number(body?.newNextNumber);
        const reason = String(body?.reason || '').trim();
        const confirmLargeJump = Boolean(body?.confirmLargeJump);

        if (!Number.isInteger(newNextNumber) || newNextNumber < 1) {
            return NextResponse.json(
                { error: 'El nuevo consecutivo debe ser un número entero positivo.' },
                { status: 400 }
            );
        }

        if (reason.length < 10) {
            return NextResponse.json(
                { error: 'Debes indicar un motivo de al menos 10 caracteres.' },
                { status: 400 }
            );
        }

        const prefixKey = isCreditNote ? 'billing_nc_prefix' : 'billing_invoice_prefix';
        const fallbackPrefix = isCreditNote ? 'DMC' : 'FV';

        const [{ data: prefixRow }, { data: rangeToRow }] = await Promise.all([
            supabaseAdmin.from('app_settings').select('value').eq('key', prefixKey).maybeSingle(),
            supabaseAdmin.from('app_settings').select('value').eq('key', 'billing_range_to').maybeSingle(),
        ]);

        const persistedPrefix = (String(prefixRow?.value || '').trim() || fallbackPrefix).toUpperCase();
        if (expectedPrefix && expectedPrefix !== persistedPrefix) {
            return NextResponse.json(
                {
                    error: `El prefijo en pantalla (${expectedPrefix}) difiere del prefijo guardado en BD (${persistedPrefix}). Guarda los parámetros primero antes de sincronizar el consecutivo.`,
                },
                { status: 409 }
            );
        }

        const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc('override_billing_sequence_number', {
            p_is_credit_note: isCreditNote,
            p_new_next_number: newNextNumber,
            p_reason: reason,
            p_confirm_large_jump: confirmLargeJump,
            p_actor_user_id: gate.auth.userId,
            p_actor_name: gate.auth.actorName,
        });

        if (rpcErr) {
            return NextResponse.json({ error: rpcErr.message || 'No fue posible actualizar el consecutivo.' }, { status: 400 });
        }

        const rangeTo = Number(rangeToRow?.value || 0) || 0;
        const exceedsAuthorizedRange = !isCreditNote && rangeTo > 0 && newNextNumber > rangeTo;
        const snapshot = await loadSequenceSnapshot(supabaseAdmin);

        return NextResponse.json(
            {
                ok: true,
                result: rpcResult,
                exceedsAuthorizedRange,
                snapshot,
            },
            { status: 200 }
        );
    } catch (err: any) {
        console.error('[API billing/sequence-override POST] Error:', err?.message || err);
        return NextResponse.json(
            { error: err?.message || 'Error sincronizando consecutivo.' },
            { status: 500 }
        );
    }
}
