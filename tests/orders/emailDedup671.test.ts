import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import {
    computeAttachmentFingerprint,
    extractDraftIdentifiers,
    isDuplicateEmailDraft,
    isEligibleDuplicateCandidate,
    shouldWatchdogRecoverEmail,
    stripDebugAttachmentFooter,
} from '../../src/lib/orders/emailDedup';

const NOW = Date.parse('2026-12-27T18:00:00.000Z');
const isoAgo = (ms: number) => new Date(NOW - ms).toISOString();

const pdfABase64 = Buffer.from('PDF-CONTENT-A-12345').toString('base64');
const pdfBBase64 = Buffer.from('PDF-CONTENT-B-67890').toString('base64');
const shaA = crypto.createHash('sha256').update(Buffer.from('PDF-CONTENT-A-12345')).digest('hex');
const shaB = crypto.createHash('sha256').update(Buffer.from('PDF-CONTENT-B-67890')).digest('hex');

test('GC-1: messageId coincide en [RAW_WEBHOOK] (<210s) y Array completado, pero hace fail-open ante rejected/error/alert/stale', () => {
    const rawFresh = {
        id: 'raw-1',
        status: 'pending',
        email_subject: '[RAW_WEBHOOK] Pedido',
        source_email: 'cliente@empresa.com',
        created_at: isoAgo(30_000),
        extracted_items: {
            debug_payload: {
                headers: { 'message-id': '<MSG-123@example.com>' },
            },
        },
    };
    const completedArray = {
        id: 'arr-1',
        status: 'approved',
        email_subject: '[EML-AAAAAA] Pedido',
        source_email: 'cliente@empresa.com',
        created_at: isoAgo(23_000),
        extracted_items: [
            { isMetadata: true, messageId: '<msg-123@example.com>' },
            { originalName: 'Tomate', quantity: 5 },
        ],
    };

    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, rawFresh).matched, true);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, completedArray).matched, true);

    // Fail-open cases (Zero-Loss First)
    const rawStale = { ...rawFresh, created_at: isoAgo(220_000) };
    const rejectedDraft = { ...completedArray, status: 'rejected' };
    const erroredDraft = {
        ...rawFresh,
        extracted_items: { error: 'Gemini 500', messageId: '<MSG-123@example.com>' },
    };
    const watchdogAlert = {
        id: 'wd-1',
        status: 'pending',
        created_at: isoAgo(10_000),
        extracted_items: [{ isMetadata: true, isWatchdogAlert: true, messageId: '<MSG-123@example.com>' }],
    };
    const emptyCompleted = {
        id: 'empty-1',
        status: 'pending',
        created_at: isoAgo(10_000),
        extracted_items: [{ isMetadata: true, messageId: '<MSG-123@example.com>' }],
    };

    assert.equal(isEligibleDuplicateCandidate(rawStale, NOW), false);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, rawStale).matched, false);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, rejectedDraft).matched, false);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, erroredDraft).matched, false);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, watchdogAlert).matched, false);
    assert.equal(isDuplicateEmailDraft({ messageId: '<MSG-123@example.com>', nowMs: NOW }, emptyCompleted).matched, false);
});

test('GC-2: hostingerUid solo deduce duplicado con mismo hostingerAccount + uidValidity no nulos', () => {
    const candidate = {
        id: 'uid-1',
        status: 'pending',
        created_at: isoAgo(60_000),
        extracted_items: [
            {
                isMetadata: true,
                hostingerUid: 2622,
                hostingerAccount: 'pedidos@frufresco.co',
                uidValidity: 991122,
            },
            { originalName: 'Papa', quantity: 10 },
        ],
    };

    assert.equal(
        isDuplicateEmailDraft(
            { hostingerUid: 2622, hostingerAccount: 'pedidos@frufresco.co', uidValidity: 991122, nowMs: NOW },
            candidate
        ).matched,
        true
    );
    // Different uidValidity -> fail-open
    assert.equal(
        isDuplicateEmailDraft(
            { hostingerUid: 2622, hostingerAccount: 'pedidos@frufresco.co', uidValidity: 991123, nowMs: NOW },
            candidate
        ).matched,
        false
    );
    // Missing uidValidity -> fail-open
    assert.equal(
        isDuplicateEmailDraft(
            { hostingerUid: 2622, hostingerAccount: 'pedidos@frufresco.co', uidValidity: null, nowMs: NOW },
            candidate
        ).matched,
        false
    );
    // Different mailbox account -> fail-open
    assert.equal(
        isDuplicateEmailDraft(
            { hostingerUid: 2622, hostingerAccount: 'copia.pedidos@frufresco.co', uidValidity: 991122, nowMs: NOW },
            candidate
        ).matched,
        false
    );
});

test('GC-3: Anti-wildcard size===0, SHA-256 exacto y limpieza de [DEBUG] Attachments info', () => {
    const cleaned = stripDebugAttachmentFooter('Adjunto pedido\n\n[DEBUG] Attachments info: [{"name":"pedido.pdf","size":100}]');
    assert.equal(cleaned, 'Adjunto pedido');

    const fpA = computeAttachmentFingerprint({ filename: 'pedido.pdf', content: pdfABase64 })!;
    const fpB = computeAttachmentFingerprint({ filename: 'pedido.pdf', content: pdfBBase64 })!;
    assert.equal(fpA.sha256, shaA);
    assert.equal(fpB.sha256, shaB);

    const candA = {
        id: 'att-a',
        status: 'pending',
        source_email: 'compras@cliente.com',
        email_body: 'Buen día\n\n[DEBUG] Attachments info: [{"name":"pedido.pdf","size":999}]',
        created_at: isoAgo(120_000),
        extracted_items: [
            {
                isMetadata: true,
                attachments: [{ name: 'pedido.pdf', url: 'https://x/a.pdf', sizeBytes: fpA.sizeBytes, sha256: fpA.sha256 }],
            },
            { originalName: 'Cebolla', quantity: 2 },
        ],
    };

    // Exact same SHA-256 + same clean body (ignoring [DEBUG]) -> duplicate
    assert.equal(
        isDuplicateEmailDraft(
            {
                senderEmail: 'compras@cliente.com',
                plainText: 'Buen día',
                attachments: [fpA],
                nowMs: NOW,
            },
            candA
        ).matched,
        true
    );

    // Same filename "pedido.pdf" but DIFFERENT SHA-256 -> NOT duplicate (fail-open)
    assert.equal(
        isDuplicateEmailDraft(
            {
                senderEmail: 'compras@cliente.com',
                plainText: 'Buen día',
                attachments: [fpB],
                nowMs: NOW,
            },
            candA
        ).matched,
        false
    );

    // Same SHA-256 + same clean body BUT DIFFERENT sender (e.g. two branches using same template) -> NOT duplicate (fail-open)
    assert.equal(
        isDuplicateEmailDraft(
            {
                senderEmail: 'sede2@otrocliente.com',
                plainText: 'Buen día',
                attachments: [fpA],
                nowMs: NOW,
            },
            candA
        ).matched,
        false
    );

    // Missing sizeBytes / sha256 (wildcard size===0 forbidden!) -> NOT duplicate (fail-open)
    const candLegacyNoHash = {
        id: 'att-legacy',
        status: 'pending',
        source_email: 'compras@cliente.com',
        email_body: 'Buen día',
        created_at: isoAgo(120_000),
        extracted_items: [
            { isMetadata: true, attachments: [{ name: 'pedido.pdf', url: 'https://x/old.pdf', size: 0 }] },
            { originalName: 'Cebolla', quantity: 2 },
        ],
    };
    assert.equal(
        isDuplicateEmailDraft(
            {
                senderEmail: 'compras@cliente.com',
                plainText: 'Buen día',
                attachments: [fpA],
                nowMs: NOW,
            },
            candLegacyNoHash
        ).matched,
        false
    );
});

test('GC-4: Correo corporativo sin reenvío nunca hace dedup heurístico por texto plano', () => {
    const candText = {
        id: 'corp-1',
        status: 'pending',
        source_email: 'pedidos@frufresco.co',
        email_subject: 'Pedido cliente',
        email_body: 'Enviar 10 kg de tomate chonto mañana por favor',
        created_at: isoAgo(60_000),
        extracted_items: [
            { isMetadata: true, messageId: '<corp-a@frufresco.co>' },
            { originalName: 'Tomate chonto', quantity: 10 },
        ],
    };

    assert.equal(
        isDuplicateEmailDraft(
            {
                messageId: '<corp-b@frufresco.co>',
                senderEmail: 'pedidos@frufresco.co',
                isCorporateSenderUnforwarded: true,
                cleanSubject: 'Pedido cliente',
                plainText: 'Enviar 10 kg de tomate chonto mañana por favor',
                attachments: [],
                nowMs: NOW,
            },
            candText
        ).matched,
        false
    );
});

test('GC-5: Watchdog aplica gracia de 5 min, reconoce [RAW_WEBHOOK] fresco (<210s) y no se bloquea por huérfano vencido', () => {
    const rawInFlight = {
        id: 'raw-wd',
        status: 'pending',
        created_at: isoAgo(20_000),
        extracted_items: {
            hostingerUid: 2699,
            debug_payload: { headers: { 'message-id': '<WD-99@example.com>' } },
        },
    };
    const info = extractDraftIdentifiers(rawInFlight);
    assert.equal(info.messageId, '<wd-99@example.com>');
    assert.equal(info.hostingerUid, 2699);
    assert.equal(isEligibleDuplicateCandidate(rawInFlight, NOW), true, 'Fresco (<210s) sí es elegible');
    assert.equal(isEligibleDuplicateCandidate({ ...rawInFlight, created_at: isoAgo(220_000) }, NOW), false, 'Huérfano (>=210s) no debe bloquear rescate');

    assert.equal(shouldWatchdogRecoverEmail(isoAgo(60_000), false, NOW), false, 'Dentro de gracia 5m');
    assert.equal(shouldWatchdogRecoverEmail(isoAgo(299_000), false, NOW), false, 'Aún dentro de gracia 5m');
    assert.equal(shouldWatchdogRecoverEmail(isoAgo(300_000), false, NOW), true, 'Cumplidos 5m -> rescatar');
    assert.equal(shouldWatchdogRecoverEmail(isoAgo(600_000), true, NOW), false, 'Ya emparejado -> no rescatar');
    assert.equal(shouldWatchdogRecoverEmail(null, false, NOW), true, 'Fecha desconocida -> fail-open rescatar');
});
