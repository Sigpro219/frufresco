import { supabase } from '@/lib/supabase';

export interface ClientAuditEventInput {
    action: string;
    module: string;
    details?: Record<string, any>;
}

/**
 * Sends a single audit event through POST /api/audit/log using the active Supabase Bearer token.
 * Non-blocking: logs a warning on failure so business operations never crash if audit fails.
 */
export async function logAuditEventClient(event: ClientAuditEventInput): Promise<boolean> {
    return logAuditBatchClient([event]);
}

/**
 * Sends a batch of audit events through POST /api/audit/log using the active Supabase Bearer token.
 */
export async function logAuditBatchClient(events: ClientAuditEventInput[]): Promise<boolean> {
    if (!Array.isArray(events) || events.length === 0) return true;
    try {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if (!accessToken) {
            console.warn('[auditClient] No active session token; audit event skipped');
            return false;
        }

        const payload = events.length === 1 ? events[0] : { events };
        const res = await fetch('/api/audit/log', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
        });

        if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            console.warn('[auditClient] Audit log rejected:', res.status, errBody?.error || '');
            return false;
        }
        return true;
    } catch (err) {
        console.warn('[auditClient] Failed to send audit log:', err);
        return false;
    }
}
