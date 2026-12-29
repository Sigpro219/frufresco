import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { isSandboxMode } from '@/lib/sandboxGuard';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { getBogotaMinutesOfDay, parseTimeToMinutes } from '@/lib/hr/biometricsHelpers';
import { sendWebPushToUsers } from '@/lib/ops/opsPush';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(req: NextRequest): boolean {
    const { searchParams } = new URL(req.url);
    const queryToken = searchParams.get('token');
    const authHeader = req.headers.get('authorization');
    const headerToken = authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.substring(7).trim()
        : null;
    const token = queryToken || headerToken;

    const cronSecret = process.env.CRON_SECRET;
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^["']|["']$/g, '');

    if (cronSecret && token === cronSecret) return true;
    if (token && serviceKey && token === serviceKey) return true;
    if (!cronSecret && req.headers.get('x-vercel-cron')) return true;
    return false;
}

async function runMaintenance(req: NextRequest) {
    if (isSandboxMode()) {
        return NextResponse.json(
            { success: true, skipped: true, sandbox: true, reason: 'HR biometrics cron disabled in Sandbox mode' },
            { status: 200 }
        );
    }
    if (!isAuthorizedCron(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const supabaseAdmin = createAdminClient();
        const now = new Date();
        const todayBogota = getBogotaDateString(now);
        const yesterdayBogota = addBogotaDays(todayBogota, -1);
        const nowMins = getBogotaMinutesOfDay(now);

        // 1. Detectar marcaciones impares (sin clock_out) > 30 min después de fin de turno
        const [{ data: punches }, { data: assignments }] = await Promise.all([
            supabaseAdmin
                .from('hr_attendance_punches')
                .select('id, collaborator_id, work_date, punch_type, is_odd_unresolved')
                .in('work_date', [yesterdayBogota, todayBogota]),
            supabaseAdmin
                .from('hr_shift_assignments')
                .select('collaborator_id, effective_from, effective_to, hr_shifts(end_time, crosses_midnight)')
                .lte('effective_from', todayBogota)
                .order('effective_from', { ascending: false }),
        ]);

        const byCollabDate = new Map<string, any[]>();
        for (const p of punches || []) {
            const key = `${p.collaborator_id}::${p.work_date}`;
            const arr = byCollabDate.get(key) || [];
            arr.push(p);
            byCollabDate.set(key, arr);
        }

        const shiftByCollab = new Map<string, { end_time: string; crosses_midnight: boolean }>();
        for (const a of assignments || []) {
            if (a.effective_to && String(a.effective_to) < yesterdayBogota) continue;
            const sh = Array.isArray(a.hr_shifts) ? a.hr_shifts[0] : a.hr_shifts;
            if (sh && !shiftByCollab.has(a.collaborator_id)) {
                shiftByCollab.set(a.collaborator_id, sh);
            }
        }

        const idsToFlag: string[] = [];
        for (const [key, list] of byCollabDate.entries()) {
            const [collabId, workDate] = key.split('::');
            const hasClockIn = list.some((p) => p.punch_type === 'clock_in');
            const hasClockOut = list.some((p) => p.punch_type === 'clock_out');
            if (!hasClockIn || hasClockOut) continue;

            const shift = shiftByCollab.get(collabId);
            const endMins = shift ? parseTimeToMinutes(shift.end_time) : 1020; // 17:00 default
            const crosses = Boolean(shift?.crosses_midnight);

            let expired = false;
            if (workDate === yesterdayBogota) {
                expired = !crosses || nowMins > endMins + 30;
            } else if (workDate === todayBogota && !crosses) {
                expired = nowMins > endMins + 30;
            }

            if (expired) {
                for (const p of list) {
                    if (!p.is_odd_unresolved) idsToFlag.push(p.id);
                }
            }
        }

        if (idsToFlag.length > 0) {
            await supabaseAdmin
                .from('hr_attendance_punches')
                .update({ is_odd_unresolved: true })
                .in('id', idsToFlag);

            const { data: hrProfiles } = await supabaseAdmin
                .from('profiles')
                .select('id, role, custom_permissions')
                .eq('is_active', true);

            const targetUserIds = (hrProfiles || [])
                .filter((pr: any) => {
                    const role = String(pr.role || '').toLowerCase();
                    const perms = Array.isArray(pr.custom_permissions) ? pr.custom_permissions : [];
                    return (
                        role === 'admin' ||
                        role === 'sys_admin' ||
                        role.includes('talento humano') ||
                        perms.some((x: string) => String(x).includes('admin.hr.manager') || String(x).includes('admin.hr.assistant'))
                    );
                })
                .map((pr: any) => pr.id);

            if (targetUserIds.length > 0) {
                await sendWebPushToUsers({
                    userIds: targetUserIds,
                    payload: {
                        title: 'SALIDA_PENDIENTE • Biometría Planta',
                        body: `${idsToFlag.length} marcación(es) impar(es) sin salida registrada (+30 min).`,
                        url: '/admin/hr?tab=operacion&sub=asistencia',
                    },
                }).catch(() => {});
            }
        }

        // 2. Purga diaria a las 03:00-03:29 COT de fotos WebP > retention_days
        let purgedCount = 0;
        if (nowMins >= 180 && nowMins < 210) {
            const { data: retSetting } = await supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', 'hr_biometrics_evidence_retention_days')
                .maybeSingle();
            const retentionDays = Math.max(30, Number(retSetting?.value) || 180);
            const cutoffIso = new Date(Date.now() - retentionDays * 86400 * 1000).toISOString();

            const { data: oldPunches } = await supabaseAdmin
                .from('hr_attendance_punches')
                .select('id, evidence_photo_path')
                .not('evidence_photo_path', 'is', null)
                .lt('captured_at_client', cutoffIso)
                .limit(200);

            const paths = (oldPunches || []).map((r: any) => r.evidence_photo_path).filter(Boolean);
            if (paths.length > 0) {
                await supabaseAdmin.storage.from('hr-biometrics-evidence').remove(paths);
                await supabaseAdmin
                    .from('hr_attendance_punches')
                    .update({ evidence_photo_path: null })
                    .in('id', (oldPunches || []).map((r: any) => r.id));
                purgedCount = paths.length;
            }
        }

        return NextResponse.json({
            success: true,
            flaggedOddPunches: idsToFlag.length,
            purgedEvidencePhotos: purgedCount,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/cron/hr-biometrics-maintenance', { module: 'hr/cron-biometrics' });
    }
}

export async function GET(req: NextRequest) {
    return runMaintenance(req);
}

export async function POST(req: NextRequest) {
    return runMaintenance(req);
}
