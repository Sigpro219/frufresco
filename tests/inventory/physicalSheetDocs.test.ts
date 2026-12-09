import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPhysicalSheetsSettingKey,
  getTargetColumnsForSheetType,
  groupPhysicalSheetDocsByColumn,
  parsePhysicalSheetDocs,
  type PhysicalSheetDocRecord,
} from '../../src/lib/inventory/physicalSheetDocs';

test('getTargetColumnsForSheetType maps all 5 physical sheet types to exact Balance 24 columns', () => {
  assert.deepEqual(getTargetColumnsForSheetType('entrada'), ['G']);
  assert.deepEqual(getTargetColumnsForSheetType('inv_manual'), ['T']);
  assert.deepEqual(getTargetColumnsForSheetType('desperdicio'), ['Q', 'R']);
  assert.deepEqual(getTargetColumnsForSheetType('pedidos_desperdicio'), ['Q', 'R']);
  assert.deepEqual(getTargetColumnsForSheetType('donaciones'), ['X']);
});

test('parsePhysicalSheetDocs and groupPhysicalSheetDocsByColumn handle valid, JSON string, and corrupt inputs', () => {
  assert.equal(getPhysicalSheetsSettingKey('2026-12-09'), 'daily_physical_sheets_2026-12-09');
  assert.deepEqual(parsePhysicalSheetDocs('corrupt-json'), []);
  assert.deepEqual(parsePhysicalSheetDocs(null), []);

  const sample: PhysicalSheetDocRecord[] = [
    {
      id: 'doc-1',
      balance_date: '2026-12-09',
      sheet_type: 'entrada',
      target_columns: ['G'],
      file_name: 'llegada_muelle.pdf',
      mime_type: 'application/pdf',
      file_size: 120000,
      storage_path: 'physical-sheets/2026-12-09/entrada/123_llegada_muelle.pdf',
      public_url: 'https://example.com/1.pdf',
      uploaded_by: 'Yina Cortes',
      created_at: '2026-12-09T18:00:00.000Z',
    },
    {
      id: 'doc-2',
      balance_date: '2026-12-09',
      sheet_type: 'desperdicio',
      target_columns: ['Q', 'R'],
      file_name: 'mermas_tarde.jpg',
      mime_type: 'image/jpeg',
      file_size: 85000,
      storage_path: 'physical-sheets/2026-12-09/desperdicio/456_mermas_tarde.jpg',
      public_url: 'https://example.com/2.jpg',
      uploaded_by: 'Yina Cortes',
      created_at: '2026-12-09T19:00:00.000Z',
    },
  ];

  const parsed = parsePhysicalSheetDocs(JSON.stringify(sample));
  assert.equal(parsed.length, 2);
  const grouped = groupPhysicalSheetDocsByColumn(parsed);
  assert.equal(grouped.G?.length, 1);
  assert.equal(grouped.G?.[0]?.file_name, 'llegada_muelle.pdf');
  assert.equal(grouped.Q?.length, 1);
  assert.equal(grouped.R?.length, 1);
  assert.equal(grouped.T, undefined);
});
