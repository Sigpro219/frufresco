import test from 'node:test';
import assert from 'node:assert/strict';
import { runWithConcurrency } from '@/lib/commercial/commercialBiUtils';

test('runWithConcurrency returns empty array for empty input', async () => {
    const out = await runWithConcurrency([], 6, async (x: number) => x * 2);
    assert.deepEqual(out, []);
});

test('runWithConcurrency bounds active workers and preserves item order', async () => {
    let active = 0;
    let maxActive = 0;
    const input = [10, 20, 30, 40, 50, 60, 70, 80];

    const out = await runWithConcurrency(input, 3, async (val, idx) => {
        active++;
        if (active > maxActive) maxActive = active;
        await new Promise((r) => setTimeout(r, (input.length - idx) * 4));
        active--;
        return val * 10 + idx;
    });

    assert.ok(maxActive <= 3, `Expected maxActive <= 3, got ${maxActive}`);
    assert.ok(maxActive >= 2, `Expected parallel execution, got maxActive=${maxActive}`);
    assert.deepEqual(out, [100, 201, 302, 403, 504, 605, 706, 807]);
});

test('runWithConcurrency stops dispatching remaining items on first async rejection', async () => {
    const started: number[] = [];
    const input = [0, 1, 2, 3, 4, 5, 6, 7];

    await assert.rejects(
        () =>
            runWithConcurrency(input, 2, async (item) => {
                started.push(item);
                await new Promise((r) => setTimeout(r, 5));
                if (item === 1) {
                    throw new Error('boom-async');
                }
                return item;
            }),
        /boom-async/
    );

    assert.ok(started.length < input.length, `Expected early stop, started=${started.length}`);
});

test('runWithConcurrency catches and propagates synchronous worker throws', async () => {
    await assert.rejects(
        () =>
            runWithConcurrency([1, 2, 3], 2, (item) => {
                if (item === 2) {
                    throw new Error('boom-sync');
                }
                return Promise.resolve(item);
            }),
        /boom-sync/
    );
});
