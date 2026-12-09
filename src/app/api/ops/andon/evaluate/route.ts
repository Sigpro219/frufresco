import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { loadServerTruckRiskReport } from '@/lib/ops/truckRiskServerLoader';
import {
    evaluateAndonCandidates,
    isAndonCooldownElapsed,
} from '@/lib/ops/truckAndonEngine';
import { sendAndonPushAlert, verifyOpsAndonAccess } from '@/lib/ops/opsPush';

async function isAuthorizedEvaluate(request: Request): Promise<boolean> {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = request.headers.get('authorization') || '';
    if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
        return true;
    }
    const access = await verifyOpsAndonAccess(request);
    return access.authorized;
}

async function runEvaluation(request: Request, operationalDateInput?: string | null) {
    const okAuth = await isAuthorizedEvaluate(request);
    if (!okAuth) {
        return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    try {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const { operationalDate, report } = await loadServerTruckRiskReport(operationalDateInput);
        const candidates = evaluateAndonCandidates(report, nowMs);

        const admin = createAdminClient();
        const { data: activeRows, error: fetchErr } = await admin
            .from('ops_andon_alerts')
            .select('id, route_id, product_id, stage, severity, is_manual, last_notified_at')
            .eq('operational_date', operationalDate)
            .eq('status', 'active');

        if (fetchErr) {
            if (fetchErr.code === '42P01' || fetchErr.message.includes('ops_andon_alerts')) {
                return NextResponse.json(
                    {
                        ok: false,
                        migrationPending: true,
                        error: 'Tabla ops_andon_alerts pendiente de migración.',
                    },
                    { status: 503 }
                );
            }
            return NextResponse.json({ error: fetchErr.message }, { status: 500 });
        }

        const existingMap = new Map<string, any>();
        (activeRows || []).forEach((row: any) => {
            existingMap.set(`${row.route_id}::${row.product_id}::${row.stage}`, row);
        });

        const activeCandidateKeys = new Set<string>();
        const activeRouteProductWithBlocker = new Set<string>();
        report.trucks.forEach((t) => {
            if (!t.routeId) return;
            (t.blockers || t.topBlockers || []).forEach((b) => {
                activeRouteProductWithBlocker.add(`${t.routeId}::${b.productId}`);
            });
        });

        let activeAlertsCount = 0;
        let pushSent = 0;

        for (const cand of candidates) {
            const key = `${cand.routeId}::${cand.productId}::${cand.stage}`;
            activeCandidateKeys.add(key);
            const existing = existingMap.get(key);

            let alertId: string | null = existing?.id ?? null;
            let lastNotifiedAt: string | null = existing?.last_notified_at ?? null;
            const effectiveSeverity = existing?.is_manual ? 'red' : cand.severity;

            if (existing) {
                await admin
                    .from('ops_andon_alerts')
                    .update({
                        severity: effectiveSeverity,
                        target_module: cand.targetModule,
                        target_user_id: cand.targetUserId,
                        updated_at: nowIso,
                    })
                    .eq('id', existing.id);
                activeAlertsCount += 1;
            } else {
                const { data: inserted, error: insErr } = await admin
                    .from('ops_andon_alerts')
                    .insert({
                        operational_date: operationalDate,
                        route_id: cand.routeId,
                        product_id: cand.productId,
                        stage: cand.stage,
                        target_module: cand.targetModule,
                        target_user_id: cand.targetUserId,
                        severity: effectiveSeverity,
                        status: 'active',
                        is_manual: false,
                        reason: `${cand.stageLabel} (${cand.pendingQty} ${cand.unit})`,
                    })
                    .select('id, last_notified_at')
                    .single();

                if (insErr && insErr.code !== '23505') {
                    console.warn('[AndonEvaluate] Error insertando alerta:', insErr.message);
                    continue;
                }
                if (inserted) {
                    alertId = inserted.id;
                    lastNotifiedAt = inserted.last_notified_at ?? null;
                    activeAlertsCount += 1;
                }
            }

            if (effectiveSeverity === 'red' && alertId && isAndonCooldownElapsed(lastNotifiedAt, nowMs)) {
                const pushRes = await sendAndonPushAlert({
                    targetModule: cand.targetModule,
                    targetUserId: cand.targetUserId,
                    routeId: cand.routeId,
                    productId: cand.productId,
                    stage: cand.stage,
                    title: `CAMIÓN ${cand.truckKey} (${cand.departureTime || 'Pronto'}) EN RIESGO`,
                    body: `#${cand.accountingId ?? ''} ${cand.productName}: ${cand.stageLabel} (${cand.pendingQty} ${cand.unit}) · ${cand.responsible}`,
                });
                if (pushRes.sent > 0) {
                    pushSent += pushRes.sent;
                    await admin
                        .from('ops_andon_alerts')
                        .update({ last_notified_at: nowIso, updated_at: nowIso })
                        .eq('id', alertId);
                }
            }
        }

        // Auto-resolución: alertas automáticas que desaparecieron/cambiaron etapa, o manuales cuyo producto ya no tiene bloqueo
        const idsToResolve: string[] = [];
        (activeRows || []).forEach((row: any) => {
            const key = `${row.route_id}::${row.product_id}::${row.stage}`;
            if (!row.is_manual && !activeCandidateKeys.has(key)) {
                idsToResolve.push(row.id);
            } else if (row.is_manual && !activeRouteProductWithBlocker.has(`${row.route_id}::${row.product_id}`)) {
                idsToResolve.push(row.id);
            }
        });

        if (idsToResolve.length > 0) {
            await admin
                .from('ops_andon_alerts')
                .update({ status: 'resolved', resolved_at: nowIso, updated_at: nowIso })
                .in('id', idsToResolve);
        }

        return NextResponse.json({
            ok: true,
            operationalDate,
            evaluatedTrucks: report.trucks.filter((t) => Boolean(t.routeId)).length,
            activeAlerts: activeAlertsCount,
            resolvedAlerts: idsToResolve.length,
            pushSent,
        });
    } catch (err: unknown) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Error evaluando Andon' },
            { status: 500 }
        );
    }
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    return runEvaluation(request, searchParams.get('date'));
}

export async function POST(request: Request) {
    let body: { operationalDate?: string } = {};
    try {
        body = await request.json();
    } catch {
        body = {};
    }
    return runEvaluation(request, body.operationalDate);
}
