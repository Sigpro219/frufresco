import crypto from 'node:crypto';

export interface AttachmentFingerprint {
    name: string;
    sizeBytes: number;
    sha256: string | null;
}

export interface DraftCandidateRecord {
    id?: string | null;
    source_email?: string | null;
    email_subject?: string | null;
    email_body?: string | null;
    status?: string | null;
    created_at?: string | null;
    extracted_items?: any;
}

export interface IncomingEmailDedupInput {
    messageId?: string | null;
    hostingerUid?: number | string | null;
    hostingerAccount?: string | null;
    uidValidity?: number | string | null;
    senderEmail?: string | null;
    rawFrom?: string | null;
    forwardedOriginalEmail?: string | null;
    isCorporateSenderUnforwarded?: boolean;
    cleanSubject?: string | null;
    plainText?: string | null;
    attachments?: AttachmentFingerprint[];
    nowMs?: number;
}

export const RAW_WEBHOOK_ELIGIBLE_MAX_AGE_MS = 210_000;
export const WATCHDOG_GRACE_MS = 300_000;
export const MESSAGE_ID_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CONTENT_WINDOW_MS = 15 * 60 * 1000;

export function extractBareEmailAddress(raw: string | null | undefined): string {
    const s = String(raw || '').trim();
    if (!s) return '';
    const angle = s.match(/<([^>]+)>/);
    return (angle ? angle[1] : s).trim().toLowerCase();
}

export function normalizeMessageId(raw: string | null | undefined): string | null {
    const s = String(raw || '').trim().toLowerCase();
    return s.length > 0 ? s : null;
}

export function normalizeDedupSubject(raw: string | null | undefined): string {
    return String(raw || '')
        .replace(/^\[RAW_WEBHOOK\]\s*/i, '')
        .replace(/^\[EML-[A-Z0-9]+\]\s*/i, '')
        .replace(/^\[Adjunto\s+\d+\/\d+\]\s*/i, '')
        .replace(/^\[Pedido\s+\d+\/\d+\]\s*/i, '')
        .replace(/^\[REVISIÓN CENTINELA PENDIENTE\]\s*/i, '')
        .replace(/^\[DELTA DETECTADO POR CENTINELA\]\s*/i, '')
        .replace(/^(?:RV|RE|VS|Fwd|FW):\s*/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/**
 * Strips the debug attachment footer appended by `email-ingest/route.ts` before comparing
 * draft bodies so PDF/Excel emails with short/empty text bodies compare apples-to-apples.
 */
export function stripDebugAttachmentFooter(body: string | null | undefined): string {
    return String(body || '')
        .replace(/\r?\n\s*\r?\n?\[DEBUG\]\s*Attachments info:\s*[\s\S]*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function computeAttachmentFingerprint(att: {
    filename?: string | null;
    file_name?: string | null;
    name?: string | null;
    content?: string | null;
    sizeBytes?: number | null;
    sha256?: string | null;
}): AttachmentFingerprint | null {
    const name = String(att.filename || att.file_name || att.name || '').toLowerCase().trim();
    if (!name) return null;

    if (typeof att.sha256 === 'string' && att.sha256.trim().length > 0 && typeof att.sizeBytes === 'number' && att.sizeBytes > 0) {
        return { name, sizeBytes: att.sizeBytes, sha256: att.sha256.trim().toLowerCase() };
    }

    if (typeof att.content === 'string' && att.content.length > 0) {
        const buf = Buffer.from(att.content, 'base64');
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        return { name, sizeBytes: buf.length, sha256 };
    }

    return {
        name,
        sizeBytes: typeof att.sizeBytes === 'number' && att.sizeBytes > 0 ? att.sizeBytes : 0,
        sha256: typeof att.sha256 === 'string' && att.sha256.trim().length > 0 ? att.sha256.trim().toLowerCase() : null,
    };
}

export function extractDraftIdentifiers(draft: DraftCandidateRecord): {
    messageId: string | null;
    hostingerUid: number | null;
    hostingerAccount: string | null;
    uidValidity: number | null;
    isWatchdogAlert: boolean;
    hasError: boolean;
    isRawInFlight: boolean;
    hasPayloadContent: boolean;
    attachments: AttachmentFingerprint[];
} {
    const ex = draft.extracted_items;
    if (Array.isArray(ex)) {
        const meta = ex.find((x: any) => x && x.isMetadata) || null;
        const nonMetaItems = ex.filter((x: any) => x && !x.isMetadata);
        const atts: AttachmentFingerprint[] = [];
        if (meta && Array.isArray(meta.attachments)) {
            for (const a of meta.attachments) {
                const fp = computeAttachmentFingerprint({
                    name: a?.name || a?.filename,
                    sizeBytes: typeof a?.sizeBytes === 'number' ? a.sizeBytes : null,
                    sha256: typeof a?.sha256 === 'string' ? a.sha256 : null,
                });
                if (fp) atts.push(fp);
            }
        }
        const hasValidAttUrl = Boolean(meta?.attachmentUrl || (meta?.attachments && meta.attachments.some((a: any) => Boolean(a?.url))));
        const parsedUid = meta?.hostingerUid !== undefined && meta?.hostingerUid !== null ? Number(meta.hostingerUid) : NaN;
        const parsedValidity = meta?.uidValidity !== undefined && meta?.uidValidity !== null ? Number(meta.uidValidity) : NaN;

        return {
            messageId: normalizeMessageId(meta?.messageId),
            hostingerUid: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
            hostingerAccount: meta?.hostingerAccount ? String(meta.hostingerAccount).trim().toLowerCase() : null,
            uidValidity: Number.isFinite(parsedValidity) && parsedValidity > 0 ? parsedValidity : null,
            isWatchdogAlert: meta?.isWatchdogAlert === true,
            hasError: Boolean(meta?.error),
            isRawInFlight: false,
            hasPayloadContent: nonMetaItems.length > 0 || hasValidAttUrl,
            attachments: atts,
        };
    }

    const obj = ex && typeof ex === 'object' ? ex : null;
    const dbg = obj?.debug_payload || null;
    const headers = dbg?.headers || {};
    const envelope = dbg?.envelope || {};
    const rawMsgId = obj?.messageId || headers['message-id'] || headers['Message-ID'] || envelope?.id || null;
    const rawUid = obj?.hostingerUid ?? dbg?.hostingerUid ?? null;
    const parsedUid = rawUid !== null && rawUid !== undefined ? Number(rawUid) : NaN;
    const rawValidity = obj?.uidValidity ?? dbg?.uidValidity ?? null;
    const parsedValidity = rawValidity !== null && rawValidity !== undefined ? Number(rawValidity) : NaN;

    const atts: AttachmentFingerprint[] = [];
    if (dbg?.attachments && Array.isArray(dbg.attachments)) {
        for (const a of dbg.attachments) {
            const fp = computeAttachmentFingerprint({
                filename: a?.filename,
                file_name: a?.file_name,
                content: typeof a?.content === 'string' ? a.content : null,
                sizeBytes: typeof a?.sizeBytes === 'number' ? a.sizeBytes : null,
                sha256: typeof a?.sha256 === 'string' ? a.sha256 : null,
            });
            if (fp) atts.push(fp);
        }
    }

    const isRawInFlight = Boolean(dbg) || String(draft.email_subject || '').startsWith('[RAW_WEBHOOK]');

    return {
        messageId: normalizeMessageId(rawMsgId),
        hostingerUid: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
        hostingerAccount: (obj?.hostingerAccount || dbg?.hostingerAccount)
            ? String(obj?.hostingerAccount || dbg?.hostingerAccount).trim().toLowerCase()
            : null,
        uidValidity: Number.isFinite(parsedValidity) && parsedValidity > 0 ? parsedValidity : null,
        isWatchdogAlert: obj?.isWatchdogAlert === true,
        hasError: Boolean(obj?.error),
        isRawInFlight,
        hasPayloadContent: false,
        attachments: atts,
    };
}

/**
 * Zero-Loss eligibility filter: ONLY healthy pending/approved drafts (with real content OR
 * a fresh in-flight `[RAW_WEBHOOK]` < 210s old) can absorb an incoming email as a duplicate.
 * Rejected, errored, watchdog alerts, stale placeholders, and empty drafts ALWAYS fail-open.
 */
export function isEligibleDuplicateCandidate(draft: DraftCandidateRecord, nowMs: number = Date.now()): boolean {
    const status = String(draft.status || '').toLowerCase();
    if (status !== 'pending' && status !== 'approved') return false;

    const info = extractDraftIdentifiers(draft);
    if (info.isWatchdogAlert || info.hasError) return false;

    if (info.isRawInFlight) {
        const createdMs = draft.created_at ? Date.parse(draft.created_at) : NaN;
        if (!Number.isFinite(createdMs)) return false;
        return (nowMs - createdMs) >= 0 && (nowMs - createdMs) < RAW_WEBHOOK_ELIGIBLE_MAX_AGE_MS;
    }

    return info.hasPayloadContent;
}

/**
 * Pure Fail-Open deduplication check shared by both 15m and 5m gates.
 * - Never matches `size === 0` as a wildcard.
 * - Never matches `hostingerUid` without matching non-null `hostingerAccount` + `uidValidity`.
 * - Never runs filename/body heuristics for unforwarded corporate senders.
 */
export function isDuplicateEmailDraft(
    incoming: IncomingEmailDedupInput,
    candidate: DraftCandidateRecord
): { matched: boolean; reason: string | null } {
    const nowMs = incoming.nowMs ?? Date.now();
    if (!isEligibleDuplicateCandidate(candidate, nowMs)) {
        return { matched: false, reason: null };
    }

    const createdMs = candidate.created_at ? Date.parse(candidate.created_at) : NaN;
    if (!Number.isFinite(createdMs)) {
        return { matched: false, reason: null };
    }
    const ageMs = nowMs - createdMs;
    if (ageMs < 0 || ageMs > MESSAGE_ID_WINDOW_MS) {
        return { matched: false, reason: null };
    }

    const candInfo = extractDraftIdentifiers(candidate);
    const inMsgId = normalizeMessageId(incoming.messageId);
    const inUid = incoming.hostingerUid !== null && incoming.hostingerUid !== undefined ? Number(incoming.hostingerUid) : NaN;
    const inAccount = incoming.hostingerAccount ? String(incoming.hostingerAccount).trim().toLowerCase() : null;
    const inValidity = incoming.uidValidity !== null && incoming.uidValidity !== undefined ? Number(incoming.uidValidity) : NaN;

    // 1. Exact Message-ID within 24h against a healthy draft
    if (inMsgId && candInfo.messageId && inMsgId === candInfo.messageId) {
        return { matched: true, reason: 'EXACT_MESSAGE_ID_24H' };
    }

    // 2. Exact Hostinger UID within 24h ONLY when account + uidValidity both exist and match
    if (
        Number.isFinite(inUid) && inUid > 0 &&
        candInfo.hostingerUid !== null && candInfo.hostingerUid === inUid &&
        inAccount && candInfo.hostingerAccount && inAccount === candInfo.hostingerAccount &&
        Number.isFinite(inValidity) && inValidity > 0 &&
        candInfo.uidValidity !== null && candInfo.uidValidity === inValidity
    ) {
        return { matched: true, reason: 'EXACT_HOSTINGER_UID_VALIDITY_24H' };
    }

    // 3. Content/attachment heuristics ONLY within 15m
    if (ageMs > CONTENT_WINDOW_MS) {
        return { matched: false, reason: null };
    }

    const inAtts = incoming.attachments || [];
    const candAtts = candInfo.attachments || [];
    const prevBody300 = stripDebugAttachmentFooter(candidate.email_body || candidate.extracted_items?.debug_payload?.plain).slice(0, 300);
    const currBody300 = stripDebugAttachmentFooter(incoming.plainText).slice(0, 300);
    const sameBody300 = prevBody300 === currBody300;

    const inSender = extractBareEmailAddress(incoming.senderEmail);
    const inRawFrom = extractBareEmailAddress(incoming.rawFrom);
    const inFwd = extractBareEmailAddress(incoming.forwardedOriginalEmail);
    const candSender = extractBareEmailAddress(candidate.source_email);
    const sameSender = Boolean(candSender) && (
        (inSender && candSender === inSender) ||
        (inRawFrom && candSender === inRawFrom) ||
        (inFwd && candSender === inFwd)
    );
    if (!sameSender) {
        return { matched: false, reason: null };
    }

    // 3a. Attachment SHA-256 + real decoded sizeBytes match (ZERO wildcard on missing/0 size or sha256, requires sameSender)
    if (inAtts.length > 0 && candAtts.length > 0) {
        const allIncomingVerified = inAtts.every(a => Boolean(a.sha256) && a.sizeBytes > 0);
        const allCandVerified = candAtts.every(a => Boolean(a.sha256) && a.sizeBytes > 0);
        if (!allIncomingVerified || !allCandVerified || inAtts.length !== candAtts.length) {
            return { matched: false, reason: null };
        }
        const sameHashes = inAtts.every(ia =>
            candAtts.some(ca => ca.sha256 === ia.sha256 && ca.sizeBytes === ia.sizeBytes)
        );
        if (!sameHashes) {
            return { matched: false, reason: null };
        }
        if (sameBody300) {
            return { matched: true, reason: 'EXACT_ATTACHMENT_SHA256_15M' };
        }
        return { matched: false, reason: null };
    }

    if (inAtts.length > 0 || candAtts.length > 0) {
        return { matched: false, reason: null };
    }

    // 3b. Plain-text emails without attachments: NEVER deduplicate unforwarded corporate senders heuristically
    if (incoming.isCorporateSenderUnforwarded) {
        return { matched: false, reason: null };
    }

    const prevSub = normalizeDedupSubject(candidate.email_subject);
    const currSub = normalizeDedupSubject(incoming.cleanSubject);
    if (prevSub && currSub && prevSub === currSub && currSub.length > 3) {
        const prevBody150 = prevBody300.slice(0, 150);
        const currBody150 = currBody300.slice(0, 150);
        if (prevBody150 && currBody150 && prevBody150 === currBody150) {
            return { matched: true, reason: 'EXACT_TEXT_EMAIL_15M' };
        }
    }

    return { matched: false, reason: null };
}

/**
 * Watchdog independence helper: waits a 5-minute grace window after `internalDate`
 * before rescuing an unmatched email so normal in-flight syncs (up to 180s) don't collide.
 */
export function shouldWatchdogRecoverEmail(
    internalDate: string | null | undefined,
    isMatched: boolean,
    nowMs: number = Date.now(),
    graceMs: number = WATCHDOG_GRACE_MS
): boolean {
    if (isMatched) return false;
    if (!internalDate) return true; // Fail-open: unknown arrival time -> rescue
    const dtMs = Date.parse(internalDate);
    if (!Number.isFinite(dtMs)) return true;
    return (nowMs - dtMs) >= graceMs;
}

/**
 * Watchdog accounting predicate (Escenario 675):
 * Unlike `isEligibleDuplicateCandidate`, considers completed drafts in `pending`, `approved`,
 * or `rejected` (including 0-item/0-attachment drafts and HTTP quarantine rows) as already
 * accounted for so Watchdog never resurrects rejected emails or loops on empty drafts.
 * Only watchdog alerts, drafts with `error`, or stale/invalid `[RAW_WEBHOOK]` (>= 210s) return false.
 */
export function isAlreadyAccountedForByWatchdog(
    draft: DraftCandidateRecord,
    nowMs: number = Date.now()
): boolean {
    const status = String(draft.status || '').toLowerCase();
    if (status !== 'pending' && status !== 'approved' && status !== 'rejected') {
        return false;
    }

    const info = extractDraftIdentifiers(draft);
    if (info.isWatchdogAlert || info.hasError) {
        return false;
    }

    if (info.isRawInFlight) {
        const createdMs = draft.created_at ? Date.parse(draft.created_at) : NaN;
        if (!Number.isFinite(createdMs)) return false;
        return (nowMs - createdMs) >= 0 && (nowMs - createdMs) < RAW_WEBHOOK_ELIGIBLE_MAX_AGE_MS;
    }

    return true;
}

const UNCONDITIONAL_AUTO_SUBJECT_SUBSTRINGS = [
    'hemos recibido tu pedido',
    'auto-reply',
    'autoreply',
    'delivery status notification',
    'undelivered mail',
    'failure notice',
    'notificacion de recepcion fallida',
] as const;

const UNCONDITIONAL_SYSTEM_DOMAINS = [
    'facture.co',
    'github.com',
    'vercel.com',
    'supabase.io',
    'supabase.com',
    'resend.com',
] as const;

/**
 * Shared auto-notification / bounce filter (Escenario 675).
 * Unconditionally discards RFC 3834 Auto-Submitted (!== 'no'), known auto-reply/bounce subjects,
 * and platform/facture.co system senders.
 * Conditionally discards `noreply` / `no-reply` / `no-responder` / `noresponder` ONLY when
 * `hasDocumentAttachment === false` (strict boolean), preserving fail-open Zero-Loss for ERP/SAP PDFs/Excels.
 */
export function isIgnoredAutoNotificationEmail(input: {
    senderEmail?: string | null;
    subject?: string | null;
    headers?: Record<string, string | undefined> | null;
    hasDocumentAttachment?: boolean;
}): boolean {
    if (input.headers && typeof input.headers === 'object') {
        for (const [k, rawVal] of Object.entries(input.headers)) {
            if (k.trim().toLowerCase() === 'auto-submitted') {
                const v = String(rawVal || '').trim().toLowerCase();
                if (v.length > 0 && v !== 'no') {
                    return true;
                }
            }
        }
    }

    const bareSender = extractBareEmailAddress(input.senderEmail);
    const atIdx = bareSender.lastIndexOf('@');
    const senderDomain = atIdx >= 0 ? bareSender.slice(atIdx + 1) : '';
    const normSubject = String(input.subject || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    if (normSubject) {
        for (const sub of UNCONDITIONAL_AUTO_SUBJECT_SUBSTRINGS) {
            if (normSubject.includes(sub)) {
                return true;
            }
        }
    }

    if (
        bareSender.includes('mailer-daemon') ||
        bareSender.includes('googleplay') ||
        bareSender.includes('googleone')
    ) {
        return true;
    }

    if (senderDomain) {
        for (const d of UNCONDITIONAL_SYSTEM_DOMAINS) {
            if (senderDomain === d || senderDomain.endsWith(`.${d}`)) {
                return true;
            }
        }
    }

    if (input.hasDocumentAttachment === false) {
        if (
            bareSender.includes('noreply') ||
            bareSender.includes('no-reply') ||
            bareSender.includes('no-responder') ||
            bareSender.includes('noresponder')
        ) {
            return true;
        }
    }

    return false;
}
