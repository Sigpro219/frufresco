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
                const { error } = await supabaseAdmin
                    .from('hr_wo_account_map')
                    .update({
                        puc_account: row.puc_account.trim(),
                        ...(row.is_active !== undefined ? { is_active: row.is_active } : {}),
                        updated_by: auth.userId!,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', row.id);
                if (error) {
                    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
                }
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
            const rangeErrors: string[] = [];
            const bounds: Record<string, { min: number; max: number; label: string }> = {
                hr_payroll_smlv: { min: 100000, max: 100000000, label: 'SMLV' },
                hr_payroll_transport_allowance: { min: 0, max: 20000000, label: 'Auxilio transporte' },
                hr_payroll_health_employee_pct: { min: 0, max: 100, label: 'Salud empleado %' },
                hr_payroll_pension_employee_pct: { min: 0, max: 100, label: 'Pensión empleado %' },
                hr_payroll_sena_lectiva_pct: { min: 0, max: 200, label: 'SENA lectiva %' },
                hr_payroll_sena_practica_pct: { min: 0, max: 200, label: 'SENA práctica %' },
                hr_payroll_sena_employer_health_pct: { min: 0, max: 100, label: 'Salud SENA empleador %' },
                hr_payroll_eps_days1_2_pct: { min: 0, max: 100, label: 'EPS días 1-2 %' },
                hr_payroll_employer_health_pct: { min: 0, max: 100, label: 'Salud empleador %' },
                hr_payroll_employer_pension_pct: { min: 0, max: 100, label: 'Pensión empleador %' },
                hr_payroll_ccf_pct: { min: 0, max: 100, label: 'CCF %' },
                hr_payroll_sena_parafiscal_pct: { min: 0, max: 100, label: 'SENA parafiscal %' },
                hr_payroll_icbf_parafiscal_pct: { min: 0, max: 100, label: 'ICBF parafiscal %' },
                hr_payroll_prima_pct: { min: 0, max: 100, label: 'Provisión Prima %' },
                hr_payroll_cesantias_pct: { min: 0, max: 100, label: 'Provisión Cesantías %' },
                hr_payroll_int_cesantias_pct: { min: 0, max: 100, label: 'Provisión Int. Cesantías %' },
                hr_payroll_vacations_pct: { min: 0, max: 100, label: 'Provisión Vacaciones %' },
                hr_payroll_weekly_legal_hours: { min: 20, max: 60, label: 'Jornada semanal' },
                hr_payroll_monthly_hours_divisor: { min: 100, max: 300, label: 'Divisor horas mes' },
                hr_payroll_night_start_hour: { min: 18, max: 23, label: 'Hora inicio nocturna' },
                hr_payroll_sunday_surcharge_pct: { min: 0, max: 200, label: 'Recargo dominical %' },
                hr_payroll_mult_hed: { min: 1, max: 5, label: 'Multiplicador HED' },
                hr_payroll_mult_hen: { min: 1, max: 5, label: 'Multiplicador HEN' },
                hr_payroll_mult_rn: { min: 0, max: 5, label: 'Multiplicador RN' },
                hr_payroll_overtime_cap_fortnight: { min: 0, max: 120, label: 'Tope extras quincena' },
                hr_payroll_overtime_excess_fixed_cop: { min: 0, max: 10000000, label: 'Tarifa fija exceso' },
                hr_payroll_purchase_cap_pct: { min: 0, max: 100, label: 'Tope compras nómina %' },
                hr_payroll_min_net_pay_value: { min: 0, max: 100000000, label: 'Mínimo neto protegido' },
                hr_payroll_wo_next_consecutive: { min: 1, max: 999999999, label: 'Consecutivo World Office' },
                hr_biometrics_late_tolerance_min: { min: 0, max: 120, label: 'Tolerancia llegada tarde (min)' },
                hr_biometrics_debounce_min: { min: 0, max: 60, label: 'Antirrebote biometría (min)' },
                hr_biometrics_evidence_retention_days: { min: 30, max: 3650, label: 'Retención evidencia (días)' },
                employee_free_shipping_min: { min: 0, max: 10000000, label: 'Envío gratis colaboradores' },
                employee_delivery_fee: { min: 0, max: 500000, label: 'Valor domicilio colaboradores' },
            };

            const valueMap = new Map(rowsToUpsert.map((r) => [r.key, r.value]));
            for (const row of rowsToUpsert) {
                const rule = bounds[row.key];
                if (rule) {
                    const num = Number(row.value);
                    if (!Number.isFinite(num) || num < rule.min || num > rule.max) {
                        rangeErrors.push(`${rule.label} (${row.key}) debe estar entre ${rule.min} y ${rule.max}.`);
                    }
                }
                if (row.key === 'hr_payroll_min_net_pay_mode' && !['pct', 'cop'].includes(row.value)) {
                    rangeErrors.push('hr_payroll_min_net_pay_mode debe ser pct o cop.');
                }
                if (row.key === 'hr_payroll_overtime_excess_rate_mode' && !['same_overtime_rate', 'fixed_rate'].includes(row.value)) {
                    rangeErrors.push('hr_payroll_overtime_excess_rate_mode debe ser same_overtime_rate o fixed_rate.');
                }
                if (row.key === 'hr_payroll_arl_rates_json') {
                    try {
                        const parsedArl = JSON.parse(row.value);
                        if (!parsedArl || typeof parsedArl !== 'object' || Array.isArray(parsedArl)) {
                            rangeErrors.push('hr_payroll_arl_rates_json debe ser un objeto JSON.');
                        } else {
                            for (const [cls, rate] of Object.entries(parsedArl)) {
                                const rn = Number(rate);
                                if (!['1', '2', '3', '4', '5'].includes(cls) || !Number.isFinite(rn) || rn < 0 || rn > 20) {
                                    rangeErrors.push(`Tarifa ARL inválida para clase ${cls} (0..20%).`);
                                }
                            }
                        }
                    } catch {
                        rangeErrors.push('hr_payroll_arl_rates_json no es JSON válido.');
                    }
                }
            }
            let effectiveNetPayMode = valueMap.get('hr_payroll_min_net_pay_mode');
            if (!effectiveNetPayMode && valueMap.has('hr_payroll_min_net_pay_value')) {
                const { data: storedMode } = await supabaseAdmin
                    .from('app_settings')
                    .select('value')
                    .eq('key', 'hr_payroll_min_net_pay_mode')
                    .maybeSingle();
                effectiveNetPayMode = String(storedMode?.value || 'pct');
            }
            if (effectiveNetPayMode === 'pct' && valueMap.has('hr_payroll_min_net_pay_value')) {
                const nv = Number(valueMap.get('hr_payroll_min_net_pay_value'));
                if (Number.isFinite(nv) && nv > 100) {
                    rangeErrors.push('hr_payroll_min_net_pay_value no puede superar 100 en modo pct.');
                }
            }
            if (rangeErrors.length > 0) {
                return NextResponse.json(
                    { success: false, error: 'Parámetros fuera de rango.', details: rangeErrors },
                    { status: 400 }
                );
            }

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
