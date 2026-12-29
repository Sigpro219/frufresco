import { checkUserPermission, type PermissionProfileLike, type RoleConfigLike } from '@/lib/auth/permissionUtils';

export type MatrixRowKind = 'view_edit' | 'toggle' | 'sysadmin_only';
export type MatrixAccessLevel = 'none' | 'view' | 'edit' | 'access';

export interface MatrixSubScope {
  id: string;
  label: string;
}

export interface MatrixRowDefinition {
  id: string;
  area: string;
  label: string;
  description: string;
  kind: MatrixRowKind;
  baseKey: string;
  viewKey?: string;
  editKey?: string;
  subScopes?: MatrixSubScope[];
  emitBaseKeyWhenAllSelected?: boolean;
}

export interface EvaluatedMatrixRow {
  level: MatrixAccessLevel;
  activeSubScopes: string[];
  isCustomized: boolean;
  roleLevel: MatrixAccessLevel;
  roleSubScopes: string[];
}

export const PERMISSION_MATRIX_ROWS: MatrixRowDefinition[] = [
  {
    id: 'admin.products.catalog',
    area: '1. Panel Admin y Catálogos',
    label: 'Catálogo Web (B2C)',
    description: 'Precios B2C, visibilidad en tienda y recetas.',
    kind: 'view_edit',
    baseKey: 'admin.products.catalog',
    viewKey: 'admin.products.catalog.view',
    editKey: 'admin.products.catalog.edit',
  },
  {
    id: 'admin.products.master',
    area: '1. Panel Admin y Catálogos',
    label: 'Maestro SKU (Fichas Técnicas)',
    description: 'Jerarquía Padre/Hijo, unidades y sublista de compra.',
    kind: 'view_edit',
    baseKey: 'admin.products.master',
    viewKey: 'admin.products.master.view',
    editKey: 'admin.products.master.edit',
  },
  {
    id: 'admin.clients',
    area: '1. Panel Admin y Catálogos',
    label: 'Clientes & CRM',
    description: 'Aprobación, sedes, datos fiscales y portal B2B.',
    kind: 'view_edit',
    baseKey: 'admin.clients',
    viewKey: 'admin.clients.view',
    editKey: 'admin.clients.edit',
  },
  {
    id: 'admin.procurement.providers',
    area: '1. Panel Admin y Catálogos',
    label: 'Maestro de Proveedores',
    description: 'Fichas de proveedores y puestos en plaza.',
    kind: 'view_edit',
    baseKey: 'admin.procurement.providers',
    viewKey: 'admin.procurement.providers.view',
    editKey: 'admin.procurement.providers.edit',
  },
  {
    id: 'admin.dashboard.settings',
    area: '1. Panel Admin y Catálogos',
    label: 'Configuración Global',
    description: 'Horarios de corte, receso vacacional y recetas típicas.',
    kind: 'view_edit',
    baseKey: 'admin.dashboard.settings',
    viewKey: 'admin.dashboard.settings.view',
    editKey: 'admin.dashboard.settings.edit',
  },
  {
    id: 'admin.dashboard.governance',
    area: '1. Panel Admin y Catálogos',
    label: 'Gobernanza y Auditoría (/admin/audit)',
    description: 'Acceso exclusivo para roles Admin / SysAdmin.',
    kind: 'sysadmin_only',
    baseKey: 'admin.dashboard.audit',
  },
  {
    id: 'admin.orders',
    area: '2. Pedidos y Despacho',
    label: 'Pedidos (Historial, Crear y Cargue)',
    description: 'Gestión de órdenes, correos y cargue operativo.',
    kind: 'toggle',
    baseKey: 'admin.orders',
    subScopes: [
      { id: 'admin.orders.history', label: 'Historial' },
      { id: 'admin.orders.create', label: 'Nuevo Pedido' },
      { id: 'admin.orders.loading', label: 'Cargue / Despacho' },
    ],
  },
  {
    id: 'admin.commercial',
    area: '3. Comercial y Finanzas',
    label: 'Comercial (Cotizaciones, Acuerdos y Costos)',
    description: 'Gestión comercial B2B y márgenes.',
    kind: 'toggle',
    baseKey: 'admin.commercial',
    subScopes: [
      { id: 'admin.commercial.quotes', label: 'Cotizaciones' },
      { id: 'admin.commercial.agreements', label: 'Acuerdos' },
      { id: 'admin.commercial.cost-matrix', label: 'Matriz Costos' },
      { id: 'admin.commercial.campaigns', label: 'Campañas' },
      { id: 'admin.commercial.reports', label: 'Reportes Comerciales' },
    ],
  },
  {
    id: 'admin.commercial.billing',
    area: '3. Comercial y Finanzas',
    label: 'Facturación y Cartera',
    description: 'Cortes de facturación, cartera y configuración de crédito.',
    kind: 'toggle',
    baseKey: 'admin.commercial.billing',
    subScopes: [
      { id: 'admin.commercial.billing.invoicing', label: 'Facturación' },
      { id: 'admin.commercial.billing.portfolio', label: 'Cartera' },
      { id: 'admin.commercial.billing.config', label: 'Config. Crédito' },
    ],
  },
  {
    id: 'admin.commercial.inventory',
    area: '3. Comercial y Finanzas',
    label: 'Control de Inventarios (Kardex)',
    description: 'Stocks en vivo, movimientos, conteos y novedades.',
    kind: 'toggle',
    baseKey: 'admin.commercial.inventory',
    subScopes: [
      { id: 'admin.commercial.inventory.stock', label: 'Stock en Vivo' },
      { id: 'admin.commercial.inventory.movements', label: 'Kardex' },
      { id: 'admin.commercial.inventory.random_tasks', label: 'Conteos Cíclicos' },
      { id: 'admin.commercial.inventory.novedades', label: 'Novedades Piso' },
    ],
  },
  {
    id: 'admin.procurement',
    area: '4. Compras y Tesorería',
    label: 'Compras Bodega, Tesorería y Caja',
    description: 'Planillas de compra, conciliación bancaria y World Office.',
    kind: 'toggle',
    baseKey: 'admin.procurement',
    subScopes: [
      { id: 'admin.procurement.treasury', label: 'Tesorería' },
      { id: 'admin.procurement.cash', label: 'Caja Menor' },
      { id: 'admin.procurement.export', label: 'Exportador WO' },
      { id: 'admin.procurement.expenses', label: 'Gastos Operativos' },
    ],
  },
  {
    id: 'admin.transport',
    area: '5. Transporte y Logística',
    label: 'Torre de Control y Rutas',
    description: 'Planeador de rutas, vehículos y seguimiento.',
    kind: 'view_edit',
    baseKey: 'admin.transport',
    viewKey: 'admin.transport.view',
    editKey: 'admin.transport.edit',
  },
  {
    id: 'admin.hr',
    area: '6. Talento Humano y Estrategia',
    label: 'Talento Humano (RRHH)',
    description: 'Roles granulares de Talento Humano, nómina y auditoría.',
    kind: 'toggle',
    baseKey: 'admin.hr',
    emitBaseKeyWhenAllSelected: false,
    subScopes: [
      { id: 'admin.hr.manager', label: 'Jefe TH (Cierre/Config)' },
      { id: 'admin.hr.assistant', label: 'Auxiliar TH (Operación)' },
      { id: 'admin.hr.auditor', label: 'Revisor TH (Solo Lectura)' },
      { id: 'admin.hr.overtime.approve', label: 'Aprobar Extras (Temp.)' },
    ],
  },
  {
    id: 'admin.customer-service',
    area: '6. Talento Humano y Estrategia',
    label: 'Atención al Cliente (PQR)',
    description: 'Gestión de pqrs y garantías.',
    kind: 'toggle',
    baseKey: 'admin.customer-service',
  },
  {
    id: 'admin.strategy',
    area: '6. Talento Humano y Estrategia',
    label: 'Inteligencia & Estrategia',
    description: 'Tableros gerenciales y analítica.',
    kind: 'toggle',
    baseKey: 'admin.strategy',
  },
  {
    id: 'ops.compras',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Compras (Móvil Plaza)',
    description: 'Listas de compra en Corabastos por comprador/sublista.',
    kind: 'toggle',
    baseKey: 'ops.compras',
    subScopes: [
      { id: 'ops.compras.category:DESPENSA', label: 'Despensa' },
      { id: 'ops.compras.category:FRUTA SELECCIONADA', label: 'Fruta Seleccionada' },
      { id: 'ops.compras.category:HORTALIZA SELECCIONADA', label: 'Hortaliza Seleccionada' },
      { id: 'ops.compras.category:PEDIDOS GINGER', label: 'Pedidos Ginger' },
      { id: 'ops.compras.category:PEDIDOS JULIO', label: 'Pedidos Julio' },
      { id: 'ops.compras.category:PEDIDOS NELSON', label: 'Pedidos Nelson' },
      { id: 'ops.compras.category:PLATANOS', label: 'Plátanos' },
      { id: 'ops.compras.category:TOMATE', label: 'Tomate' },
      { id: 'ops.compras.category:TUBERCULOS - PAPA', label: 'Tubérculos - Papa' },
      { id: 'ops.compras.category:VERDURAS', label: 'Verduras' },
    ],
  },
  {
    id: 'ops.recogida',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Recogida Zorritos',
    description: 'Despacho y recogida en plaza.',
    kind: 'toggle',
    baseKey: 'ops.recogida',
    subScopes: [
      { id: 'ops.recogida.category:FRUTAS', label: 'Frutas' },
      { id: 'ops.recogida.category:OTROS', label: 'Otros' },
      { id: 'ops.recogida.dispatch', label: 'Despacho' },
      { id: 'ops.recogida.settings', label: 'Ajustes Recogida' },
    ],
  },
  {
    id: 'ops.recepcion',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Recepción Bodega',
    description: 'Ingreso de mercancía a bodega principal.',
    kind: 'toggle',
    baseKey: 'ops.recepcion',
    subScopes: [
      { id: 'ops.recepcion.category:FRUTAS', label: 'Frutas' },
      { id: 'ops.recepcion.category:VERDURAS', label: 'Verduras' },
      { id: 'ops.recepcion.category:HORTALIZAS', label: 'Hortalizas' },
      { id: 'ops.recepcion.category:TUBERCULOS', label: 'Tubérculos' },
    ],
  },
  {
    id: 'ops.picking',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Alistamiento (Picking)',
    description: 'Células de alistamiento y pesaje.',
    kind: 'toggle',
    baseKey: 'ops.picking',
  },
  {
    id: 'ops.gastos',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Gastos en Campo',
    description: 'Registro de gastos operativos y caja menor.',
    kind: 'toggle',
    baseKey: 'ops.gastos',
  },
  {
    id: 'ops.roles.delegate',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Delegar Roles Temporales',
    description: 'Permite otorgar backups operativos temporales entre colaboradores.',
    kind: 'toggle',
    baseKey: 'ops.roles.delegate',
  },
];

const MATRIX_MANAGED_KEYS = new Set<string>(
  PERMISSION_MATRIX_ROWS.flatMap((row) => [
    row.baseKey,
    ...(row.viewKey ? [row.viewKey] : []),
    ...(row.editKey ? [row.editKey] : []),
    ...(row.subScopes ? row.subScopes.map((s) => s.id) : []),
  ])
);

function stripRulePrefix(rule: string): string {
  return String(rule || '').replace(/(?:#until:|#exp:|@until:|#expires:)[\w\-:.]+/gi, '').replace(/^[-+]/, '').trim();
}

function hasTemporalSuffix(rule: string): boolean {
  return /(?:#until:|#exp:|@until:|#expires:)[\w\-:.]+/i.test(String(rule || ''));
}

export function hasWildcardPermission(perms: string[] | null | undefined): boolean {
  if (!Array.isArray(perms)) return false;
  return perms.some((p) => {
    if (!p || p.startsWith('-') || hasTemporalSuffix(p)) return false;
    const clean = stripRulePrefix(p);
    return clean === '*' || clean === 'admin';
  });
}

export function isManagedMatrixToken(rule: string): boolean {
  if (!rule || hasTemporalSuffix(rule)) return false;
  const clean = stripRulePrefix(rule);
  if (clean === '*' || clean === 'admin') return false;
  if (MATRIX_MANAGED_KEYS.has(clean)) return true;
  return Array.from(MATRIX_MANAGED_KEYS).some((k) => clean.startsWith(k + '.') || clean.startsWith(k + ':'));
}

export function extractPassthroughTokens(perms: string[] | null | undefined): string[] {
  if (!Array.isArray(perms)) return [];
  return perms.filter((p) => {
    if (!p) return false;
    const clean = stripRulePrefix(p);
    if (!p.startsWith('-') && (clean === '*' || clean === 'admin')) return false;
    return !isManagedMatrixToken(p);
  });
}

function getRowEffectiveState(
  row: MatrixRowDefinition,
  profile: PermissionProfileLike,
  rolesConfig: RoleConfigLike[]
): { level: MatrixAccessLevel; subScopes: string[] } {
  if (row.kind === 'sysadmin_only') {
    const isAdmin = ['admin', 'sys_admin'].includes(String(profile.role || '').trim().toLowerCase());
    return { level: isAdmin ? 'access' : 'none', subScopes: [] };
  }

  if (row.kind === 'view_edit') {
    const canEdit = checkUserPermission(profile, row.editKey || `${row.baseKey}.edit`, rolesConfig);
    if (canEdit) return { level: 'edit', subScopes: [] };
    const canView = checkUserPermission(profile, row.viewKey || `${row.baseKey}.view`, rolesConfig);
    return { level: canView ? 'view' : 'none', subScopes: [] };
  }

  const hasBase = checkUserPermission(profile, row.baseKey, rolesConfig);
  if (!row.subScopes || row.subScopes.length === 0) {
    return { level: hasBase ? 'access' : 'none', subScopes: [] };
  }

  const activeSubScopes = row.subScopes
    .filter((s) => checkUserPermission(profile, s.id, rolesConfig))
    .map((s) => s.id);
  const level: MatrixAccessLevel = hasBase || activeSubScopes.length > 0 ? 'access' : 'none';
  return { level, subScopes: activeSubScopes };
}

export function evaluateMatrixRow(
  row: MatrixRowDefinition,
  profile: PermissionProfileLike,
  rolesConfig: RoleConfigLike[]
): EvaluatedMatrixRow {
  const effective = getRowEffectiveState(row, profile, rolesConfig);
  const roleOnly = getRowEffectiveState(row, { role: profile.role, custom_permissions: [] }, rolesConfig);
  const sameLevel = effective.level === roleOnly.level;
  const sameScopes =
    effective.subScopes.length === roleOnly.subScopes.length &&
    effective.subScopes.every((s) => roleOnly.subScopes.includes(s));

  return {
    level: effective.level,
    activeSubScopes: effective.subScopes,
    roleLevel: roleOnly.level,
    roleSubScopes: roleOnly.subScopes,
    isCustomized: !(sameLevel && sameScopes),
  };
}

function getKeysForRowState(
  row: MatrixRowDefinition,
  level: MatrixAccessLevel,
  subScopes: string[]
): { allows: string[]; denies: string[] } {
  if (row.kind === 'sysadmin_only') return { allows: [], denies: [] };

  if (row.kind === 'view_edit') {
    const viewKey = row.viewKey || `${row.baseKey}.view`;
    const editKey = row.editKey || `${row.baseKey}.edit`;
    if (level === 'edit') return { allows: [viewKey, editKey], denies: [] };
    if (level === 'view') return { allows: [viewKey], denies: [editKey] };
    return { allows: [], denies: [row.baseKey, viewKey, editKey] };
  }

  if (level === 'none') {
    return {
      allows: [],
      denies: [row.baseKey, ...(row.subScopes ? row.subScopes.map((s) => s.id) : [])],
    };
  }

  if (!row.subScopes || row.subScopes.length === 0) {
    return { allows: [row.baseKey], denies: [] };
  }

  const selected = subScopes.length > 0 ? subScopes : row.subScopes.map((s) => s.id);
  const unselected = row.subScopes.map((s) => s.id).filter((id) => !selected.includes(id));
  const emitBase = row.emitBaseKeyWhenAllSelected !== false;
  const allows = unselected.length === 0 && emitBase ? [row.baseKey, ...selected] : [...selected];
  return { allows, denies: unselected };
}

export function applyMatrixRowChange(params: {
  currentCustomPerms: string[];
  role: string;
  rolesConfig: RoleConfigLike[];
  row: MatrixRowDefinition;
  nextLevel: MatrixAccessLevel;
  nextSubScopes?: string[];
}): string[] {
  const { currentCustomPerms, role, rolesConfig, row, nextLevel, nextSubScopes = [] } = params;
  const passthrough = extractPassthroughTokens(currentCustomPerms);
  const currentProfile: PermissionProfileLike = { role, custom_permissions: currentCustomPerms };
  const roleBaseProfile: PermissionProfileLike = { role, custom_permissions: [] };

  const diffTokens: string[] = [];

  for (const r of PERMISSION_MATRIX_ROWS) {
    if (r.kind === 'sysadmin_only') continue;

    const targetState =
      r.id === row.id
        ? { level: nextLevel, subScopes: nextSubScopes }
        : getRowEffectiveState(r, currentProfile, rolesConfig);

    const roleState = getRowEffectiveState(r, roleBaseProfile, rolesConfig);

    const sameLevel = targetState.level === roleState.level;
    const sameScopes =
      targetState.subScopes.length === roleState.subScopes.length &&
      targetState.subScopes.every((s) => roleState.subScopes.includes(s));

    if (sameLevel && sameScopes) continue;

    const targetKeys = getKeysForRowState(r, targetState.level, targetState.subScopes);
    const roleKeys = getKeysForRowState(r, roleState.level, roleState.subScopes);

    for (const k of targetKeys.allows) {
      if (!roleKeys.allows.includes(k)) diffTokens.push(`+${k}`);
    }
    for (const k of targetKeys.denies) {
      if (roleKeys.allows.includes(k) || roleState.level !== 'none') {
        diffTokens.push(`-${k}`);
      }
    }
  }

  return Array.from(new Set([...passthrough, ...diffTokens]));
}

export function resetMatrixRowToRole(params: {
  currentCustomPerms: string[];
  role: string;
  rolesConfig: RoleConfigLike[];
  row: MatrixRowDefinition;
}): string[] {
  const roleState = getRowEffectiveState(params.row, { role: params.role, custom_permissions: [] }, params.rolesConfig);
  return applyMatrixRowChange({
    currentCustomPerms: params.currentCustomPerms,
    role: params.role,
    rolesConfig: params.rolesConfig,
    row: params.row,
    nextLevel: roleState.level,
    nextSubScopes: roleState.subScopes,
  });
}

export function applyRoleTemplateMatrixChange(params: {
  currentRolePerms: string[];
  row: MatrixRowDefinition;
  nextLevel: MatrixAccessLevel;
  nextSubScopes?: string[];
}): string[] {
  const { currentRolePerms, row, nextLevel, nextSubScopes = [] } = params;
  const passthrough = extractPassthroughTokens(currentRolePerms);
  const roleProfile: PermissionProfileLike = { role: '__TEMPLATE__', custom_permissions: currentRolePerms };
  const tokens: string[] = [];

  for (const r of PERMISSION_MATRIX_ROWS) {
    if (r.kind === 'sysadmin_only') continue;
    const state =
      r.id === row.id
        ? { level: nextLevel, subScopes: nextSubScopes }
        : getRowEffectiveState(r, roleProfile, []);

    if (r.kind === 'view_edit') {
      if (state.level === 'edit') {
        tokens.push(r.viewKey || `${r.baseKey}.view`, r.editKey || `${r.baseKey}.edit`);
      } else if (state.level === 'view') {
        tokens.push(r.viewKey || `${r.baseKey}.view`);
      }
    } else if (state.level === 'access') {
      if (!r.subScopes || r.subScopes.length === 0) {
        tokens.push(r.baseKey);
      } else {
        const selected = state.subScopes.length > 0 ? state.subScopes : r.subScopes.map((s) => s.id);
        if (selected.length === r.subScopes.length && r.emitBaseKeyWhenAllSelected !== false) {
          tokens.push(r.baseKey);
        } else {
          tokens.push(...selected);
        }
      }
    }
  }

  return Array.from(new Set([...passthrough, ...tokens]));
}
