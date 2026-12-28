import assert from 'node:assert/strict';
import test from 'node:test';
import {
    isAlreadyAccountedForByWatchdog,
    isIgnoredAutoNotificationEmail,
} from '../../src/lib/orders/emailDedup';
import {
    buildWatchdogAutoKey,
    computeWatchdogCloseoutStats,
    computeWatchdogHeaderHasDocumentHeuristic,
    pruneIgnoredAutoKeys,
} from '../../src/lib/orders/hostingerImapWatchdog';
import { fetchDraftTabCounts } from '../../src/lib/orders/draftInboxQuery';
import { getBogotaDayRangeUtcIso } from '../../src/lib/dateUtils';

const NOW = Date.parse('2026-12-28T03:00:00.000Z');
const isoAgo = (ms: number) => new Date(NOW - ms).toISOString();

test('GC-1: isAlreadyAccountedForByWatchdog contabiliza rejected, cuarentenas y 0-item completados, excluyendo alertas/error/stale', () => {
    const rejectedDraft = {
        id: 'rej-1',
        status: 'rejected',
        created_at: isoAgo(86_400_000),
        extracted_items: [{ isMetadata: true, hostingerUid: 2520 }],
    };
    assert.equal(isAlreadyAccountedForByWatchdog(rejectedDraft, NOW), true);

    const quarantineHttpDraft = {
        id: 'quar-1',
        status: 'rejected',
        created_at: isoAgo(3_600_000),
        extracted_items: [{ isMetadata: true, hostingerUid: 2525, autoRejectedReason: 'Error HTTP 500' }],
    };
    assert.equal(isAlreadyAccountedForByWatchdog(quarantineHttpDraft, NOW), true);

    const emptyCompletedDraft = {
        id: 'empty-1',
        status: 'pending',
        created_at: isoAgo(900_000),
        extracted_items: [{ isMetadata: true, hostingerUid: 2521, messageId: '<facture-1@facture.co>' }],
    };
    assert.equal(isAlreadyAccountedForByWatchdog(emptyCompletedDraft, NOW), true);

    const freshRaw = {
        id: 'raw-fresh',
        status: 'pending',
        email_subject: '[RAW_WEBHOOK] Pedido',
        created_at: isoAgo(30_000),
        extracted_items: { debug_payload: { headers: { 'message-id': '<raw@ex.com>' } } },
    };
    assert.equal(isAlreadyAccountedForByWatchdog(freshRaw, NOW), true);

    const staleRaw = { ...freshRaw, id: 'raw-stale', created_at: isoAgo(210_000) };
    assert.equal(isAlreadyAccountedForByWatchdog(staleRaw, NOW), false);

    const invalidDateRaw = { ...freshRaw, id: 'raw-bad-date', created_at: 'not-a-date' };
    assert.equal(isAlreadyAccountedForByWatchdog(invalidDateRaw, NOW), false);

    const nullDateRaw = { ...freshRaw, id: 'raw-null-date', created_at: null };
    assert.equal(isAlreadyAccountedForByWatchdog(nullDateRaw, NOW), false);

    const futureRaw = { ...freshRaw, id: 'raw-future', created_at: new Date(NOW + 5_000).toISOString() };
    assert.equal(isAlreadyAccountedForByWatchdog(futureRaw, NOW), false);

    const alertDraft = {
        id: 'alert-1',
        status: 'pending',
        created_at: isoAgo(10_000),
        extracted_items: [{ isMetadata: true, isWatchdogAlert: true }],
    };
    assert.equal(isAlreadyAccountedForByWatchdog(alertDraft, NOW), false);

    const errorDraft = {
        id: 'err-1',
        status: 'pending',
        created_at: isoAgo(10_000),
        extracted_items: [{ isMetadata: true, error: 'Gemini timeout' }],
    };
    assert.equal(isAlreadyAccountedForByWatchdog(errorDraft, NOW), false);

    assert.equal(isAlreadyAccountedForByWatchdog({ ...emptyCompletedDraft, status: 'archived' }, NOW), false);
});

test('GC-2: isIgnoredAutoNotificationEmail filtra facture.co/auto-submitted y protege ERP/SAP fail-open', () => {
    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: '"Facture Notificaciones" <no-responder@facture.co>',
            subject: 'Notificación de Recepción Fallida de Documentos',
            hasDocumentAttachment: true,
        }),
        true
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'pedidos@cliente.com',
            subject: '¡Hemos recibido tu pedido! #441',
            hasDocumentAttachment: false,
        }),
        true
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'cliente@empresa.com',
            subject: 'Pedido diario',
            headers: { 'Auto-Submitted': 'auto-generated' },
            hasDocumentAttachment: true,
        }),
        true
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'cliente@empresa.com',
            subject: 'Pedido diario',
            headers: { 'auto-submitted': 'NO' },
            hasDocumentAttachment: false,
        }),
        false
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'cliente@empresa.com',
            subject: 'Pedido diario',
            headers: { 'Auto-Submitted': '   ' },
            hasDocumentAttachment: false,
        }),
        false
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'no-responder@x.com',
            subject: 'Confirmación automática',
            hasDocumentAttachment: false,
        }),
        true
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'no-responder@erp-cliente.com',
            subject: 'Orden de Compra 8899',
            hasDocumentAttachment: true,
        }),
        false
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'noreply@sap.com',
            subject: 'OC 1234',
            hasDocumentAttachment: undefined,
        }),
        false
    );

    assert.equal(
        isIgnoredAutoNotificationEmail({
            senderEmail: 'compras-vercel@cliente.com',
            subject: 'Pedido verduras',
            hasDocumentAttachment: false,
        }),
        false
    );
});

test('GC-3: heurística fail-open de headers, clave canónica y poda 7d/300 de ignoredAutoKeys', () => {
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic('text/plain; charset=utf-8'), false);
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic('TEXT/HTML; charset=UTF-8'), false);
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic('multipart/mixed; boundary="abc"'), true);
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic('application/pdf'), true);
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), true);
    assert.equal(computeWatchdogHeaderHasDocumentHeuristic(undefined), true);

    assert.equal(
        buildWatchdogAutoKey(' <ABC@Facture.CO> ', 'pedidos@frufresco.co', 42, 2521),
        '<abc@facture.co>'
    );
    assert.equal(
        buildWatchdogAutoKey(null, 'Pedidos@FruFresco.co', 42, 2521),
        'pedidos@frufresco.co::42::2521'
    );

    const expiredIso = new Date(NOW - 7 * 86_400_000 - 1_000).toISOString();
    const freshOlderIso = new Date(NOW - 60_000).toISOString();
    const freshNewerIso = new Date(NOW - 5_000).toISOString();
    const entries = [
        { key: 'expired-1', seenAt: expiredIso },
        { key: 'dup-key', seenAt: freshOlderIso },
        { key: 'dup-key', seenAt: freshNewerIso },
        ...Array.from({ length: 305 }, (_, i) => ({
            key: `k-${i}`,
            seenAt: new Date(NOW - 10_000 - i).toISOString(),
        })),
    ];
    const pruned = pruneIgnoredAutoKeys(entries, NOW);
    assert.equal(pruned.length, 300);
    assert.equal(pruned.some((e) => e.key === 'expired-1'), false);
    assert.equal(pruned.find((e) => e.key === 'dup-key')?.seenAt, freshNewerIso);

    const closeout = computeWatchdogCloseoutStats({
        relevantCount: 10,
        missingItems: [{ uid: 101 }, { uid: 102 }, { uid: 103 }],
        recoveredUids: new Set([101]),
        ignoredUids: new Set([102]),
    });
    assert.deepEqual(closeout.effectiveMissingItems, [{ uid: 101 }, { uid: 103 }]);
    assert.deepEqual(closeout.unrecoveredItems, [{ uid: 103 }]);
    assert.equal(closeout.unrecoveredCount, 1);
    assert.equal(closeout.effectiveMailboxCount7d, 9);
    assert.equal(closeout.matchedCount, 7);
    assert.equal(closeout.recoveredCount, 1);
    assert.equal(closeout.ignoredCount, 1);
});

test('GC-4: fetchDraftTabCounts usa { startUtcIso, endUtcIso } de America/Bogota y propaga errores', async () => {
    const capturedFilters: Array<{ status: string; gte?: string; lte?: string }> = [];
    const mockCounts: Record<string, number> = { pending: 3, approved: 7, rejected: 2 };

    const makeMockClient = (failRejected = false) => ({
        from: (table: string) => {
            assert.equal(table, 'order_drafts');
            const filter: { status: string; gte?: string; lte?: string } = { status: '' };
            const builder = {
                select: () => builder,
                eq: (col: string, val: string) => {
                    if (col === 'status') filter.status = val;
                    return builder;
                },
                gte: (_col: string, val: string) => {
                    filter.gte = val;
                    return builder;
                },
                lte: (_col: string, val: string) => {
                    filter.lte = val;
                    return builder;
                },
                then: (resolve: (res: { count: number | null; error: Error | null }) => void) => {
                    capturedFilters.push({ ...filter });
                    if (failRejected && filter.status === 'rejected') {
                        resolve({ count: null, error: new Error('RLS timeout') });
                    } else {
                        resolve({ count: mockCounts[filter.status] ?? 0, error: null });
                    }
                },
            };
            return builder;
        },
    });

    const range = getBogotaDayRangeUtcIso('2026-12-27');
    assert.deepEqual(range, {
        startUtcIso: '2026-12-27T05:00:00.000Z',
        endUtcIso: '2026-12-28T04:59:59.999Z',
    });

    const counts = await fetchDraftTabCounts(makeMockClient(false), range);
    assert.deepEqual(counts, { pending: 3, approved: 7, rejected: 2 });
    assert.equal(capturedFilters.length, 3);
    for (const f of capturedFilters) {
        assert.equal(f.gte, '2026-12-27T05:00:00.000Z');
        assert.equal(f.lte, '2026-12-28T04:59:59.999Z');
    }

    await assert.rejects(() => fetchDraftTabCounts(makeMockClient(true), range), /RLS timeout/);

    capturedFilters.length = 0;
    const defaultCounts = await fetchDraftTabCounts(makeMockClient(false), null);
    assert.deepEqual(defaultCounts, { pending: 3, approved: 7, rejected: 2 });
    assert.equal(capturedFilters.length, 3);
    for (const f of capturedFilters) {
        assert.equal(typeof f.gte, 'string');
        assert.equal(f.lte, undefined);
    }

    capturedFilters.length = 0;
    const omittedCounts = await fetchDraftTabCounts(makeMockClient(false));
    assert.deepEqual(omittedCounts, { pending: 3, approved: 7, rejected: 2 });
    assert.equal(capturedFilters.length, 3);
    for (const f of capturedFilters) {
        assert.equal(typeof f.gte, 'string');
        assert.equal(f.lte, undefined);
    }
});
