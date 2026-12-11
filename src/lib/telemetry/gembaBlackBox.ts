import { supabase } from '@/lib/supabase';
import {
    buildTelemetryFingerprint,
    extractTelemetryErrorDetails,
    generateShortTraceCode,
    sanitizeTelemetryPayload,
} from './telemetryUtils';

export type BlackBoxSource = 'global-error' | 'client' | 'api' | 'ops';
export type BlackBoxSeverity = 'fatal' | 'error' | 'warning';

export interface BlackBoxReportInput {
    source?: BlackBoxSource;
    severity?: BlackBoxSeverity;
    module?: string;
    route?: string;
    error: unknown;
    userId?: string | null;
    userRole?: string | null;
    metadata?: Record<string, unknown>;
}

const RECENT_ERRORS = new Map<string, { timestamp: number; traceCode: string }>();
const DEDUP_WINDOW_MS = 60_000;

/**
 * Caja Negra Forense ($0 Supabase native).
 * Registra fallos críticos en `public.system_telemetry_errors` sin bloquear ni lanzar excepciones.
 * Retorna un traceCode corto legible en planta (ej. `GF-8492`).
 */
export function reportErrorToBlackBox(input: BlackBoxReportInput): string {
    const fallbackCode = generateShortTraceCode();
    try {
        const { message, stack } = extractTelemetryErrorDetails(input.error, 'Unknown Error');
        const source = input.source || 'client';
        const route =
            input.route ||
            (typeof window !== 'undefined' ? window.location.pathname + window.location.search : 'server');
        const moduleName = input.module || 'unknown';
        const fingerprint = buildTelemetryFingerprint(source, `${moduleName}|${route}`, message);

        const now = Date.now();
        const lastSeen = RECENT_ERRORS.get(fingerprint);
        if (lastSeen && now - lastSeen.timestamp < DEDUP_WINDOW_MS) {
            return lastSeen.traceCode;
        }

        const traceCode = fallbackCode;
        RECENT_ERRORS.set(fingerprint, { timestamp: now, traceCode });
        if (RECENT_ERRORS.size > 100) {
            const firstKey = RECENT_ERRORS.keys().next().value;
            if (firstKey) RECENT_ERRORS.delete(firstKey);
        }

        const sanitizedMeta = input.metadata
            ? (sanitizeTelemetryPayload(input.metadata) as Record<string, unknown>)
            : {};

        const payload = {
            source,
            severity: input.severity || 'error',
            module: moduleName,
            route: route.slice(0, 300),
            error_message: message.slice(0, 2000),
            error_stack: stack,
            user_id: input.userId || null,
            user_role: input.userRole || null,
            metadata: {
                ...sanitizedMeta,
                traceCode,
                fingerprint,
                userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 240) : undefined,
            },
        };

        console.error('[GembaBlackBox]', {
            traceCode,
            source: payload.source,
            severity: payload.severity,
            module: payload.module,
            route: payload.route,
            error_message: payload.error_message,
        });

        void Promise.resolve(supabase.from('system_telemetry_errors').insert(payload)).catch(() => {
            // Silencioso por contrato: la Caja Negra jamás debe tumbar la app
        });
        return traceCode;
    } catch {
        // Guardrail absoluto anti-crash
        return fallbackCode;
    }
}
