const SENSITIVE_KEY_REGEX = /password|pass|token|secret|apikey|api_key|authorization|cookie|imagebase64|filebase64|service_role/i;
const TRACE_CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Recursively masks sensitive keys and truncates oversized strings before persisting telemetry.
 */
export function sanitizeTelemetryPayload(input: unknown, depth = 0): unknown {
    if (depth > 3 || input === null || input === undefined) return input;
    if (typeof input === 'string') {
        return input.length > 400
            ? `${input.slice(0, 400)}...[TRUNCATED_${input.length}_CHARS]`
            : input;
    }
    if (Array.isArray(input)) {
        return input.slice(0, 10).map((item) => sanitizeTelemetryPayload(item, depth + 1));
    }
    if (typeof input === 'object') {
        const clean: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
            clean[key] = SENSITIVE_KEY_REGEX.test(key)
                ? '[REDACTED_SECRET]'
                : sanitizeTelemetryPayload(value, depth + 1);
        }
        return clean;
    }
    return input;
}

/**
 * Generates a short operator-friendly reference code (e.g. GF-8492) without 0/O or 1/I.
 */
export function generateShortTraceCode(): string {
    let code = 'GF-';
    for (let i = 0; i < 4; i++) {
        code += TRACE_CODE_CHARS.charAt(Math.floor(Math.random() * TRACE_CODE_CHARS.length));
    }
    return code;
}

/**
 * Extracts normalized error message and truncated stack trace from unknown thrown values.
 */
export function extractTelemetryErrorDetails(
    error: unknown,
    fallbackMessage = 'Unknown Error'
): { message: string; stack: string | null } {
    if (error instanceof Error) {
        return {
            message: error.message || error.name || fallbackMessage,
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
        message: String(error || fallbackMessage).slice(0, 1000),
        stack: null,
    };
}

/**
 * Builds a deterministic fingerprint for deduplicating repeated incidents.
 */
export function buildTelemetryFingerprint(
    source: string,
    routeOrModule: string,
    message: string
): string {
    return `${source}:${routeOrModule}:${message.slice(0, 80)}`;
}
