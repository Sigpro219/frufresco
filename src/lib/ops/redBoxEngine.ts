export type RedBoxOriginStage =
  | 'transporte'
  | 'rectificar'
  | 'alistar'
  | 'recepcion'
  | 'inventario'
  | 'recogida'
  | 'devoluciones';

export type RedBoxStage = RedBoxOriginStage | 'compras' | 'cerrado';

export type RedBoxStatus =
  | 'open_quarantine'
  | 'replacement_requested'
  | 'returned_to_provider'
  | 'scrapped_merma'
  | 'cleaned_waste'
  | 'cleared_ok'
  | 'donated'
  | 'voided';

export type RedBoxReason =
  | 'calidad_fuera_estandar'
  | 'dano_manipulacion'
  | 'temperatura_maduracion'
  | 'faltante_empaque'
  | 'otro';

export type RedBoxAction =
  | 'created'
  | 'escalated_upstream'
  | 'replacement_triggered'
  | 'returned_provider'
  | 'scrapped_merma'
  | 'scrapped_cleaning'
  | 'cleared_ok'
  | 'donated'
  | 'voided';

export type RedBoxImputedResponsible =
  | 'proveedor'
  | 'bodega'
  | 'picking'
  | 'transporte'
  | 'comercial'
  | 'cliente';

export interface CreateRedBoxInput {
  productId: string;
  quantity: number;
  unit?: string;
  originStage: RedBoxOriginStage;
  targetUpstreamStage?: RedBoxStage;
  reason: RedBoxReason;
  notes?: string | null;
  evidenceUrl?: string | null;
  rcaCategoryL1?: string | null;
  rcaCategoryL2?: string | null;
  imputedResponsible?: RedBoxImputedResponsible | null;
  orderId?: string | null;
  orderItemId?: string | null;
  purchaseId?: string | null;
  providerId?: string | null;
  warehouseId?: string | null;
  billingReturnId?: string | null;
  pqrId?: string | null;
  quarantineFromAvailableStock?: boolean;
  isSandbox?: boolean;
}

export interface TransitionRedBoxInput {
  toStage: RedBoxStage;
  action: RedBoxAction;
  notes?: string | null;
  evidenceUrl?: string | null;
  rcaCategoryL1?: string | null;
  rcaCategoryL2?: string | null;
  imputedResponsible?: RedBoxImputedResponsible | null;
  isSandbox?: boolean;
}

export interface RedBoxDispositionBreakdown {
  total: number;
  openCount: number;
  closedCount: number;
  clearedOk: number;
  donated: number;
  scrappedMerma: number;
  cleanedWaste: number;
  returnedToProvider: number;
  replacementRequested: number;
  providerRecoveryRatePct: number | null;
}

export const RED_BOX_STAGE_LABELS: Record<RedBoxStage, string> = {
  transporte: 'Transporte',
  rectificar: 'Rectificar',
  alistar: 'Alistar',
  recepcion: 'Recepción',
  inventario: 'Inventario',
  recogida: 'Recogida',
  devoluciones: 'Devoluciones (Puente)',
  compras: 'Compras',
  cerrado: 'Cerrado',
};

export const RED_BOX_REASON_LABELS: Record<RedBoxReason, string> = {
  calidad_fuera_estandar: 'Calidad fuera de estándar',
  dano_manipulacion: 'Daño por manipulación',
  temperatura_maduracion: 'Temperatura / Maduración',
  faltante_empaque: 'Faltante o mal empaque',
  otro: 'Otro motivo',
};

export const RED_BOX_STATUS_LABELS: Record<RedBoxStatus, string> = {
  open_quarantine: 'En Cuarentena (Abierto)',
  replacement_requested: 'Reposición Solicitada',
  returned_to_provider: 'Devuelto a Proveedor',
  scrapped_merma: 'Merma / Avería (Col Q)',
  cleaned_waste: 'Basura / Descapote (Col R)',
  cleared_ok: 'Liberado OK',
  donated: 'Donado (Banco de Alimentos)',
  voided: 'Anulado (Revertido)',
};

export const UPSTREAM_STAGE_MAP: Record<RedBoxStage, RedBoxStage[]> = {
  transporte: ['rectificar', 'alistar'],
  rectificar: ['alistar', 'recepcion', 'inventario'],
  alistar: ['recepcion', 'inventario'],
  recepcion: ['recogida', 'compras'],
  inventario: ['recepcion', 'compras'],
  recogida: ['compras'],
  devoluciones: ['compras', 'inventario', 'recepcion'],
  compras: [],
  cerrado: [],
};

export const CLOSING_ACTIONS: RedBoxAction[] = [
  'replacement_triggered',
  'returned_provider',
  'scrapped_merma',
  'scrapped_cleaning',
  'cleared_ok',
  'donated',
  'voided',
];

/**
 * SPEC §8.3 Regla 5 & §9.4.3: Acciones de cierre con pérdida o imputación a tercero
 * que exigen evidencia fotográfica (`evidenceUrl`) + taxonomía RCA L1 + responsable imputado.
 */
export const EVIDENCE_AND_RCA_REQUIRED_ACTIONS: RedBoxAction[] = [
  'scrapped_merma',
  'scrapped_cleaning',
  'donated',
  'returned_provider',
];

export function resolveTransitionOutcome(
  action: RedBoxAction,
  toStage: RedBoxStage
): { status: RedBoxStatus; currentStage: RedBoxStage; isClosed: boolean } {
  switch (action) {
    case 'replacement_triggered':
      return { status: 'replacement_requested', currentStage: 'cerrado', isClosed: true };
    case 'returned_provider':
      return { status: 'returned_to_provider', currentStage: 'cerrado', isClosed: true };
    case 'scrapped_merma':
      return { status: 'scrapped_merma', currentStage: 'cerrado', isClosed: true };
    case 'scrapped_cleaning':
      return { status: 'cleaned_waste', currentStage: 'cerrado', isClosed: true };
    case 'cleared_ok':
      return { status: 'cleared_ok', currentStage: 'cerrado', isClosed: true };
    case 'donated':
      return { status: 'donated', currentStage: 'cerrado', isClosed: true };
    case 'voided':
      return { status: 'voided', currentStage: 'cerrado', isClosed: true };
    case 'created':
    case 'escalated_upstream':
    default:
      return { status: 'open_quarantine', currentStage: toStage, isClosed: false };
  }
}

export function isValidRedBoxTransition(params: {
  currentStage: RedBoxStage;
  toStage: RedBoxStage;
  action: RedBoxAction;
}): boolean {
  const { currentStage, toStage, action } = params;
  if (currentStage === 'cerrado') return false;
  if (CLOSING_ACTIONS.includes(action)) {
    return toStage === 'cerrado';
  }
  if (action === 'escalated_upstream') {
    return UPSTREAM_STAGE_MAP[currentStage]?.includes(toStage) ?? false;
  }
  return false;
}

/**
 * Escenario 614: Tasa de Contención Interna (%) = Kg raíz contenidos intramuros / (Kg intramuros + Kg extramuros calidad).
 * Retorna `null` cuando el denominador <= 0.
 */
export function computeInternalContainmentRate(
  intramurosRootKg: number,
  extramurosQualityKg: number
): number | null {
  const intra = Number.isFinite(intramurosRootKg) && intramurosRootKg > 0 ? intramurosRootKg : 0;
  const extra = Number.isFinite(extramurosQualityKg) && extramurosQualityKg > 0 ? extramurosQualityKg : 0;
  const denom = intra + extra;
  if (denom <= 0) return null;
  return Number(((intra / denom) * 100).toFixed(1));
}

/**
 * Escenario 614: Desglose determinístico de disposiciones de Caja Roja + Recuperación a Proveedor (%).
 */
export function computeRedBoxDispositionBreakdown(
  items: Array<{ status?: string | null }>
): RedBoxDispositionBreakdown {
  let openCount = 0;
  let clearedOk = 0;
  let donated = 0;
  let scrappedMerma = 0;
  let cleanedWaste = 0;
  let returnedToProvider = 0;
  let replacementRequested = 0;

  for (const item of items || []) {
    switch (item?.status) {
      case 'open_quarantine':
        openCount += 1;
        break;
      case 'cleared_ok':
        clearedOk += 1;
        break;
      case 'donated':
        donated += 1;
        break;
      case 'scrapped_merma':
        scrappedMerma += 1;
        break;
      case 'cleaned_waste':
        cleanedWaste += 1;
        break;
      case 'returned_to_provider':
        returnedToProvider += 1;
        break;
      case 'replacement_requested':
        replacementRequested += 1;
        break;
      default:
        break;
    }
  }

  const closedCount =
    clearedOk + donated + scrappedMerma + cleanedWaste + returnedToProvider + replacementRequested;
  const total = openCount + closedCount;
  const providerRecoveryRatePct =
    closedCount > 0 ? Number(((returnedToProvider / closedCount) * 100).toFixed(1)) : null;

  return {
    total,
    openCount,
    closedCount,
    clearedOk,
    donated,
    scrappedMerma,
    cleanedWaste,
    returnedToProvider,
    replacementRequested,
    providerRecoveryRatePct,
  };
}

/**
 * Calcula costo unitario y monto de reembolso parcial para devoluciones a proveedor
 * originadas en Caja Roja (sin anular la compra completa con voided_at).
 */
export function computePartialRefundAmount(params: {
  returnedQty: number;
  purchaseUnitCost?: number | null;
  purchaseTotalCost?: number | null;
  purchaseQuantity?: number | null;
}): { unitCost: number; refundAmount: number } {
  const retQty = Math.max(0, Number(params.returnedQty || 0));
  const explicitUnit = Number(params.purchaseUnitCost || 0);
  const purQty = Number(params.purchaseQuantity || 0);
  const purTotal = Number(params.purchaseTotalCost || 0);

  const unitCost =
    explicitUnit > 0
      ? explicitUnit
      : purQty > 0 && purTotal > 0
        ? Math.round((purTotal / purQty) * 100) / 100
        : 0;

  const refundAmount = Math.round(retQty * unitCost * 100) / 100;
  return { unitCost, refundAmount };
}
