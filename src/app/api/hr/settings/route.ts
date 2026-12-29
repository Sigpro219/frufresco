import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const PatchSettingsSchema = z.discriminatedUnion('section', [
    z.object({
        section: z.literal('payroll_params'),
        payload: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    }),
    z.object({
        section: z.literal('company_letterhead'),
        payload: z.record(z.string(), z.string()),
    }),
    z.object({
        section: z.literal('bank_payer'),
        payload: z.record(z.string(), z.string()),
    }),
    z.object({
        section: z.literal('wo_account_map'),
        payload: z.array(z.object({
            id: z.string().uuid(),
            puc_account: z.string().min(4).max(20),
            is_active: z.boolean().optional(),
        })),
    }),
    z.object({
        section: z.literal('rotate_kiosk_token'),
        payload: z.object({}).optional(),
    }),
]);

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 401 });
        }

        const isAssistant = auth.hrRole === 'assistant';
        const [{ data: settings }, { data: woMap }] = await Promise.all([
            supabaseAdmin
                .from('app_settings')
                .select('key, value, description')
                .or('key.like.hr_%,key.eq.employee_free_shipping_min,key.eq.employee_delivery_fee')
                .order('key', { ascending: true }),
            supabaseAdmin
                .from('hr_wo_account_map')
                .select('*')
                .order('concept_code', { ascending: true }),
        ]);

        const filteredSettings = (settings || []).filter((r: any) => {
            if (r.key === 'hr_biometrics_kiosk_token_hash') return false;
            if (isAssistant && String(r.key).startsWith('hr_payroll_payer_')) return false;
            return true;
        });

        return NextResponse.json({
            success: true,
            settings: filteredSettings,
            woAccountMap: isAssistant ? [] : (woMap || []),
            hasKioskToken: (settings || []).some((r: any) => r.key === 'hr_biometrics_kiosk_token_hash' && Boolean(r.value)),
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/settings', { module: 'hr/settings' });
    }
}

export async function PATCH(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status || 403 });
        }

        const parsed = PatchSettingsSchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'Payload inválido.', details: parsed.error.issues },
                { status: 400 }
            );
        }
        const body = parsed.data;

        if (body.section === 'rotate_kiosk_token') {
            const plainToken = crypto.randomBytes(32).toString('hex');
            const tokenHash = crypto.createHash('sha256').update(plainToken).digest('hex');

            await supabaseAdmin.from('app_settings').upsert(
                {
                    key: 'hr_biometrics_kiosk_token_hash',
                    value: tokenHash,
                    description: 'SHA-256 del token de autorización para kiosco biométrico',
                },
                { onConflict: 'key' }
            );

            await insertAuditLogSafe(supabaseAdmin, {
                collaboratorId: auth.actorCollaboratorId,
                collaboratorName: auth.actorName || auth.actorEmail || 'RH',
                action: 'BIOMETRICS_KIOSK_TOKEN_ROTATE',
                module: 'SETTINGS',
                details: { key: 'hr_biometrics_kiosk_token_hash', value: '[REDACTED]' },
            });

            return NextResponse.json({ success: true, plainToken });
        }

        if (body.section === 'wo_account_map') {
            for (const row of body.payload) {
                await supabaseAdmin
                    .from('hr_wo_account_map')
                    .update({
                        puc_account: row.puc_account.trim(),
                        ...(row.is_active !== undefined ? { is_active: row.is_active } : {}),
                        updated_by: auth.userId!,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', row.id);
            }
            return NextResponse.json({ success: true });
        }

        const allowedPrefixes =
            body.section === 'payroll_params'
                ? ['hr_payroll_', 'hr_biometrics_', 'employee_']
                : body.section === 'company_letterhead'
                    ? ['hr_payroll_company_', 'hr_payroll_wo_']
                    : ['hr_payroll_payer_'];

        const rowsToUpsert = Object.entries(body.payload)
            .filter(([k]) => {
                if (!allowedPrefixes.some((p) => k.startsWith(p))) return false;
                if (k === 'hr_biometrics_kiosk_token_hash') return false;
                if (body.section === 'payroll_params' && (k.startsWith('hr_payroll_payer_') || k.startsWith('hr_payroll_company_') || k.startsWith('hr_payroll_wo_'))) {
                    return false;
                }
                return true;
            })
            .map(([key, val]) => ({ key, value: String(val) }));

        if (rowsToUpsert.length > 0) {
            const { error } = await supabaseAdmin.from('app_settings').upsert(rowsToUpsert, { onConflict: 'key' });
            if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            collaboratorId: auth.actorCollaboratorId,
            collaboratorName: auth.actorName || auth.actorEmail || 'RH',
            action: 'HR_SETTINGS_UPDATE',
            module: 'SETTINGS',
            details: {
                section: body.section,
                keys: body.section === 'bank_payer' ? ['[REDACTED]'] : rowsToUpsert.map((r) => r.key),
            },
        });

        return NextResponse.json({ success: true, updated: rowsToUpsert.length });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/settings', { module: 'hr/settings' });
    }
}
