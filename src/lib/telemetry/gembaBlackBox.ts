import { supabase } from '@/lib/supabase';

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

const RECENT_ERRORS = new Map<string, number>();
const DEDUP_WINDOW_MS = 15_000;

function extractErrorDetails(error: unknown): { message: string; stack: string | null } {
    if (error instanceof Error) {
        return {
            message: error.message || error.name || 'Unknown Error',
            stack: error.stack ? error.stack.slice(0, 4000) : null,
        };
    }
    if (typeof error === 'object' && error !== null) {
        const record = error as Record<string, unknown>;
        const msg =
            (typeof record.message === 'string' && record.message) ||
            (typeof record.error_description === 'string' && record.error_description) ||
            JSON.stringify(record).slice(0, 1000);
        return {
            message: msg,
            stack: typeof record.stack === 'string' ? record.stack.slice(0, 4000) : null,
        };
    }
    return {
        message: String(error || 'Unknown Error').slice(0, 1000),
        stack: null,
    };
}

/**
 * Caja Negra Forense ($0 Supabase native).
 * Registra fallos críticos en `public.system_telemetry_errors` sin bloquear ni lanzar excepciones.
 */
export function reportErrorToBlackBox(input: BlackBoxReportInput): void {
    try {
        const { message, stack } = extractErrorDetails(input.error);
        const route =
            input.route ||
            (typeof window !== 'undefined' ? window.location.pathname + window.location.search : 'server');
        const moduleName = input.module || 'unknown';
        const dedupKey = `${moduleName}|${route}|${message.slice(0, 160)}`;

        const now = Date.now();
        const lastSeen = RECENT_ERRORS.get(dedupKey);
        if (lastSeen && now - lastSeen < DEDUP_WINDOW_MS) {
            return;
        }
        RECENT_ERRORS.set(dedupKey, now);
        if (RECENT_ERRORS.size > 100) {
            const firstKey = RECENT_ERRORS.keys().next().value;
            if (firstKey) RECENT_ERRORS.delete(firstKey);
        }

        const payload = {
            source: input.source || 'client',
            severity: input.severity || 'error',
            module: moduleName,
            route: route.slice(0, 300),
            error_message: message.slice(0, 2000),
            error_stack: stack,
            user_id: input.userId || null,
            user_role: input.userRole || null,
            metadata: {
                ...(input.metadata || {}),
                userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 240) : undefined,
            },
        };

        console.error('[GembaBlackBox]', {
            source: payload.source,
            severity: payload.severity,
            module: payload.module,
            route: payload.route,
            error_message: payload.error_message,
        });

        void Promise.resolve(supabase.from('system_telemetry_errors').insert(payload)).catch(() => {
            // Silencioso por contrato: la Caja Negra jamás debe tumbar la app
        });
    } catch {
        // Guardrail absoluto anti-crash
    }
}
