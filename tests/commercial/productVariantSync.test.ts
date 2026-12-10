import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSyncedVariants } from '../../src/lib/commercial/productVariantSync';

test('GC-593-1: buildSyncedVariants computes Cartesian product preserving existing id, price_adj_pct, image_url and show_on_web', () => {
    const synced = buildSyncedVariants(
        [
            { name: 'Presentación', values: ['Libra (500g)', 'Unidad (±300g)'] },
            { name: 'Maduración', values: ['Pintón', 'Maduro'] },
        ],
        [
            {
                id: 'var-existing-1',
                sku: 'V-CLG-K.LIBR.PINT',
                options: {
                    Presentación: 'Libra (500g)',
                    Maduración: 'Pintón',
                },
                price_adj_pct: 5,
                image_url: 'https://cdn/acelga-pinton.jpg',
                show_on_web: false,
            },
        ],
        'V-CLG-K'
    );

    assert.equal(synced.length, 4);
    assert.equal(synced[0].id, 'var-existing-1');
    assert.equal(synced[0].price_adj_pct, 5);
    assert.equal(synced[0].image_url, 'https://cdn/acelga-pinton.jpg');
    assert.equal(synced[0].show_on_web, false);
});

test('GC-593-2: buildSyncedVariants returns empty array when all option groups are empty', () => {
    const synced = buildSyncedVariants([{ name: 'Presentación', values: [] }], [], 'V-CLG-K');
    assert.deepEqual(synced, []);
});
