import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';

export const DEFAULT_FACE_MATCH_MIN_SCORE = 0.72;
export const DEFAULT_FACE_MATCH_MIN_MARGIN = 0.08;
export const DEFAULT_FACE_MIN_LIVENESS = 0.45;

export interface BiometricRosterItem {
    collaborator_id: string;
    contact_name: string;
    embedding: number[];
    model_version?: string;
}

export type FaceMatchOutcome =
    | { status: 'matched'; collaborator: BiometricRosterItem; score: number; secondBestScore: number | null; margin: number | null }
    | { status: 'ambiguous'; topCollaborator: BiometricRosterItem; score: number; secondBestScore: number; margin: number }
    | { status: 'no_match'; bestScore: number };

export interface ShiftScheduleInfo {
    start_time: string;
    end_time: string;
    crosses_midnight: boolean;
}

/**
 * Extrae y valida un vector facial (Array o Float32Array) de 128/512/1024 dims con norma > 0.
 */
export function extractValidEmbedding(raw: unknown): number[] | null {
    if (!raw) return null;
    let arr: number[] | null = null;
    if (Array.isArray(raw)) {
        if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
        arr = raw;
    } else if (ArrayBuffer.isView(raw)) {
        arr = Array.from(raw as unknown as ArrayLike<number>, (v) => Number(v));
    }
    if (!arr || ![128, 512, 1024].includes(arr.length)) return null;
    let normSq = 0;
    for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (!Number.isFinite(v)) return null;
        normSq += v * v;
    }
    return normSq > 0 ? arr : null;
}

/**
 * Evalúa puntajes anti-suplantación (real/live) en modo fail-closed.
 */
export function evaluateLivenessScores(
    real: unknown,
    live: unknown,
    minScore = DEFAULT_FACE_MIN_LIVENESS
): { ok: boolean; score: number } {
    if (typeof real !== 'number' || !Number.isFinite(real) || typeof live !== 'number' || !Number.isFinite(live)) {
        return { ok: false, score: 0 };
    }
    const minVal = Math.min(real, live);
    return {
        ok: real >= minScore && live >= minScore,
        score: Number(minVal.toFixed(4)),
    };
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

/**
 * Evalúa similitud coseno contra el roster aplicando umbral mínimo y margen anti-confusión (#1 vs #2).
 */
export function evaluateFaceMatch(
    probe: number[],
    roster: BiometricRosterItem[],
    minScore = DEFAULT_FACE_MATCH_MIN_SCORE,
    minMargin = DEFAULT_FACE_MATCH_MIN_MARGIN
): FaceMatchOutcome {
    if (
        !Array.isArray(roster) ||
        roster.length === 0 ||
        !Array.isArray(probe) ||
        !probe.some((v) => Number.isFinite(v) && Math.abs(v) > 0)
    ) {
        return { status: 'no_match', bestScore: 0 };
    }
    let best: BiometricRosterItem | null = null;
    let bestScore = -Infinity;
    let secondBestScore = -Infinity;
    let hasSecond = false;

    for (const item of roster) {
        const score = cosineSimilarity(probe, item.embedding);
        if (score > bestScore) {
            if (best) {
                secondBestScore = bestScore;
                hasSecond = true;
            }
            bestScore = score;
            best = item;
        } else if (score > secondBestScore) {
            secondBestScore = score;
            hasSecond = true;
        }
    }

    const bestRounded = best ? Number(bestScore.toFixed(4)) : 0;
    if (!best || bestRounded < minScore) {
        return { status: 'no_match', bestScore: bestRounded };
    }
    const secondRounded = hasSecond ? Number(secondBestScore.toFixed(4)) : null;
    const marginRounded = hasSecond ? Number((bestScore - secondBestScore).toFixed(4)) : null;

    if (hasSecond && marginRounded !== null && marginRounded < minMargin) {
        return {
            status: 'ambiguous',
            topCollaborator: best,
            score: bestRounded,
            secondBestScore: secondRounded!,
            margin: marginRounded,
        };
    }
    return {
        status: 'matched',
        collaborator: best,
        score: bestRounded,
        secondBestScore: secondRounded,
        margin: marginRounded,
    };
}

export function findBestFaceMatch(
    probe: number[],
    roster: BiometricRosterItem[],
    minScore = DEFAULT_FACE_MATCH_MIN_SCORE,
    minMargin = DEFAULT_FACE_MATCH_MIN_MARGIN
): { collaborator: BiometricRosterItem; score: number } | null {
    const out = evaluateFaceMatch(probe, roster, minScore, minMargin);
    return out.status === 'matched' ? { collaborator: out.collaborator, score: out.score } : null;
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

export type BiometricPunchType = 'clock_in' | 'lunch_out' | 'lunch_in' | 'clock_out' | 'break_out' | 'break_in';

export interface DayPunchSnapshot {
    id?: string;
    punch_type: BiometricPunchType;
    effective_at: string;
    received_at_server?: string | null;
    verification_status?: string | null;
}

export interface PunchTransitionResult {
    ok: boolean;
    code?: 'INVALID_PUNCH_SEQUENCE';
    allowedNext: BiometricPunchType[];
    error?: string;
}

/**
 * Preserva `capturedAtClientIso` para sincronización offline hasta 48h atrás
 * (marcando `requiresReview = true` si |skew| > 300s) para no romper orden ni antirrebote.
 */
export function resolveEffectivePunchAt(
    capturedAtClientIso: string,
    receivedAtServerIso: string
): { effectiveAtIso: string; clockSkewSeconds: number; requiresReview: boolean } {
    const { clockSkewSeconds, requiresReview } = evaluatePunchClockSkew(capturedAtClientIso, receivedAtServerIso);
    const clientMs = Date.parse(capturedAtClientIso);
    const withinOfflineTolerance = !Number.isNaN(clientMs) && clockSkewSeconds >= -172800 && clockSkewSeconds <= 300;
    return {
        effectiveAtIso: withinOfflineTolerance ? capturedAtClientIso : receivedAtServerIso,
        clockSkewSeconds,
        requiresReview: withinOfflineTolerance ? requiresReview : true,
    };
}

function formatBogotaClockLabel(iso: string): string {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return 'hora no disponible';
    return new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    }).format(new Date(ms));
}

function safeTimestampForSort(iso: string | null | undefined, fallback: number): number {
    if (!iso) return fallback;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? fallback : ms;
}

/**
 * Máquina de estados Poka-Yoke para secuencia de marcaciones por `work_date`.
 * Ignora `rejected`; `pending_review` sí mantiene el estado operativo en planta.
 */
export function evaluatePunchSequenceTransition(
    dayPunches: DayPunchSnapshot[],
    nextPunchType: BiometricPunchType
): PunchTransitionResult {
    const valid = (dayPunches || [])
        .filter((p) => p && p.verification_status !== 'rejected')
        .slice()
        .sort((a, b) => {
            const diffEff = safeTimestampForSort(a.effective_at, Number.MAX_SAFE_INTEGER)
                - safeTimestampForSort(b.effective_at, Number.MAX_SAFE_INTEGER);
            if (diffEff !== 0) return diffEff;
            const diffSrv = safeTimestampForSort(a.received_at_server, 0)
                - safeTimestampForSort(b.received_at_server, 0);
            if (diffSrv !== 0) return diffSrv;
            return (a.id || '').localeCompare(b.id || '');
        });

    if (valid.length === 0) {
        if (nextPunchType === 'clock_in') return { ok: true, allowedNext: ['clock_in'] };
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext: ['clock_in'],
            error: 'Primero debes registrar tu Entrada del turno.',
        };
    }

    let lunchOpen = false;
    let completedLunches = 0;
    for (const p of valid) {
        if (p.punch_type === 'lunch_out') lunchOpen = true;
        else if (p.punch_type === 'lunch_in' && lunchOpen) {
            lunchOpen = false;
            completedLunches += 1;
        }
    }
    const hasCompletedLunch = completedLunches >= 1;
    const lastPunch = valid[valid.length - 1];
    const lastTime = formatBogotaClockLabel(lastPunch.effective_at);

    if (lastPunch.punch_type === 'clock_out') {
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext: [],
            error: `Este turno ya se cerró con Salida a las ${lastTime}. Si requiere un reingreso excepcional, solicítelo a Talento Humano.`,
        };
    }

    if (lastPunch.punch_type === 'lunch_out') {
        if (nextPunchType === 'lunch_in') return { ok: true, allowedNext: ['lunch_in'] };
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext: ['lunch_in'],
            error: `Tiene una Salida a Almuerzo abierta desde las ${lastTime}. Marque Ent. Almuerzo.`,
        };
    }

    if (lastPunch.punch_type === 'break_out') {
        if (nextPunchType === 'break_in') return { ok: true, allowedNext: ['break_in'] };
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext: ['break_in'],
            error: `Tiene una Salida a Descanso abierta desde las ${lastTime}. Marque Ent. Descanso.`,
        };
    }

    const allowedNext: BiometricPunchType[] = hasCompletedLunch
        ? ['break_out', 'clock_out']
        : ['lunch_out', 'break_out', 'clock_out'];

    if (allowedNext.includes(nextPunchType)) {
        return { ok: true, allowedNext };
    }

    if (nextPunchType === 'clock_in') {
        const optionsLabel = hasCompletedLunch ? 'Sal. Descanso o Salida' : 'Sal. Almuerzo, Sal. Descanso o Salida';
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext,
            error: `Ya registró Entrada en este turno (${lastTime}). Seleccione ${optionsLabel}.`,
        };
    }

    if (nextPunchType === 'lunch_out' && hasCompletedLunch) {
        return {
            ok: false,
            code: 'INVALID_PUNCH_SEQUENCE',
            allowedNext,
            error: 'Ya registró su almuerzo en este turno. Seleccione Sal. Descanso o Salida.',
        };
    }

    return {
        ok: false,
        code: 'INVALID_PUNCH_SEQUENCE',
        allowedNext,
        error: `No tiene una salida a ${nextPunchType === 'lunch_in' ? 'almuerzo' : 'descanso'} abierta.`,
    };
}
