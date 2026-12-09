import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { sendAndonPushAlert, verifyOpsAndonAccess } from '@/lib/ops/opsPush';
import { isAndonCooldownElapsed, mapStageToTargetModule } from '@/lib/ops/truckAndonEngine';
import type { SupplyStage } from '@/lib/ops/truckRiskEngine';

export async function POST(request: Request) {
    const access = await verifyOpsAndonAccess(request);
    if (!access.authorized) {
        return NextResponse.json(
            { error: access.error || 'No autorizado' },
            { status: access.status || 403 }
        );
    }

    try {
        const body = await request.json();
        const operationalDate =
            body?.operationalDate && /^\d{4}-\d{2}-\d{2}$/.test(body.operationalDate)
                ? String(body.operationalDate)
                : getOperationalTargetDate(20);
        const routeId = String(body?.routeId || '').trim();
        const productId = String(body?.productId || '').trim();
        const stage = (body?.stage || 'MANUAL_ANDON') as SupplyStage | 'MANUAL_ANDON';
        const reason = body?.reason ? String(body.reason).trim() : 'Cuerda Andon activada manualmente';

        if (!routeId || !productId) {
            return NextResponse.json(
                { error: 'routeId y productId son obligatorios.' },
                { status: 400 }
            );
        }

        const targetModule = mapStageToTargetModule(stage);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const admin = createAdminClient();

        // Consulta previa + UPDATE/INSERT (evita .upsert() contra índice parcial que lanza 42P10)
        const { data: existing } = await admin
            .from('ops_andon_alerts')
            .select('id, last_notified_at')
            .eq('operational_date', operationalDate)
            .eq('route_id', routeId)
            .eq('product_id', productId)
            .eq('stage', stage)
            .eq('status', 'active')
            .maybeSingle();

        let alertId: string;
        let lastNotifiedAt: string | null = existing?.last_notified_at ?? null;

        if (existing?.id) {
            alertId = existing.id;
            const { error: updErr } = await admin
                .from('ops_andon_alerts')
                .update({
                    severity: 'red',
                    is_manual: true,
                    triggered_by: access.userId || null,
                    reason,
                    target_module: targetModule,
                    updated_at: nowIso,
                })
                .eq('id', alertId);
            if (updErr) {
                return NextResponse.json({ error: updErr.message }, { status: 500 });
            }
        } else {
            const { data: inserted, error: insErr } = await admin
                .from('ops_andon_alerts')
                .insert({
                    operational_date: operationalDate,
                    route_id: routeId,
                    product_id: productId,
                    stage,
                    target_module: targetModule,
                    target_user_id: null,
                    severity: 'red',
                    status: 'active',
                    is_manual: true,
                    triggered_by: access.userId || null,
                    reason,
                })
                .select('id, last_notified_at')
                .single();

            if (insErr) {
                if (insErr.code === '23505') {
                    const { data: raceRow } = await admin
                        .from('ops_andon_alerts')
                        .select('id, last_notified_at')
                        .eq('operational_date', operationalDate)
                        .eq('route_id', routeId)
                        .eq('product_id', productId)
                        .eq('stage', stage)
                        .eq('status', 'active')
                        .single();
                    if (!raceRow?.id) {
                        return NextResponse.json({ error: insErr.message }, { status: 500 });
                    }
                    alertId = raceRow.id;
                    lastNotifiedAt = raceRow.last_notified_at ?? null;
                } else {
                    return NextResponse.json({ error: insErr.message }, { status: 500 });
                }
            } else {
                alertId = inserted.id;
                lastNotifiedAt = inserted.last_notified_at ?? null;
            }
        }

        let pushSent = 0;
        if (isAndonCooldownElapsed(lastNotifiedAt, nowMs)) {
            const [{ data: routeRow }, { data: prodRow }] = await Promise.all([
                admin.from('routes').select('vehicle_plate').eq('id', routeId).maybeSingle(),
                admin.from('products').select('name, accounting_id').eq('id', productId).maybeSingle(),
            ]);
            const plate = routeRow?.vehicle_plate || 'Camión';
            const prodLabel = prodRow
                ? `#${prodRow.accounting_id ?? ''} ${prodRow.name}`
                : 'Producto crítico';

            const pushRes = await sendAndonPushAlert({
                targetModule,
                targetUserId: null,
                routeId,
                productId,
                stage,
                title: `CUERDA ANDON: ${plate}`,
                body: `${prodLabel} — ${reason}`,
            });
            pushSent = pushRes.sent;
            if (pushSent > 0) {
                await admin
                    .from('ops_andon_alerts')
                    .update({ last_notified_at: nowIso, updated_at: nowIso })
                    .eq('id', alertId);
            }
        }

        return NextResponse.json({ ok: true, alertId, pushSent });
    } catch (err: unknown) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Error activando Cuerda Andon' },
            { status: 500 }
        );
    }
}
