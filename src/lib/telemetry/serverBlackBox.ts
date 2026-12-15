import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase';
import {
    buildTelemetryFingerprint,
    extractTelemetryErrorDetails,
    generateShortTraceCode,
    sanitizeTelemetryPayload,
} from './telemetryUtils';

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

const RECENT_SERVER_ERRORS = new Map<string, { timestamp: number; traceCode: string }>();
const DEDUP_WINDOW_MS = 15_000;

export interface ParsedSentryDsn {
    envelopeUrl: string;
    dsn: string;
    publicKey: string;
    projectId: string;
}

/**
 * Parsea un SENTRY_DSN estándar (`https://<key>@<host>/<projectId>`) sin dependencias externas.
 */
export function parseSentryDsn(rawDsn?: string | null): ParsedSentryDsn | null {
    const trimmed = String(rawDsn || '').trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
        const publicKey = parsed.username;
        const cleanSegments = parsed.pathname.split('/').filter(Boolean);
        if (!publicKey || cleanSegments.length === 0) return null;

        const projectId = cleanSegments[cleanSegments.length - 1];
        const prefixPath = cleanSegments.slice(0, -1).join('/');
        const basePrefix = prefixPath ? `/${prefixPath}` : '';
        const envelopeUrl = `${parsed.protocol}//${parsed.host}${basePrefix}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7`;

        return {
            envelopeUrl,
            dsn: trimmed,
            publicKey,
            projectId,
        };
    } catch {
        return null;
    }
}

/**
 * Construye un Sentry Envelope NDJSON de 3 líneas listo para ingestión HTTP nativa.
 */
export function buildSentryEnvelope(
    dsnInfo: ParsedSentryDsn,
    input: {
        traceCode: string;
        fingerprint: string;
        severity: ServerBlackBoxSeverity;
        source: ServerBlackBoxSource;
        module: string;
        route: string;
        message: string;
        stack?: string | null;
        userId?: string | null;
        userRole?: string | null;
        metadata?: Record<string, unknown>;
    }
): string {
    const eventId = randomUUID().replace(/-/g, '');
    const sentAt = new Date().toISOString();
    const sentryLevel = input.severity === 'warning' ? 'warning' : input.severity === 'fatal' ? 'fatal' : 'error';

    const envelopeHeader = JSON.stringify({
        event_id: eventId,
        sent_at: sentAt,
        dsn: dsnInfo.dsn,
    });

    const itemHeader = JSON.stringify({
        type: 'event',
    });

    const eventPayload = JSON.stringify({
        event_id: eventId,
        timestamp: sentAt,
        platform: 'node',
        level: sentryLevel,
        logger: 'frufresco.blackbox',
        environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'production',
        message: `[${input.traceCode}] ${input.message}`,
        fingerprint: [input.fingerprint],
        tags: {
            traceCode: input.traceCode,
            source: input.source,
            module: input.module,
            route: input.route,
            userRole: input.userRole || 'unknown',
        },
        user: input.userId ? { id: input.userId } : undefined,
        extra: {
            stack: input.stack || undefined,
            ...(input.metadata || {}),
        },
    });

    return `${envelopeHeader}\n${itemHeader}\n${eventPayload}`;
}

async function forwardToSentryIfConfigured(input: {
    traceCode: string;
    fingerprint: string;
    severity: ServerBlackBoxSeverity;
    source: ServerBlackBoxSource;
    module: string;
    route: string;
    message: string;
    stack?: string | null;
    userId?: string | null;
    userRole?: string | null;
    metadata?: Record<string, unknown>;
}): Promise<void> {
    const dsnInfo = parseSentryDsn(process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN);
    if (!dsnInfo) return;
    try {
        const body = buildSentryEnvelope(dsnInfo, input);
        await fetch(dsnInfo.envelopeUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-sentry-envelope',
            },
            body,
            signal: AbortSignal.timeout(2500),
        });
    } catch {
        // Silencioso por contrato: el envío a Sentry jamás puede bloquear o tumbar la API
    }
}

/**
 * Caja Negra Forense Server-Side ($0 Supabase native).
 * Registra fallos críticos de APIs en `public.system_telemetry_errors` sin lanzar excepciones.
 * Retorna un traceCode corto legible en planta (ej. `GF-8492`).
 */
export async function reportServerErrorToBlackBox(input: ServerBlackBoxReportInput): Promise<string> {
    const fallbackCode = generateShortTraceCode();
    try {
        const { message, stack } = extractTelemetryErrorDetails(input.error, 'Unknown Server Error');
        const source = input.source || 'api';
        const route = input.route || 'server';
        const moduleName = input.module || 'unknown';
        const fingerprint = buildTelemetryFingerprint(source, `${moduleName}|${route}`, message);

        const now = Date.now();
        const lastSeen = RECENT_SERVER_ERRORS.get(fingerprint);
        if (lastSeen && now - lastSeen.timestamp < DEDUP_WINDOW_MS) {
            return lastSeen.traceCode;
        }

        const traceCode = fallbackCode;
        RECENT_SERVER_ERRORS.set(fingerprint, { timestamp: now, traceCode });
        if (RECENT_SERVER_ERRORS.size > 100) {
            const firstKey = RECENT_SERVER_ERRORS.keys().next().value;
            if (firstKey) RECENT_SERVER_ERRORS.delete(firstKey);
        }

        const sanitizedMeta = input.metadata
            ? (sanitizeTelemetryPayload(input.metadata) as Record<string, unknown>)
            : {};

        const admin = createAdminClient();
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
            },
        };

        console.error('[GembaServerBlackBox]', {
            traceCode,
            source: payload.source,
            severity: payload.severity,
            module: payload.module,
            route: payload.route,
            error_message: payload.error_message,
        });

        await admin.from('system_telemetry_errors').insert(payload);
        await forwardToSentryIfConfigured({
            traceCode,
            fingerprint,
            severity: payload.severity,
            source: payload.source,
            module: payload.module,
            route: payload.route,
            message: payload.error_message,
            stack: payload.error_stack,
            userId: payload.user_id,
            userRole: payload.user_role,
            metadata: sanitizedMeta,
        });
        return traceCode;
    } catch {
        // Silencioso por contrato: la Caja Negra jamás debe tumbar una respuesta HTTP
        return fallbackCode;
    }
}

/**
 * Wrapper estándar para bloques catch de endpoints Next.js (/api/ops/*).
 */
export async function captureApiFailure(
    err: unknown,
    route: string,
    context?: {
        module?: string;
        source?: ServerBlackBoxSource;
        userId?: string | null;
        userRole?: string | null;
        payload?: unknown;
    }
) {
    const traceCode = await reportServerErrorToBlackBox({
        source: context?.source || 'ops',
        severity: 'error',
        module: context?.module || route,
        route,
        error: err,
        userId: context?.userId,
        userRole: context?.userRole,
        metadata: context?.payload ? { payload: context.payload } : undefined,
    });

    const { message } = extractTelemetryErrorDetails(err, 'Ocurrió un fallo inesperado procesando la operación.');
    return NextResponse.json(
        {
            error: message,
            traceCode,
        },
        { status: 500 }
    );
}
