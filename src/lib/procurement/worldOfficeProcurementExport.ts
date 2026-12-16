import * as XLSX from 'xlsx';
import { addBogotaDays } from '@/lib/dateUtils';

/**
 * Arreglo exacto de 45 columnas ordenadas (posiciones 0..44) para WorldOffice Desktop
 * Hoja: 'Encab + Movim.Inven LOTES' (Documento Equivalente / Soporte FC / DSI / EQ).
 * Independiente de src/lib/worldOfficeExport.ts (44 cols FV/NC Ventas, READ-ONLY LOCK).
 */
export const WORLD_OFFICE_PURCHASES_45_COLUMNS = [
  'Encab: Empresa',
  'Encab: Tipo Documento',
  'Encab: Prefijo',
  'Encab: Documento Número',
  'Encab: Fecha',
  'Encab: Tercero Interno',
  'Encab: Tercero Externo',
  'Encab: Pref Dto Ext',
  'Encab: No. Dto Ext',
  'Encab: Nota',
  'Encab: FormaPago',
  'Encab: Verificado',
  'Encab: Anulado',
  'Encab: Fecha Emision',
  'Encab: Personalizado 1',
  'Encab: Personalizado 2',
  'Encab: Personalizado 3',
  'Encab: Personalizado 4',
  'Encab: Personalizado 5',
  'Encab: Personalizado 6',
  'Encab: Personalizado 7',
  'Encab: Personalizado 8',
  'Encab: Personalizado 9',
  'Encab: Personalizado 10',
  'Encab: Personalizado 11',
  'Encab: Personalizado 12',
  'Encab: Personalizado 13',
  'Encab: Personalizado 14',
  'Encab: Personalizado 15',
  'Encab: Importacion',
  'Encab: Sucursal',
  'Encab: Clasificación',
  'Detalle: Producto',
  'Detalle: Bodega',
  'Detalle: UnidadDeMedida',
  'Detalle: Cantidad',
  'Detalle: IVA',
  'Detalle: Valor Unitario',
  'Detalle: Descuento',
  'Detalle: Vencimiento',
  'Detalle: Nota',
  'Detalle: Centro costos',
  'Detalle: Personalizado1',
  'Detalle: Lote',
  'Detalle: Código Centro Costos',
] as const;

export interface WorldOfficeProcurementRowInput {
  dsiNumber: number;
  eqNumber: number;
  deliveryDate: string; // YYYY-MM-DD (America/Bogota)
  providerTaxId: string | number;
  paymentMethod: 'cash' | 'credit';
  creditDays?: number | null;
  paymentCondition?: string | null;
  productCode: string | number; // products.accounting_id o puc_code (ej. 523550) - NUNCA SKU
  unitOfMeasure: 'kg' | 'Und.';
  quantity: number;
  totalLine: number;
  conceptLabel?: string | null; // Para servicios/gastos: ej. TRANSPORTE
  scope: 'products' | 'services';
  internalThirdParty?: string; // Default '456282'
  companyName?: string; // Default 'INVESTMENTS CORTES SAS'
}

/**
 * Convierte una fecha calendario 'YYYY-MM-DD' en número serial de Excel (sistema 1900, compatible WorldOffice).
 */
export function bogotaDateToExcelSerial(dateStr: string): number {
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  const [y, m, d] = parts;
  const utcMs = Date.UTC(y, m - 1, d);
  const epochMs = Date.UTC(1899, 11, 30);
  return Math.round((utcMs - epochMs) / 86400000);
}

/**
 * Formatea 'YYYY-MM-DD' a 'DD/MM/YYYY' sin conversión UTC.
 */
export function formatBogotaDmy(dateStr: string): string {
  const [y, m, d] = String(dateStr || '').split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

/**
 * Resuelve los días de crédito efectivos del proveedor:
 * COALESCE(credit_days > 0, primer número en payment_condition, 0)
 */
export function resolveProviderCreditDays(
  creditDays?: number | null,
  paymentCondition?: string | null
): number {
  const explicit = Number(creditDays);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  const match = String(paymentCondition || '').match(/\d+/);
  if (match) {
    const parsed = parseInt(match[0], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Limpia el NIT/Cédula numérico sin dígito de verificación ni caracteres no numéricos cuando es posible.
 */
export function cleanTaxIdForWorldOffice(rawTaxId: string | number): string | number {
  const raw = String(rawTaxId || '').trim();
  if (!raw) return '';
  const beforeDash = raw.split('-')[0].replace(/[^\d]/g, '');
  if (beforeDash && /^\d+$/.test(beforeDash)) {
    const asNum = Number(beforeDash);
    return Number.isSafeInteger(asNum) ? asNum : beforeDash;
  }
  return raw;
}

export function buildWorldOfficeProcurementRows(
  items: WorldOfficeProcurementRowInput[]
): Record<string, string | number>[] {
  return items.map((item) => {
    const fechaSerial = bogotaDateToExcelSerial(item.deliveryDate);
    const isCredit = item.paymentMethod === 'credit';
    const effectiveCreditDays = isCredit
      ? resolveProviderCreditDays(item.creditDays, item.paymentCondition)
      : 0;
    const dueDateStr =
      isCredit && effectiveCreditDays > 0
        ? addBogotaDays(item.deliveryDate, effectiveCreditDays)
        : item.deliveryDate;
    const vencimientoSerial = bogotaDateToExcelSerial(dueDateStr);

    const qty = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
    const total = Number(item.totalLine) >= 0 ? Number(item.totalLine) : 0;
    // Precisión decimal completa para que Cantidad × Valor Unitario = Total exacto
    const unitValue = total / qty;

    const noteText =
      item.scope === 'services'
        ? `EQ-${item.eqNumber} - ${String(item.conceptLabel || 'SERVICIO').toUpperCase()} - PAGOS`
        : `EQ-${item.eqNumber} - ENTREGA DIA ${formatBogotaDmy(item.deliveryDate)} - PAGOS`;

    const prodNumeric = Number(item.productCode);
    const prodCell: string | number =
      Number.isFinite(prodNumeric) && prodNumeric > 0 ? prodNumeric : String(item.productCode || '');

    return {
      'Encab: Empresa': item.companyName || 'INVESTMENTS CORTES SAS',
      'Encab: Tipo Documento': 'FC',
      'Encab: Prefijo': 'DSI',
      'Encab: Documento Número': item.dsiNumber,
      'Encab: Fecha': fechaSerial,
      'Encab: Tercero Interno': Number(item.internalThirdParty || '456282') || '456282',
      'Encab: Tercero Externo': cleanTaxIdForWorldOffice(item.providerTaxId),
      'Encab: Pref Dto Ext': 'EQ',
      'Encab: No. Dto Ext': item.eqNumber,
      'Encab: Nota': noteText,
      'Encab: FormaPago': isCredit ? 'Credito' : 'Contado',
      'Encab: Verificado': '',
      'Encab: Anulado': '',
      'Encab: Fecha Emision': fechaSerial,
      'Encab: Personalizado 1': '',
      'Encab: Personalizado 2': '',
      'Encab: Personalizado 3': '',
      'Encab: Personalizado 4': '',
      'Encab: Personalizado 5': '',
      'Encab: Personalizado 6': '',
      'Encab: Personalizado 7': '',
      'Encab: Personalizado 8': '',
      'Encab: Personalizado 9': '',
      'Encab: Personalizado 10': '',
      'Encab: Personalizado 11': '',
      'Encab: Personalizado 12': '',
      'Encab: Personalizado 13': '',
      'Encab: Personalizado 14': '',
      'Encab: Personalizado 15': '',
      'Encab: Importacion': '',
      'Encab: Sucursal': '',
      'Encab: Clasificación': '',
      'Detalle: Producto': prodCell,
      'Detalle: Bodega': 'Principal',
      'Detalle: UnidadDeMedida': item.unitOfMeasure,
      'Detalle: Cantidad': qty,
      'Detalle: IVA': 0,
      'Detalle: Valor Unitario': unitValue,
      'Detalle: Descuento': 0,
      'Detalle: Vencimiento': vencimientoSerial,
      'Detalle: Nota': noteText,
      'Detalle: Centro costos': '',
      'Detalle: Personalizado1': '',
      'Detalle: Lote': '',
      'Detalle: Código Centro Costos': '',
    };
  });
}

export function buildWorldOfficeProcurementWorkbook(
  items: WorldOfficeProcurementRowInput[]
): XLSX.WorkBook {
  const rows = buildWorldOfficeProcurementRows(items);
  const ws = XLSX.utils.json_to_sheet(rows, {
    header: [...WORLD_OFFICE_PURCHASES_45_COLUMNS],
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Encab + Movim.Inven LOTES');
  return wb;
}

export function downloadWorldOfficeProcurementXlsx(
  items: WorldOfficeProcurementRowInput[],
  filename: string
): void {
  const wb = buildWorldOfficeProcurementWorkbook(items);
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}
