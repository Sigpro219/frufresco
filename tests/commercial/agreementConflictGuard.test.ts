import test from 'node:test';
import assert from 'node:assert/strict';
import {
    checkClientAgreementConflicts,
    cleanupConflictingAgreementsForClients,
} from '../../src/lib/commercial/agreementConflictGuard';

type TableData = Record<string, any[]>;

function createMockSupabase(initialData: TableData) {
    const db: TableData = JSON.parse(JSON.stringify(initialData));
    const updates: Array<{ table: string; payload: any; ids?: string[] }> = [];
    const deletes: Array<{ table: string; filter: any }> = [];

    const from = (table: string) => {
        const filters: Array<(row: any) => boolean> = [];
        let op: 'select' | 'update' | 'delete' = 'select';
        let updatePayload: any = null;

        const api: any = {
            select: () => {
                op = 'select';
                return api;
            },
            update: (payload: any) => {
                op = 'update';
                updatePayload = payload;
                return api;
            },
            delete: () => {
                op = 'delete';
                return api;
            },
            eq: (col: string, val: any) => {
                filters.push((r) => r[col] === val);
                return api;
            },
            neq: (col: string, val: any) => {
                filters.push((r) => r[col] !== val);
                return api;
            },
            in: (col: string, vals: any[]) => {
                filters.push((r) => vals.includes(r[col]));
                return api;
            },
            ilike: (col: string, pattern: string) => {
                const prefix = pattern.replace('%', '');
                filters.push((r) => String(r[col] || '').startsWith(prefix));
                return api;
            },
            then: (resolve: any) => {
                const rows = db[table] || [];
                const matched = rows.filter((r) => filters.every((fn) => fn(r)));
                if (op === 'select') {
                    return resolve({ data: matched, error: null });
                }
                if (op === 'update') {
                    matched.forEach((r) => Object.assign(r, updatePayload));
                    updates.push({ table, payload: updatePayload, ids: matched.map((m) => m.id) });
                    return resolve({ data: matched, error: null });
                }
                if (op === 'delete') {
                    const matchedSet = new Set(matched);
                    db[table] = rows.filter((r) => !matchedSet.has(r));
                    deletes.push({ table, filter: matched.length });
                    return resolve({ data: matched, error: null });
                }
                return resolve({ data: [], error: null });
            },
        };
        return api;
    };

    return { supabase: { from }, db, updates, deletes };
}

test('F4: Sede en Camino 3 no reporta ni toca a su Casa Matriz en Camino 2', async () => {
    const { supabase } = createMockSupabase({
        special_agreement_models: [
            { id: 'general_mensual', name: 'Lista General Mensual', master_quote_id: 'mq-mensual', valid_until: '2027-01-01' },
        ],
        special_agreement_model_clients: [{ client_id: 'matriz-lao', model_id: 'general_mensual' }],
        quotes: [
            { id: 'mq-mensual', quote_number: 165, client_id: null, status: 'agreement', valid_until: '2027-01-01' },
            { id: 'q-wok', quote_number: 195, client_id: 'sede-wok', model_snapshot_name: 'WOK #195', status: 'agreement', valid_until: '2026-11-30' },
        ],
        profiles: [
            { id: 'matriz-lao', company_name: 'LAO KAO S.A.', parent_id: null },
            { id: 'sede-wok', company_name: 'RESTAURANTES WOK', parent_id: 'matriz-lao' },
        ],
        app_settings: [],
    });

    const res = await checkClientAgreementConflicts(supabase, ['sede-wok'], { excludeQuoteId: 'q-wok' });
    assert.equal(res.conflicts.length, 0);
    assert.equal(res.branchExceptions.length, 0);
});

test('F4: Matriz en Camino 2 reporta sedes excepcionales en branchExceptions sin incluirlas en conflicts ni borrarlas', async () => {
    const { supabase, db } = createMockSupabase({
        special_agreement_models: [
            { id: 'general_mensual', name: 'Lista General Mensual', master_quote_id: 'mq-mensual', valid_until: '2027-01-01' },
        ],
        special_agreement_model_clients: [{ client_id: 'matriz-lao', model_id: 'general_mensual' }],
        quotes: [
            { id: 'mq-mensual', quote_number: 165, client_id: null, status: 'agreement', valid_until: '2027-01-01' },
            { id: 'q-wok', quote_number: 195, client_id: 'sede-wok', model_snapshot_name: 'WOK #195', status: 'agreement', valid_until: '2026-11-30' },
        ],
        profiles: [
            { id: 'matriz-lao', company_name: 'LAO KAO S.A.', parent_id: null },
            { id: 'sede-wok', company_name: 'RESTAURANTES WOK', parent_id: 'matriz-lao' },
        ],
        app_settings: [],
    });

    const res = await checkClientAgreementConflicts(supabase, ['matriz-lao']);
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0].clientId, 'matriz-lao');
    assert.equal(res.branchExceptions.length, 1);
    assert.equal(res.branchExceptions[0].branchId, 'sede-wok');

    await cleanupConflictingAgreementsForClients(supabase, ['matriz-lao']);
    const wokQuote = db.quotes.find((q) => q.id === 'q-wok');
    assert.equal(wokQuote.status, 'agreement');
    assert.equal(db.special_agreement_model_clients.length, 0);
});

test('F4: Array mixto [Matriz, Sede] no duplica la Sede en branchExceptions', async () => {
    const { supabase } = createMockSupabase({
        special_agreement_models: [],
        special_agreement_model_clients: [],
        quotes: [
            { id: 'q-wok', quote_number: 195, client_id: 'sede-wok', model_snapshot_name: 'WOK #195', status: 'agreement', valid_until: '2026-11-30' },
        ],
        profiles: [
            { id: 'matriz-lao', company_name: 'LAO KAO S.A.', parent_id: null },
            { id: 'sede-wok', company_name: 'RESTAURANTES WOK', parent_id: 'matriz-lao' },
        ],
        app_settings: [],
    });

    const res = await checkClientAgreementConflicts(supabase, ['matriz-lao', 'sede-wok']);
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0].clientId, 'sede-wok');
    assert.equal(res.branchExceptions.length, 0);
});

test('F4: master_quote_id nunca se marca como conflicto C3 ni se degrada a superseded', async () => {
    const { supabase, db } = createMockSupabase({
        special_agreement_models: [
            { id: 'colsubsidio', name: 'Colsubsidio', master_quote_id: 'mq-cols', valid_until: '2026-11-30' },
        ],
        special_agreement_model_clients: [{ client_id: 'client-cols', model_id: 'colsubsidio' }],
        quotes: [
            { id: 'mq-cols', quote_number: 189, client_id: 'client-cols', model_snapshot_name: 'COLSUBSIDIO', status: 'agreement', valid_until: '2026-11-30' },
        ],
        profiles: [{ id: 'client-cols', company_name: 'COLSUBSIDIO', parent_id: null }],
        app_settings: [],
    });

    const res = await checkClientAgreementConflicts(supabase, ['client-cols'], { excludeModelId: 'colsubsidio' });
    assert.equal(res.conflicts.length, 0);

    await cleanupConflictingAgreementsForClients(supabase, ['client-cols']);
    const masterQ = db.quotes.find((q) => q.id === 'mq-cols');
    assert.equal(masterQ.status, 'agreement');
});
