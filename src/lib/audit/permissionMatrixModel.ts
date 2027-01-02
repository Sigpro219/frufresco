import { checkUserPermission, type PermissionProfileLike, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import {
  BILLING_LEGACY_TOKENS,
  BILLING_SUBPROCESS_KEYS,
  PORTFOLIO_SUBPROCESS_KEYS,
  checkBillingPermission,
} from '@/lib/billing/billingPermissions';

export type MatrixRowKind =
  | 'view_edit'
  | 'view_edit_approve'
  | 'toggle'
  | 'subprocesses_view_edit'
  | 'sysadmin_only';
export type MatrixAccessLevel = 'none' | 'view' | 'edit' | 'approve' | 'access';
export type SubprocessAccessLevel = 'none' | 'view' | 'edit';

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
  approveKey?: string;
  subScopes?: MatrixSubScope[];
  emitBaseKeyWhenAllSelected?: boolean;
}

export interface EvaluatedMatrixRow {
  level: MatrixAccessLevel;
  activeSubScopes: string[];
  subScopeLevels?: Record<string, SubprocessAccessLevel>;
  isCustomized: boolean;
  roleLevel: MatrixAccessLevel;
  roleSubScopes: string[];
  roleSubScopeLevels?: Record<string, SubprocessAccessLevel>;
  expiresAtIso: string | null;
  sourceKind: 'role' | 'custom' | 'pending' | 'none';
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
    description: 'Horarios de corte, receso vacacional, membretes y recetas.',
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
    label: 'Pedidos (Historial, Crear, Cargue y Contingencia)',
    description: 'Gestión de órdenes, correos, cargue operativo y conciliación.',
    kind: 'toggle',
    baseKey: 'admin.orders',
    subScopes: [
      { id: 'admin.orders.history', label: 'Historial' },
      { id: 'admin.orders.create', label: 'Nuevo Pedido' },
      { id: 'admin.orders.loading', label: 'Cargue / Despacho' },
      { id: 'admin.orders.contingency', label: 'Contingencia & Impresión' },
    ],
  },
  {
    id: 'admin.commercial',
    area: '3. Comercial y Finanzas',
    label: 'Comercial (Cotizaciones, Acuerdos, Costos y Pipeline)',
    description: 'Gestión comercial B2B, pipeline CRM, márgenes y ajustes.',
    kind: 'toggle',
    baseKey: 'admin.commercial',
    subScopes: [
      { id: 'admin.commercial.quotes', label: 'Cotizaciones' },
      { id: 'admin.commercial.agreements', label: 'Acuerdos' },
      { id: 'admin.commercial.cost-matrix', label: 'Matriz Costos' },
      { id: 'admin.commercial.campaigns', label: 'Campañas' },
      { id: 'admin.commercial.reports', label: 'Reportes Comerciales' },
      { id: 'admin.commercial.pipeline', label: 'Pipeline CRM' },
      { id: 'admin.commercial.settings', label: 'Ajustes Comerciales' },
    ],
  },
  {
    id: 'admin.commercial.billing',
    area: '3. Comercial y Finanzas',
    label: 'Facturación',
    description: 'Cortes de facturación, conciliación Cadena/RADIAN, excedentes de báscula y configuración fiscal.',
    kind: 'subprocesses_view_edit',
    baseKey: 'admin.commercial.billing.invoicing',
    emitBaseKeyWhenAllSelected: false,
    subScopes: [
      { id: BILLING_SUBPROCESS_KEYS.operations, label: 'Operación & Cortes' },
      { id: BILLING_SUBPROCESS_KEYS.radian, label: 'Conciliación Cadena & RADIAN' },
      { id: BILLING_SUBPROCESS_KEYS.overweight, label: 'Excedentes Báscula' },
      { id: BILLING_SUBPROCESS_KEYS.config, label: 'Configuración Fiscal (DIAN/WO)' },
    ],
  },
  {
    id: 'admin.commercial.portfolio',
    area: '3. Comercial y Finanzas',
    label: 'Cartera & Crédito',
    description: 'Libro mayor, recaudos, edades de cartera, fichas B2B y política de mora/cupo.',
    kind: 'subprocesses_view_edit',
    baseKey: 'admin.commercial.billing.portfolio',
    emitBaseKeyWhenAllSelected: false,
    subScopes: [
      { id: PORTFOLIO_SUBPROCESS_KEYS.ledger, label: 'Libro Mayor, Recaudos & Edades' },
      { id: PORTFOLIO_SUBPROCESS_KEYS.dossiers, label: 'Fichas B2B & Cupos' },
      { id: PORTFOLIO_SUBPROCESS_KEYS.creditPolicy, label: 'Política Mora y Cupo B2B' },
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
    description: 'Planeador de rutas, vehículos, seguimiento y sellado de despacho.',
    kind: 'view_edit_approve',
    baseKey: 'admin.transport',
    viewKey: 'admin.transport.view',
    editKey: 'admin.transport.edit',
    approveKey: 'admin.transport.approve',
  },
  {
    id: 'admin.logistics.staging-spaces',
    area: '5. Transporte y Logística',
    label: 'Bahías y Espacios de Alistamiento',
    description: 'Configuración y ocupación de espacios físicos en bodega.',
    kind: 'view_edit',
    baseKey: 'admin.logistics.staging-spaces',
    viewKey: 'admin.logistics.staging-spaces.view',
    editKey: 'admin.logistics.staging-spaces.edit',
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
    label: 'Atención al Cliente (PQR, Novedades y RNC)',
    description: 'Gestión de PQRS, garantías, RCA, RNC y novedades.',
    kind: 'toggle',
    baseKey: 'admin.customer-service',
    subScopes: [
      { id: 'admin.customer-service.novedades', label: 'Novedades' },
      { id: 'admin.customer-service.rca', label: 'Análisis RCA' },
      { id: 'admin.customer-service.rnc', label: 'Impresión RNC' },
    ],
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
    id: 'ops.control-caja',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Control de Caja y Arqueo',
    description: 'Supervisión de efectivo en mano, recibos y cierre/arqueo.',
    kind: 'view_edit_approve',
    baseKey: 'ops.control-caja',
    viewKey: 'ops.control-caja.view',
    editKey: 'ops.control-caja.edit',
    approveKey: 'ops.control-caja.approve',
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
    description: 'Ingreso de mercancía a bodega principal y supervisión.',
    kind: 'toggle',
    baseKey: 'ops.recepcion',
    subScopes: [
      { id: 'ops.recepcion.category:FRUTAS', label: 'Frutas' },
      { id: 'ops.recepcion.category:VERDURAS', label: 'Verduras' },
      { id: 'ops.recepcion.category:HORTALIZAS', label: 'Hortalizas' },
      { id: 'ops.recepcion.category:TUBERCULOS', label: 'Tubérculos' },
      { id: 'ops.recepcion.supervisor', label: 'Supervisor Recepción' },
    ],
  },
  {
    id: 'ops.picking',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Alistamiento (Picking)',
    description: 'Células de alistamiento, terminal y tablero de control.',
    kind: 'toggle',
    baseKey: 'ops.picking',
    subScopes: [
      { id: 'ops.picking.terminal', label: 'Terminal Alistamiento' },
      { id: 'ops.picking.dashboard', label: 'Tablero de Picking' },
    ],
  },
  {
    id: 'ops.procesados',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Maquila / Procesados',
    description: 'Estación de transformación y alistamiento de procesados.',
    kind: 'toggle',
    baseKey: 'ops.procesados',
  },
  {
    id: 'ops.rectificacion',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Rectificación en Muelle',
    description: 'Verificación de cargue real vs remisión y sellado de ruta.',
    kind: 'view_edit_approve',
    baseKey: 'ops.rectificacion',
    viewKey: 'ops.rectificacion.view',
    editKey: 'ops.rectificacion.edit',
    approveKey: 'ops.rectificacion.approve',
  },
  {
    id: 'ops.driver',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Conductor y Entregas',
    description: 'Ejecución de ruta, entregas en cliente y mapa GPS.',
    kind: 'toggle',
    baseKey: 'ops.driver',
  },
  {
    id: 'ops.devoluciones',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Devoluciones (Caja Roja)',
    description: 'Conciliación de retornos de ruta e inventario.',
    kind: 'toggle',
    baseKey: 'ops.devoluciones',
  },
  {
    id: 'ops.inventory',
    area: '7. Portal Operacional (FruFresco OPS)',
    label: 'OPS Inventario en Piso',
    description: 'Conteos rápidos y consulta de stock operativo.',
    kind: 'toggle',
    baseKey: 'ops.inventory',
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

const MATRIX_MANAGED_KEYS = new Set<string>([
  'admin.commercial.billing',
  'admin.commercial.billing.invoicing',
  'admin.commercial.billing.portfolio',
  'admin.commercial.billing.config',
  ...BILLING_LEGACY_TOKENS,
  ...PERMISSION_MATRIX_ROWS.flatMap((row) => [
    row.baseKey,
    ...(row.viewKey ? [row.viewKey] : []),
    ...(row.editKey ? [row.editKey] : []),
    ...(row.approveKey ? [row.approveKey] : []),
    ...(row.subScopes
      ? row.subScopes.flatMap((s) =>
          row.kind === 'subprocesses_view_edit' ? [s.id, `${s.id}.view`, `${s.id}.edit`] : [s.id]
        )
      : []),
  ]),
]);

const UNTIL_REGEX = /(?:#until:|#exp:|@until:|#expires:)([0-9T:\-\.Z\+]+)/i;

function extractUntilIso(rule: string): string | null {
  const m = String(rule || '').match(UNTIL_REGEX);
  return m && m[1] ? m[1] : null;
}

function isTokenExpired(rule: string): boolean {
  const iso = extractUntilIso(rule);
  if (!iso) return false;
  const ms = new Date(iso).getTime();
  return !Number.isNaN(ms) && Date.now() > ms;
}

function stripRulePrefix(rule: string): string {
  return String(rule || '')
    .replace(/(?:#until:|#exp:|@until:|#expires:)[^\s]+/gi, '')
    .replace(/^[-+]/, '')
    .trim();
}

export function hasWildcardPermission(perms: string[] | null | undefined): boolean {
  if (!Array.isArray(perms)) return false;
  return perms.some((p) => {
    if (!p || p.startsWith('-') || isTokenExpired(p)) return false;
    const clean = stripRulePrefix(p);
    return clean === '*' || clean === 'admin';
  });
}

export function isManagedMatrixToken(rule: string): boolean {
  if (!rule || isTokenExpired(rule)) return false;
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

function findRowCustomExpiry(row: MatrixRowDefinition, customPerms: string[] | null | undefined): string | null {
  if (!Array.isArray(customPerms) || customPerms.length === 0) return null;
  const rowKeys = new Set<string>([
    ...(row.kind === 'subprocesses_view_edit' ? [] : [row.baseKey]),
    ...(row.viewKey ? [row.viewKey] : []),
    ...(row.editKey ? [row.editKey] : []),
    ...(row.approveKey ? [row.approveKey] : []),
    ...(row.subScopes
      ? row.subScopes.flatMap((s) =>
          row.kind === 'subprocesses_view_edit' ? [s.id, `${s.id}.view`, `${s.id}.edit`] : [s.id]
        )
      : []),
  ]);
  for (const token of customPerms) {
    if (!token || isTokenExpired(token)) continue;
    const clean = stripRulePrefix(token);
    if (rowKeys.has(clean)) {
      const iso = extractUntilIso(token);
      if (iso) return iso;
    }
  }
  return null;
}

function getChildRowBaseKeys(row: MatrixRowDefinition): string[] {
  const prefix = `${row.baseKey}.`;
  const children = PERMISSION_MATRIX_ROWS
    .filter((other) => other.id !== row.id && other.baseKey.startsWith(prefix))
    .map((other) => other.baseKey);
  if (row.id === 'admin.commercial') {
    children.push('admin.commercial.billing', 'admin.commercial.clients', ...BILLING_LEGACY_TOKENS);
  }
  return children;
}

function stripChildRowTokens(perms: string[] | null | undefined, childKeys: string[]): string[] {
  if (!Array.isArray(perms) || childKeys.length === 0) return Array.isArray(perms) ? perms : [];
  return perms.filter((token) => {
    if (!token || token.startsWith('-')) return true;
    const clean = stripRulePrefix(token);
    return !childKeys.some((ck) => clean === ck || clean.startsWith(`${ck}.`) || clean.startsWith(`${ck}:`));
  });
}

function hasEffectiveRowBase(
  row: MatrixRowDefinition,
  profile: PermissionProfileLike,
  rolesConfig: RoleConfigLike[]
): boolean {
  const childKeys = getChildRowBaseKeys(row);
  if (childKeys.length === 0) {
    return checkUserPermission(profile, row.baseKey, rolesConfig);
  }
  const filteredProfile: PermissionProfileLike = {
    ...profile,
    custom_permissions: stripChildRowTokens(profile.custom_permissions, childKeys),
  };
  const filteredRoles: RoleConfigLike[] = rolesConfig.map((r) => ({
    ...r,
    permissions: stripChildRowTokens(r.permissions, childKeys),
  }));
  return checkUserPermission(filteredProfile, row.baseKey, filteredRoles);
}

function getRowEffectiveState(
  row: MatrixRowDefinition,
  profile: PermissionProfileLike,
  rolesConfig: RoleConfigLike[]
): { level: MatrixAccessLevel; subScopes: string[]; subScopeLevels?: Record<string, SubprocessAccessLevel> } {
  if (row.kind === 'sysadmin_only') {
    const isAdmin = ['admin', 'sys_admin'].includes(String(profile.role || '').trim().toLowerCase());
    return { level: isAdmin ? 'access' : 'none', subScopes: [] };
  }

  if (row.kind === 'subprocesses_view_edit') {
    const subScopeLevels: Record<string, SubprocessAccessLevel> = {};
    const activeSubScopes: string[] = [];
    for (const sub of row.subScopes || []) {
      const evalFn = sub.id.startsWith('admin.commercial.billing.') ? checkBillingPermission : checkUserPermission;
      if (evalFn(profile, `${sub.id}.edit`, rolesConfig)) {
        subScopeLevels[sub.id] = 'edit';
        activeSubScopes.push(sub.id);
      } else if (evalFn(profile, `${sub.id}.view`, rolesConfig)) {
        subScopeLevels[sub.id] = 'view';
        activeSubScopes.push(sub.id);
      } else {
        subScopeLevels[sub.id] = 'none';
      }
    }
    return {
      level: activeSubScopes.length > 0 ? 'access' : 'none',
      subScopes: activeSubScopes,
      subScopeLevels,
    };
  }

  if (row.kind === 'view_edit_approve') {
    const canApprove = checkUserPermission(profile, row.approveKey || `${row.baseKey}.approve`, rolesConfig);
    if (canApprove) return { level: 'approve', subScopes: [] };
    const canEdit = checkUserPermission(profile, row.editKey || `${row.baseKey}.edit`, rolesConfig);
    if (canEdit) return { level: 'edit', subScopes: [] };
    const canView = checkUserPermission(profile, row.viewKey || `${row.baseKey}.view`, rolesConfig);
    return { level: canView ? 'view' : 'none', subScopes: [] };
  }

  if (row.kind === 'view_edit') {
    const canEdit = checkUserPermission(profile, row.editKey || `${row.baseKey}.edit`, rolesConfig);
    if (canEdit) return { level: 'edit', subScopes: [] };
    const canView = checkUserPermission(profile, row.viewKey || `${row.baseKey}.view`, rolesConfig);
    return { level: canView ? 'view' : 'none', subScopes: [] };
  }

  const hasBase = hasEffectiveRowBase(row, profile, rolesConfig);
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
  rolesConfig: RoleConfigLike[],
  pendingRowIds?: Set<string>
): EvaluatedMatrixRow {
  const effective = getRowEffectiveState(row, profile, rolesConfig);
  const roleOnly = getRowEffectiveState(row, { role: profile.role, custom_permissions: [] }, rolesConfig);
  const sameLevel = effective.level === roleOnly.level;
  const sameScopes =
    effective.subScopes.length === roleOnly.subScopes.length &&
    effective.subScopes.every((s) => roleOnly.subScopes.includes(s));
  const sameSubLevels =
    row.kind !== 'subprocesses_view_edit' ||
    (row.subScopes || []).every(
      (s) => (effective.subScopeLevels?.[s.id] ?? 'none') === (roleOnly.subScopeLevels?.[s.id] ?? 'none')
    );

  const isCustomized = !(sameLevel && sameScopes && sameSubLevels);
  const expiresAtIso = isCustomized ? findRowCustomExpiry(row, profile.custom_permissions) : null;
  const sourceKind: EvaluatedMatrixRow['sourceKind'] = pendingRowIds?.has(row.id)
    ? 'pending'
    : isCustomized
      ? 'custom'
      : effective.level !== 'none'
        ? 'role'
        : 'none';

  return {
    level: effective.level,
    activeSubScopes: effective.subScopes,
    subScopeLevels: effective.subScopeLevels,
    roleLevel: roleOnly.level,
    roleSubScopes: roleOnly.subScopes,
    roleSubScopeLevels: roleOnly.subScopeLevels,
    isCustomized,
    expiresAtIso,
    sourceKind,
  };
}

function getKeysForRowState(
  row: MatrixRowDefinition,
  level: MatrixAccessLevel,
  subScopes: string[]
): { allows: string[]; denies: string[] } {
  if (row.kind === 'sysadmin_only') return { allows: [], denies: [] };

  if (row.kind === 'view_edit_approve') {
    const viewKey = row.viewKey || `${row.baseKey}.view`;
    const editKey = row.editKey || `${row.baseKey}.edit`;
    const approveKey = row.approveKey || `${row.baseKey}.approve`;
    if (level === 'approve') return { allows: [viewKey, editKey, approveKey], denies: [] };
    if (level === 'edit') return { allows: [viewKey, editKey], denies: [approveKey] };
    if (level === 'view') return { allows: [viewKey], denies: [editKey, approveKey] };
    return { allows: [], denies: [row.baseKey, viewKey, editKey, approveKey] };
  }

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

function resolveTargetSubScopeLevels(
  row: MatrixRowDefinition,
  nextLevel: MatrixAccessLevel,
  currentSubLevels?: Record<string, SubprocessAccessLevel>,
  nextSubScopeLevels?: Record<string, SubprocessAccessLevel>
): Record<string, SubprocessAccessLevel> {
  const result: Record<string, SubprocessAccessLevel> = {};
  for (const sub of row.subScopes || []) {
    if (nextSubScopeLevels) {
      result[sub.id] = nextSubScopeLevels[sub.id] ?? currentSubLevels?.[sub.id] ?? 'none';
    } else {
      result[sub.id] = nextLevel === 'access' ? 'edit' : 'none';
    }
  }
  return result;
}

export function applyMatrixRowChange(params: {
  currentCustomPerms: string[];
  role: string;
  rolesConfig: RoleConfigLike[];
  row: MatrixRowDefinition;
  nextLevel: MatrixAccessLevel;
  nextSubScopes?: string[];
  nextSubScopeLevels?: Record<string, SubprocessAccessLevel>;
}): string[] {
  const { currentCustomPerms, role, rolesConfig, row, nextLevel, nextSubScopes = [], nextSubScopeLevels } = params;
  const passthrough = extractPassthroughTokens(currentCustomPerms);
  const currentProfile: PermissionProfileLike = { role, custom_permissions: currentCustomPerms };
  const roleBaseProfile: PermissionProfileLike = { role, custom_permissions: [] };

  const diffTokens: string[] = [];

  for (const r of PERMISSION_MATRIX_ROWS) {
    if (r.kind === 'sysadmin_only') continue;

    const currentState = getRowEffectiveState(r, currentProfile, rolesConfig);
    const roleState = getRowEffectiveState(r, roleBaseProfile, rolesConfig);

    if (r.kind === 'subprocesses_view_edit') {
      const targetSubLevels =
        r.id === row.id
          ? resolveTargetSubScopeLevels(r, nextLevel, currentState.subScopeLevels, nextSubScopeLevels)
          : (currentState.subScopeLevels || {});
      const roleSubLevels = roleState.subScopeLevels || {};

      for (const sub of r.subScopes || []) {
        const targetLvl: SubprocessAccessLevel = targetSubLevels[sub.id] ?? 'none';
        const roleLvl: SubprocessAccessLevel = roleSubLevels[sub.id] ?? 'none';
        if (targetLvl === roleLvl) continue;

        if (targetLvl === 'edit') {
          if (roleLvl === 'none') diffTokens.push(`+${sub.id}.view`);
          diffTokens.push(`+${sub.id}.edit`);
        } else if (targetLvl === 'view') {
          if (roleLvl === 'none') diffTokens.push(`+${sub.id}.view`);
          if (roleLvl === 'edit') diffTokens.push(`-${sub.id}.edit`);
        } else {
          // targetLvl === 'none' y roleLvl !== 'none'
          diffTokens.push(`-${sub.id}`, `-${sub.id}.view`, `-${sub.id}.edit`);
        }
      }
      continue;
    }

    const targetState =
      r.id === row.id
        ? { level: nextLevel, subScopes: nextSubScopes }
        : currentState;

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
    nextSubScopeLevels: roleState.subScopeLevels,
  });
}

export function applyRoleTemplateMatrixChange(params: {
  currentRolePerms: string[];
  row: MatrixRowDefinition;
  nextLevel: MatrixAccessLevel;
  nextSubScopes?: string[];
  nextSubScopeLevels?: Record<string, SubprocessAccessLevel>;
}): string[] {
  const { currentRolePerms, row, nextLevel, nextSubScopes = [], nextSubScopeLevels } = params;
  const passthrough = extractPassthroughTokens(currentRolePerms);
  const roleProfile: PermissionProfileLike = { role: '__TEMPLATE__', custom_permissions: currentRolePerms };
  const tokens: string[] = [];

  for (const r of PERMISSION_MATRIX_ROWS) {
    if (r.kind === 'sysadmin_only') continue;
    const currentState = getRowEffectiveState(r, roleProfile, []);

    if (r.kind === 'subprocesses_view_edit') {
      const targetSubLevels =
        r.id === row.id
          ? resolveTargetSubScopeLevels(r, nextLevel, currentState.subScopeLevels, nextSubScopeLevels)
          : (currentState.subScopeLevels || {});
      for (const sub of r.subScopes || []) {
        const lvl = targetSubLevels[sub.id] ?? 'none';
        if (lvl === 'edit') {
          tokens.push(`${sub.id}.view`, `${sub.id}.edit`);
        } else if (lvl === 'view') {
          tokens.push(`${sub.id}.view`);
        }
      }
      continue;
    }

    const state =
      r.id === row.id
        ? { level: nextLevel, subScopes: nextSubScopes }
        : currentState;

    if (r.kind === 'view_edit_approve') {
      if (state.level === 'approve') {
        tokens.push(r.approveKey || `${r.baseKey}.approve`);
      } else if (state.level === 'edit') {
        tokens.push(r.viewKey || `${r.baseKey}.view`, r.editKey || `${r.baseKey}.edit`);
      } else if (state.level === 'view') {
        tokens.push(r.viewKey || `${r.baseKey}.view`);
      }
    } else if (r.kind === 'view_edit') {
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
