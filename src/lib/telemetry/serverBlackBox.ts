import { createAdminClient } from '@/lib/supabase';

export type ServerBlackBoxSource = 'api' | 'ops';
export type ServerBlackBoxSeverity = 'fatal' | 'error' | 'warning';

export interface ServerBlackBoxReportInput {
    source?: ServerBlackBoxSource;
    severity?: ServerBlackBoxSeverity;
    module: string;
    route: string;
    error: unknown;
    userId?: string | null;
    userRole?: string | null;
    metadata?: Record<string, unknown>;
}

const RECENT_SERVER_ERRORS = new Map<string, number>();
const DEDUP_WINDOW_MS = 15_000;

function extractServerErrorDetails(error: unknown): { message: string; stack: string | null } {
    if (error instanceof Error) {
        return {
            message: error.message || error.name || 'Unknown Server Error',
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
        message: String(error || 'Unknown Server Error').slice(0, 1000),
        stack: null,
    };
}

/**
 * Caja Negra Forense Server-Side ($0 Supabase native).
 * Registra fallos críticos de APIs en `public.system_telemetry_errors` sin lanzar excepciones.
 */
export async function reportServerErrorToBlackBox(input: ServerBlackBoxReportInput): Promise<void> {
    try {
        const { message, stack } = extractServerErrorDetails(input.error);
        const route = input.route || 'server';
        const moduleName = input.module || 'unknown';
        const dedupKey = `${moduleName}|${route}|${message.slice(0, 160)}`;

        const now = Date.now();
        const lastSeen = RECENT_SERVER_ERRORS.get(dedupKey);
        if (lastSeen && now - lastSeen < DEDUP_WINDOW_MS) {
            return;
        }
        RECENT_SERVER_ERRORS.set(dedupKey, now);
        if (RECENT_SERVER_ERRORS.size > 100) {
            const firstKey = RECENT_SERVER_ERRORS.keys().next().value;
            if (firstKey) RECENT_SERVER_ERRORS.delete(firstKey);
        }

        const admin = createAdminClient();
        const payload = {
            source: input.source || 'api',
            severity: input.severity || 'error',
            module: moduleName,
            route: route.slice(0, 300),
            error_message: message.slice(0, 2000),
            error_stack: stack,
            user_id: input.userId || null,
            user_role: input.userRole || null,
            metadata: input.metadata || {},
        };

        console.error('[GembaServerBlackBox]', {
            source: payload.source,
            severity: payload.severity,
            module: payload.module,
            route: payload.route,
            error_message: payload.error_message,
        });

        await admin.from('system_telemetry_errors').insert(payload);
    } catch {
        // Silencioso por contrato: la Caja Negra jamás debe tumbar una respuesta HTTP
    }
}
