import type {
    OpsAndonModule,
    SupplyStage,
    TruckRiskBlocker,
    TruckRiskReport,
} from '@/lib/ops/truckRiskEngine';

export const ANDON_COOLDOWN_MS = 10 * 60 * 1000;

export interface AndonCandidate {
    routeId: string;
    truckKey: string;
    departureTime: string;
    productId: string;
    accountingId?: number | string | null;
    productName: string;
    stage: SupplyStage;
    stageLabel: string;
    targetModule: OpsAndonModule;
    targetUserId: string | null;
    severity: 'amber' | 'red';
    pendingQty: number;
    unit: string;
    responsible: string;
    tMin: number;
    effectiveSlackMin: number;
}

export function isAndonCooldownElapsed(
    lastNotifiedAtIso: string | null | undefined,
    nowMs: number,
    cooldownMs: number = ANDON_COOLDOWN_MS
): boolean {
    if (!lastNotifiedAtIso) return true;
    const ts = Date.parse(lastNotifiedAtIso);
    if (Number.isNaN(ts)) return true;
    return nowMs - ts >= cooldownMs;
}

export function mapStageToTargetModule(stage: SupplyStage | 'MANUAL_ANDON'): OpsAndonModule {
    switch (stage) {
        case 'EN_MUELLE':
            return 'recepcion';
        case 'EN_RUTA':
        case 'SIN_RECOGER':
            return 'recogida';
        case 'ESCASO_EN_PLAZA':
        case 'SIN_COMPRAR':
        case 'MANUAL_ANDON':
        default:
            return 'compras';
    }
}

/**
 * Evalúa determinísticamente qué bloqueos de camiones con ruta real (`routeId != null`)
 * requieren alerta Andon activa (`amber` o `red`) en base a `T_min` y `holguraMin`.
 */
export function evaluateAndonCandidates(
    report: TruckRiskReport,
    nowMs: number
): AndonCandidate[] {
    const dedup = new Map<string, AndonCandidate>();

    for (const truck of report.trucks) {
        if (!truck.routeId || truck.departureMs == null || truck.missingCount <= 0) {
            continue;
        }

        const tMin = (truck.departureMs - nowMs) / 60_000;
        const effectiveSlackMin =
            truck.holguraMin != null ? Math.min(tMin, truck.holguraMin) : tMin;

        if (tMin > 90 && effectiveSlackMin > 90) {
            continue;
        }

        const severity: 'amber' | 'red' =
            tMin <= 45 || effectiveSlackMin <= 45 ? 'red' : 'amber';

        const blockers: TruckRiskBlocker[] = truck.blockers || truck.topBlockers || [];
        for (const b of blockers) {
            const key = `${truck.routeId}::${b.productId}::${b.stage}`;
            const existing = dedup.get(key);
            if (!existing) {
                dedup.set(key, {
                    routeId: truck.routeId,
                    truckKey: truck.truckKey,
                    departureTime: truck.departureTime,
                    productId: b.productId,
                    accountingId: b.accountingId,
                    productName: b.productName,
                    stage: b.stage,
                    stageLabel: b.stageLabel,
                    targetModule: b.targetModule || mapStageToTargetModule(b.stage),
                    targetUserId: b.targetUserId ?? null,
                    severity,
                    pendingQty: b.pendingQty,
                    unit: b.unit,
                    responsible: b.responsible,
                    tMin: Math.round(tMin),
                    effectiveSlackMin: Math.round(effectiveSlackMin),
                });
            } else {
                existing.pendingQty = Number((existing.pendingQty + b.pendingQty).toFixed(2));
                if (severity === 'red') existing.severity = 'red';
            }
        }
    }

    return Array.from(dedup.values());
}
