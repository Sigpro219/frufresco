import test from 'node:test';
import assert from 'node:assert/strict';
import {
    matchesMasterProductSearch,
    sortMasterProducts,
} from '../../src/lib/commercial/masterProductSearch';
import type { Product } from '../../src/lib/supabase';

const mockProducts: Product[] = [
    {
        id: 'p1',
        name: 'Tomate Larga Vida',
        accounting_id: 130,
        category: 'HO',
        unit_of_measure: 'Kg',
        iva_rate: 0,
        min_inventory_level: 10,
        show_on_web: true,
        is_active: true,
        image_url: 'https://cdn/tomate.jpg',
    } as unknown as Product,
    {
        id: 'p2',
        name: 'Cebolla Cabezona Roja',
        accounting_id: 45,
        category: 'HO',
        unit_of_measure: 'Kg',
        iva_rate: 0,
        min_inventory_level: 30,
        show_on_web: false,
        is_active: true,
        image_url: '',
    } as unknown as Product,
    {
        id: 'p3',
        name: 'Alcaparras',
        accounting_id: 6,
        category: 'DE',
        unit_of_measure: 'Unidad',
        iva_rate: 19,
        min_inventory_level: 0,
        show_on_web: true,
        is_active: false,
        image_url: 'https://cdn/alcaparras.jpg',
    } as unknown as Product,
];

test('GC-592-1: Comma acts as OR with phonetic matching; spaces act as AND', () => {
    const orMatched = mockProducts.filter((p) =>
        matchesMasterProductSearch(p, mockProducts, 'tomate, sebolla')
    );
    assert.deepEqual(
        orMatched.map((p) => p.id),
        ['p1', 'p2']
    );

    const andHybrid = mockProducts.filter((p) =>
        matchesMasterProductSearch(p, mockProducts, 'tomate @web')
    );
    assert.deepEqual(
        andHybrid.map((p) => p.id),
        ['p1']
    );
});

test('GC-592-2: @sinfoto and #ID work intact inside combined clauses', () => {
    const combined = mockProducts.filter((p) =>
        matchesMasterProductSearch(p, mockProducts, '@sinfoto, #6')
    );
    assert.deepEqual(
        combined.map((p) => p.id),
        ['p2', 'p3']
    );
});

test('GC-592-3: sortMasterProducts sorts numeric, Spanish text, and boolean columns cleanly', () => {
    const byIdAsc = sortMasterProducts(mockProducts, { key: 'accounting_id', direction: 'asc' });
    assert.deepEqual(
        byIdAsc.map((p) => p.accounting_id),
        [6, 45, 130]
    );

    const byNameDesc = sortMasterProducts(mockProducts, { key: 'name', direction: 'desc' });
    assert.deepEqual(
        byNameDesc.map((p) => p.name),
        ['Tomate Larga Vida', 'Cebolla Cabezona Roja', 'Alcaparras']
    );

    const byWebDesc = sortMasterProducts(mockProducts, { key: 'show_on_web', direction: 'desc' });
    assert.equal(byWebDesc[2].id, 'p2');
});
