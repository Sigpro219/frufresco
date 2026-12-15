import type { PhysicalSheetType, TargetBalanceColumn } from './physical-sheet-parser';

export interface PhysicalSheetDocRecord {
  id: string;
  balance_date: string;
  sheet_type: PhysicalSheetType;
  target_columns: TargetBalanceColumn[];
  file_name: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  public_url: string;
  uploaded_by: string;
  created_at: string;
}

export function getTargetColumnsForSheetType(sheetType: PhysicalSheetType): TargetBalanceColumn[] {
  switch (sheetType) {
    case 'entrada':
      return ['G'];
    case 'inv_manual':
      return ['T'];
    case 'desperdicio':
    case 'pedidos_desperdicio':
      return ['Q', 'R'];
    case 'donaciones':
      return ['X'];
    case 'sobrepeso':
      return ['SP'];
    default:
      return [];
  }
}

export function getPhysicalSheetsSettingKey(balanceDate: string): string {
  return `daily_physical_sheets_${balanceDate.trim()}`;
}

export function parsePhysicalSheetDocs(raw: unknown): PhysicalSheetDocRecord[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is PhysicalSheetDocRecord => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Partial<PhysicalSheetDocRecord>;
    return (
      typeof rec.id === 'string' &&
      typeof rec.balance_date === 'string' &&
      typeof rec.file_name === 'string' &&
      typeof rec.public_url === 'string' &&
      Array.isArray(rec.target_columns)
    );
  });
}

export function groupPhysicalSheetDocsByColumn(
  docs: PhysicalSheetDocRecord[]
): Record<string, PhysicalSheetDocRecord[]> {
  const grouped: Record<string, PhysicalSheetDocRecord[]> = {};
  for (const doc of docs) {
    for (const col of doc.target_columns) {
      if (!grouped[col]) grouped[col] = [];
      grouped[col].push(doc);
    }
  }
  return grouped;
}
