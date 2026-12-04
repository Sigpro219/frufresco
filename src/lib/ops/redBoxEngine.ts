export type RedBoxOriginStage =
  | 'transporte'
  | 'rectificar'
  | 'alistar'
  | 'recepcion'
  | 'inventario'
  | 'recogida';

export type RedBoxStage = RedBoxOriginStage | 'compras' | 'cerrado';

export type RedBoxStatus =
  | 'open_quarantine'
  | 'replacement_requested'
  | 'returned_to_provider'
  | 'scrapped_merma'
  | 'cleared_ok';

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
  | 'cleared_ok';

export interface CreateRedBoxInput {
  productId: string;
  quantity: number;
  unit?: string;
  originStage: RedBoxOriginStage;
  targetUpstreamStage?: RedBoxStage;
  reason: RedBoxReason;
  notes?: string | null;
  evidenceUrl?: string | null;
  orderId?: string | null;
  orderItemId?: string | null;
  purchaseId?: string | null;
  providerId?: string | null;
  warehouseId?: string | null;
  quarantineFromAvailableStock?: boolean;
}

export interface TransitionRedBoxInput {
  toStage: RedBoxStage;
  action: RedBoxAction;
  notes?: string | null;
}

export const RED_BOX_STAGE_LABELS: Record<RedBoxStage, string> = {
  transporte: 'Transporte',
  rectificar: 'Rectificar',
  alistar: 'Alistar',
  recepcion: 'Recepción',
  inventario: 'Inventario',
  recogida: 'Recogida',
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
  scrapped_merma: 'Merma Autorizada',
  cleared_ok: 'Liberado OK',
};

export const UPSTREAM_STAGE_MAP: Record<RedBoxStage, RedBoxStage[]> = {
  transporte: ['rectificar', 'alistar'],
  rectificar: ['alistar', 'recepcion', 'inventario'],
  alistar: ['recepcion', 'inventario'],
  recepcion: ['recogida', 'compras'],
  inventario: ['recepcion', 'compras'],
  recogida: ['compras'],
  compras: [],
  cerrado: [],
};

export const CLOSING_ACTIONS: RedBoxAction[] = [
  'replacement_triggered',
  'returned_provider',
  'scrapped_merma',
  'cleared_ok',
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
    case 'cleared_ok':
      return { status: 'cleared_ok', currentStage: 'cerrado', isClosed: true };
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
