import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatSiteTypeLabel,
    normalizeSiteCode,
    normalizeWorldOfficeCostCenter,
    pickPreferredInventoryWarehouse,
    resolveCollaboratorSiteSync,
    SITE_TYPE_LABELS,
} from '@/lib/governance/sitesCatalog';
import {
    listActiveInventoryWarehouses,
    resolveDefaultInventoryWarehouseId,
    type ActiveInventoryWarehouse,
    type WarehouseFilterQuery,
    type WarehouseReaderClient,
} from '@/lib/inventory/defaultWarehouse';
import {
    buildWorldOfficePayrollEntries,
    type WoAccountMapRow,
} from '@/lib/hr/worldOfficePayrollExport';

test('normalizeSiteCode normalizes accents, spaces, hyphens, and enforces 32-char limit', () => {
    assert.equal(normalizeSiteCode('Sede Administrativa'), 'SEDE_ADMINISTRATIVA');
    assert.equal(normalizeSiteCode('Planta Medellín - Norte #1!'), 'PLANTA_MEDELLIN_NORTE_1');
    assert.equal(normalizeSiteCode('  ___bodega---principal___  '), 'BODEGA_PRINCIPAL');
    assert.equal(
        normalizeSiteCode('CENTRO_LOGISTICO_SUR_OCCIDENTE_BOGOTA_DC_2026'),
        'CENTRO_LOGISTICO_SUR_OCCIDENTE_B'
    );
});

test('formatSiteTypeLabel maps all site types and falls back to bodega label', () => {
    assert.equal(formatSiteTypeLabel('bodega'), SITE_TYPE_LABELS.bodega);
    assert.equal(formatSiteTypeLabel('administrativa'), 'Sede Administrativa');
    assert.equal(formatSiteTypeLabel('planta'), 'Planta de Proceso');
    assert.equal(formatSiteTypeLabel('punto_venta'), 'Punto de Venta');
    assert.equal(formatSiteTypeLabel('mixta'), 'Sede Mixta');
    assert.equal(formatSiteTypeLabel(null), 'Bodega / Centro Logístico');
    assert.equal(formatSiteTypeLabel('desconocida'), 'Bodega / Centro Logístico');
});

test('resolveCollaboratorSiteSync returns exact site_id and name or nulls', () => {
    const catalog = [
        { id: '11111111-1111-4111-8111-111111111111', name: 'Bodega Principal FruFresco' },
        { id: '22222222-2222-4222-8222-222222222222', name: 'Sede Administrativa' },
    ];
    assert.deepEqual(
        resolveCollaboratorSiteSync('22222222-2222-4222-8222-222222222222', catalog),
        { site_id: '22222222-2222-4222-8222-222222222222', site: 'Sede Administrativa' }
    );
    assert.deepEqual(resolveCollaboratorSiteSync(null, catalog), { site_id: null, site: null });
    assert.deepEqual(
        resolveCollaboratorSiteSync('99999999-9999-4999-8999-999999999999', catalog),
        { site_id: null, site: null }
    );
});

test('normalizeWorldOfficeCostCenter maps legacy HR cost centers to World Office PUC scopes', () => {
    assert.equal(normalizeWorldOfficeCostCenter('ADMINISTRATIVO'), 'ADMIN');
    assert.equal(normalizeWorldOfficeCostCenter('BODEGA'), 'OPERACIONES');
    assert.equal(normalizeWorldOfficeCostCenter('OPERATIVO'), 'OPERACIONES');
    assert.equal(normalizeWorldOfficeCostCenter('COMERCIAL'), 'COMERCIAL');
    assert.equal(normalizeWorldOfficeCostCenter('ADMIN'), 'ADMIN');
    assert.equal(normalizeWorldOfficeCostCenter(null), 'OPERACIONES');
});

test('pickPreferredInventoryWarehouse prioritizes BODEGA_PRINCIPAL regardless of UUID ordering', () => {
    const rows = [
        { id: '00000000-0000-4000-8000-000000000001', code: 'PLANTA_NORTE', name: 'Planta Norte' },
        { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', code: 'BODEGA_PRINCIPAL', name: 'Bodega Principal' },
    ];
    assert.equal(pickPreferredInventoryWarehouse(rows)?.id, 'ffffffff-ffff-4fff-8fff-ffffffffffff');
    assert.equal(
        pickPreferredInventoryWarehouse([{ id: '00000000-0000-4000-8000-000000000001', code: 'OTRA' }])?.id,
        '00000000-0000-4000-8000-000000000001'
    );
    assert.equal(pickPreferredInventoryWarehouse([]), null);
});

test('buildWorldOfficePayrollEntries routes ADMINISTRATIVO to 510506 and BODEGA/OPERATIVO to 520506', () => {
    const accountMap: WoAccountMapRow[] = [
        { concept_code: 'SALARIO_BASE', cost_center_scope: 'ADMIN', puc_account: '510506', entry_type: 'debit', third_party_mode: 'collaborator' },
        { concept_code: 'SALARIO_BASE', cost_center_scope: 'OPERACIONES', puc_account: '520506', entry_type: 'debit', third_party_mode: 'collaborator' },
        { concept_code: 'SALARIOS_POR_PAGAR', cost_center_scope: 'ALL', puc_account: '250505', entry_type: 'credit', third_party_mode: 'collaborator' },
    ];
    const collaboratorsById = new Map([
        ['c1', { contact_name: 'Ana Admin', document_id: '1001', cost_center: 'ADMINISTRATIVO' }],
        ['c2', { contact_name: 'Beto Bodega', document_id: '1002', cost_center: 'BODEGA' }],
        ['c3', { contact_name: 'Carlos Op', document_id: '1003', cost_center: 'OPERATIVO' }],
    ]);
    const slips = [
        { collaborator_id: 'c1', collaborator_name: 'Ana Admin', document_id: '1001', cost_center: 'ADMINISTRATIVO', contract_type: 'termino_indefinido', salary_period: 1500000, net_pay: 1500000 },
        { collaborator_id: 'c2', collaborator_name: 'Beto Bodega', document_id: '1002', cost_center: 'BODEGA', contract_type: 'termino_indefinido', salary_period: 1000000, net_pay: 1000000 },
        { collaborator_id: 'c3', collaborator_name: 'Carlos Op', document_id: '1003', cost_center: 'OPERATIVO', contract_type: 'termino_indefinido', salary_period: 1200000, net_pay: 1200000 },
    ];

    const result = buildWorldOfficePayrollEntries({
        slips,
        collaboratorsById,
        accountMap,
        ssEntities: [],
        company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
        periodLabel: '2026-12 Q2',
    });

    const salaryDebits = result.entries.filter((e) => e.concept_code === 'SALARIO_BASE');
    assert.equal(salaryDebits.length, 3);
    assert.equal(salaryDebits[0].puc_account, '510506');
    assert.equal(salaryDebits[1].puc_account, '520506');
    assert.equal(salaryDebits[2].puc_account, '520506');
    assert.equal(result.totalDebit, 3700000);
    assert.equal(result.totalCredit, 3700000);
});

test('listActiveInventoryWarehouses and resolveDefaultInventoryWarehouseId enforce active+inventory filters and prefer BODEGA_PRINCIPAL', async () => {
    const recordedEq: Array<[string, unknown]> = [];
    let recordedOrder: [string, boolean] | null = null;
    const rows: ActiveInventoryWarehouse[] = [
        { id: '00000000-0000-4000-8000-000000000001', name: 'Planta Secundaria', code: 'PLANTA_2', location: 'Norte', is_active: true, is_inventory_enabled: true },
        { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: 'Bodega Principal', code: 'BODEGA_PRINCIPAL', location: 'Principal', is_active: true, is_inventory_enabled: true },
    ];

    const builder: WarehouseFilterQuery = {
        eq: (col: string, val: unknown) => {
            recordedEq.push([col, val]);
            return builder;
        },
        order: (col: string, opts: { ascending: boolean }) => {
            recordedOrder = [col, opts.ascending];
            return Promise.resolve({ data: rows, error: null });
        },
    };
    const fakeClient: WarehouseReaderClient = {
        from: (table: 'warehouses') => {
            assert.equal(table, 'warehouses');
            return {
                select: () => builder,
            };
        },
    };

    const listed = await listActiveInventoryWarehouses(fakeClient);
    assert.equal(listed.length, 2);
    assert.deepEqual(recordedEq, [
        ['is_active', true],
        ['is_inventory_enabled', true],
    ]);
    assert.deepEqual(recordedOrder, ['id', true]);

    const preferredId = await resolveDefaultInventoryWarehouseId(fakeClient);
    assert.equal(preferredId, 'ffffffff-ffff-4fff-8fff-ffffffffffff');
});
