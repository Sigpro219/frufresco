import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';

export interface BiometricRosterItem {
    collaborator_id: string;
    contact_name: string;
    embedding: number[];
}

export interface ShiftScheduleInfo {
    start_time: string;
    end_time: string;
    crosses_midnight: boolean;
}

/**
 * Calcula similitud coseno entre dos vectores biométricos (128, 512 o 1024 dims).
 */
export function cosineSimilarity(a: number[], b: number[]): number {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        const va = Number(a[i]) || 0;
        const vb = Number(b[i]) || 0;
        dot += va * vb;
        normA += va * va;
        normB += vb * vb;
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
}

export function findBestFaceMatch(
    probe: number[],
    roster: BiometricRosterItem[],
    minScore = 0.62
): { collaborator: BiometricRosterItem; score: number } | null {
    let best: BiometricRosterItem | null = null;
    let bestScore = -1;
    for (const item of roster) {
        const score = cosineSimilarity(probe, item.embedding);
        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }
    if (!best || bestScore < minScore) return null;
    return { collaborator: best, score: Number(bestScore.toFixed(4)) };
}

/**
 * Convierte HH:MM(:SS) a minutos desde medianoche.
 */
export function parseTimeToMinutes(timeStr: string): number {
    const [hStr = '0', mStr = '0'] = String(timeStr || '00:00').split(':');
    return (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
}

/**
 * Obtiene la hora en minutos (0..1439) en America/Bogota para un ISO timestamp.
 */
export function getBogotaMinutesOfDay(isoOrDate: string | Date): number {
    const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    if (Number.isNaN(d.getTime())) return 0;
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(d);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return (h === 24 ? 0 : h) * 60 + m;
}

/**
 * Regla oficial de cruce de medianoche (SPEC.md §4 Bloque 3):
 * Si el turno activo tiene `crosses_midnight = true`, las marcaciones entre 00:00 y `end_time + 4h`
 * atribuyen `work_date` al día calendario de inicio del turno (ayer en America/Bogota).
 */
export function resolvePunchWorkDate(
    effectiveAtIso: string,
    shift?: ShiftScheduleInfo | null
): string {
    const bogotaDate = getBogotaDateString(effectiveAtIso);
    if (!shift || !shift.crosses_midnight) return bogotaDate;

    const minsOfDay = getBogotaMinutesOfDay(effectiveAtIso);
    const endMins = parseTimeToMinutes(shift.end_time);
    const cutoffMins = endMins + 240; // end_time + 4 horas

    if (minsOfDay <= cutoffMins) {
        return addBogotaDays(bogotaDate, -1);
    }
    return bogotaDate;
}

/**
 * Evalúa si el desfase de reloj (> 300s) o sincronización tardía (> 15 min) exige `pending_review`.
 */
export function evaluatePunchClockSkew(
    capturedAtClientIso: string,
    receivedAtServerIso: string
): { clockSkewSeconds: number; requiresReview: boolean } {
    const clientMs = new Date(capturedAtClientIso).getTime();
    const serverMs = new Date(receivedAtServerIso).getTime();
    if (Number.isNaN(clientMs) || Number.isNaN(serverMs)) {
        return { clockSkewSeconds: 0, requiresReview: true };
    }
    const diffSeconds = Math.round((clientMs - serverMs) / 1000);
    const absSeconds = Math.abs(diffSeconds);
    // > 300s de skew o sincronización > 15 min (900s) tarde
    const requiresReview = absSeconds > 300;
    return { clockSkewSeconds: diffSeconds, requiresReview };
}

/**
 * Verifica ventana antirrebote en minutos (default 2 min).
 */
export function isWithinDebounceWindow(
    lastEffectiveAtIso: string | null | undefined,
    currentEffectiveAtIso: string,
    debounceMinutes = 2
): boolean {
    if (!lastEffectiveAtIso) return false;
    const prevMs = new Date(lastEffectiveAtIso).getTime();
    const currMs = new Date(currentEffectiveAtIso).getTime();
    if (Number.isNaN(prevMs) || Number.isNaN(currMs)) return false;
    return Math.abs(currMs - prevMs) < debounceMinutes * 60 * 1000;
}

/**
 * Calcula minutos de llegada tarde sobre `clock_in` respecto al inicio del turno.
 */
export function computeLateArrivalMinutes(
    effectiveAtIso: string,
    shift: ShiftScheduleInfo,
    toleranceMinutes = 5
): number {
    const actualMins = getBogotaMinutesOfDay(effectiveAtIso);
    const startMins = parseTimeToMinutes(shift.start_time);
    let delta = actualMins - startMins;
    if (shift.crosses_midnight && actualMins < 360 && startMins > 720) {
        delta = actualMins + 1440 - startMins;
    }
    return delta > toleranceMinutes ? delta : 0;
}
