import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildRoleTemplateCatalog,
  canonicalizeDiscoveredRoleKey,
  classifyRoleCatalogGroup,
  extractDiscoveredRoleUsages,
  filterRoleTemplateCatalog,
  normalizeRoleSearchText,
  upsertRoleTemplateInList,
} from '@/lib/audit/roleTemplateCatalog';
import { CANONICAL_OPERATIONAL_ROLES } from '@/lib/audit/canonicalOperationalRoles';

test('GC-721.1: canonicalizeDiscoveredRoleKey fusiona variantes y bloquea escalamiento Zero-Trust', () => {
  const configured = ['admin', 'sys_admin', 'b2b_client', 'b2c_client', 'LIDER DE CARTERA'];

  assert.equal(canonicalizeDiscoveredRoleKey('AUX. BODEGA', configured), 'AUX DE BODEGA');
  assert.equal(canonicalizeDiscoveredRoleKey('aux de bodega', configured), 'AUX DE BODEGA');
  assert.equal(canonicalizeDiscoveredRoleKey('AUX. CONTABLE', configured), 'AUX CONTABLE');
  assert.equal(canonicalizeDiscoveredRoleKey('auxiliar contable', configured), 'AUX CONTABLE');
  assert.equal(canonicalizeDiscoveredRoleKey('SYS_ADMIN', configured), 'sys_admin');

  // Guardrail Zero-Trust: jamás escalar texto libre hacia roles privilegiados
  assert.equal(canonicalizeDiscoveredRoleKey('ADMINISTRADOR', configured), 'ADMINISTRADOR');
  assert.notEqual(canonicalizeDiscoveredRoleKey('ADMINISTRADOR', configured), 'admin');
  assert.equal(canonicalizeDiscoveredRoleKey('RR-HH', configured), 'RR-HH');
  assert.notEqual(canonicalizeDiscoveredRoleKey('RR-HH', configured), 'JEFE DE TALENTO HUMANO');
  assert.equal(canonicalizeDiscoveredRoleKey('', configured), '');
});

test('GC-721.1/721.2: extractDiscoveredRoleUsages excluye retirados, inactivos, clientes y no infla roles system', () => {
  const usages = extractDiscoveredRoleUsages({
    configuredRoleValues: ['admin', 'sys_admin', 'b2b_client', 'b2c_client'],
    profiles: [
      { role: 'sys_admin', is_active: true },
      { role: 'COMPRADOR', is_active: true },
      { role: 'COMPRADOR', is_active: true },
      { role: 'COMPRADOR', is_active: false }, // inactivo excluido
      { role: 'b2b_client', is_active: true }, // cliente excluido
      { role: 'client', is_active: true }, // cliente excluido
    ],
    collaborators: [
      { role: 'COMPRADOR', employment_status: 'activo' },
      { role: 'AUX. BODEGA', employment_status: 'activo' },
      { role: 'AUX DE BODEGA', employment_status: 'activo' },
      { role: 'AUX DE BODEGA', employment_status: 'retirado' }, // retirado excluido
      { role: 'AUX. CONTABLE', employment_status: 'activo' },
      { role: 'AUX CONTABLE', employment_status: 'activo' },
      { role: 'ADMIN', employment_status: 'activo' }, // no infla system
      { role: 'sys_admin', employment_status: 'activo' }, // no infla system
      { role: '   ', employment_status: 'activo' },
    ],
  });

  const sysAdmin = usages.find((u) => u.value === 'sys_admin');
  assert.ok(sysAdmin);
  assert.equal(sysAdmin.activeProfilesCount, 1);
  assert.equal(sysAdmin.activeCollaboratorsCount, 0);

  const adminFree = usages.find((u) => u.value === 'ADMIN');
  assert.equal(adminFree, undefined);

  const comprador = usages.find((u) => u.value === 'COMPRADOR');
  assert.ok(comprador);
  assert.equal(comprador.activeProfilesCount, 2);
  assert.equal(comprador.activeCollaboratorsCount, 1);

  const auxBodega = usages.find((u) => u.value === 'AUX DE BODEGA');
  assert.ok(auxBodega);
  assert.equal(auxBodega.activeCollaboratorsCount, 2);
  assert.deepEqual(auxBodega.rawVariants, ['AUX DE BODEGA', 'AUX. BODEGA']);

  const auxContable = usages.find((u) => u.value === 'AUX CONTABLE');
  assert.ok(auxContable);
  assert.equal(auxContable.activeCollaboratorsCount, 2);
  assert.deepEqual(auxContable.rawVariants, ['AUX CONTABLE', 'AUX. CONTABLE']);
});

test('GC-721.2: buildRoleTemplateCatalog enriquece canónicos sin plantilla (COMPRADOR) y respeta modo espejo', () => {
  const systemRoles = [
    { value: 'admin', label: 'Admin Principal', permissions: ['*'] },
    { value: 'sys_admin', label: 'Administrador del Sistema', permissions: ['*'] },
    { value: 'b2b_client', label: 'Cliente B2B', permissions: [] },
    { value: 'JEFE DE TALENTO HUMANO', label: 'Jefe de Talento Humano', permissions: ['admin.hr.manager'] },
  ];

  const discoveredUsages = extractDiscoveredRoleUsages({
    configuredRoleValues: systemRoles.map((r) => r.value),
    profiles: [
      { role: 'COMPRADOR', is_active: true },
      { role: 'COMPRADOR', is_active: true },
    ],
    collaborators: [
      { role: 'COMPRADOR', employment_status: 'activo' },
      { role: 'AUX. CONTABLE', employment_status: 'activo' },
    ],
  });

  const fullCatalog = buildRoleTemplateCatalog({
    systemRoles,
    discoveredUsages,
    includeUnconfigured: true,
    includeCanonicalFallback: true,
  });

  const comprador = fullCatalog.find((e) => e.value === 'COMPRADOR');
  assert.ok(comprador);
  assert.equal(comprador.hasTemplate, false);
  assert.equal(comprador.isCanonicalOperational, true);
  assert.equal(comprador.group, 'unconfigured');
  assert.equal(comprador.activeProfilesCount, 2);
  assert.equal(comprador.activeCollaboratorsCount, 1);
  assert.deepEqual(comprador.suggestedPermissions, ['ops.compras', 'ops.gastos']);

  const auxContable = fullCatalog.find((e) => e.value === 'AUX CONTABLE');
  assert.ok(auxContable);
  assert.equal(auxContable.hasTemplate, false);
  assert.equal(auxContable.group, 'unconfigured');

  // Modo espejo TH: solo plantillas oficiales
  const mirrorCatalog = buildRoleTemplateCatalog({
    systemRoles,
    discoveredUsages,
    includeUnconfigured: false,
    includeCanonicalFallback: false,
  });
  assert.equal(mirrorCatalog.length, systemRoles.length);
  assert.equal(mirrorCatalog.some((e) => !e.hasTemplate), false);
  assert.equal(classifyRoleCatalogGroup('ADMIN', true), 'system');
  assert.equal(classifyRoleCatalogGroup('CLIENT', true), 'clients');
});

test('GC-721.3: filterRoleTemplateCatalog soporta búsqueda fonética, puntuación y compacta', () => {
  const catalog = buildRoleTemplateCatalog({
    systemRoles: [
      { value: 'admin', label: 'Admin Principal', permissions: ['*'] },
    ],
    discoveredUsages: [
      { value: 'AUX DE BODEGA', activeProfilesCount: 0, activeCollaboratorsCount: 9, rawVariants: ['AUX. BODEGA', 'AUX DE BODEGA'] },
      { value: 'RR-HH', activeProfilesCount: 0, activeCollaboratorsCount: 1, rawVariants: ['RR-HH'] },
      { value: 'AUX CONTABLE', activeProfilesCount: 0, activeCollaboratorsCount: 2, rawVariants: ['AUX. CONTABLE'] },
    ],
    includeUnconfigured: true,
    includeCanonicalFallback: true,
  });

  assert.ok(normalizeRoleSearchText('AUX. BODEGA').includes('aux bodega'));
  assert.equal(filterRoleTemplateCatalog(catalog, 'komprador').some((e) => e.value === 'COMPRADOR'), true);
  assert.equal(filterRoleTemplateCatalog(catalog, 'aux bodega').some((e) => e.value === 'AUX DE BODEGA'), true);
  assert.equal(filterRoleTemplateCatalog(catalog, 'rrhh').some((e) => e.value === 'RR-HH'), true);
  assert.equal(filterRoleTemplateCatalog(catalog, 'sin plantilla aux contable').some((e) => e.value === 'AUX CONTABLE'), true);
});

test('GC-721.4: upsertRoleTemplateInList valida longitudes Zod, actualiza existentes y anexa nuevos', () => {
  const base = [
    { value: 'admin', label: 'Admin Principal', color: '#0F172A', permissions: ['*'] },
    { value: 'sys_admin', label: 'Administrador del Sistema', color: '#0F172A', permissions: ['*'] },
  ];

  const added = upsertRoleTemplateInList(
    base,
    { value: 'COMPRADOR', label: 'Comprador de Plaza', color: '#0F766E' },
    ['ops.compras', 'ops.gastos', 'ops.compras']
  );
  assert.equal(added.length, 3);
  assert.deepEqual(added[2].permissions, ['ops.compras', 'ops.gastos']);

  const updated = upsertRoleTemplateInList(
    added,
    { value: 'comprador', label: 'Comprador de Plaza', color: '#0F766E' },
    ['ops.compras']
  );
  assert.equal(updated.length, 3);
  assert.equal(updated[2].value, 'COMPRADOR');
  assert.deepEqual(updated[2].permissions, ['ops.compras']);

  assert.throws(
    () => upsertRoleTemplateInList(base, { value: 'X', label: 'X', color: '#000' }, []),
    /entre 2 y 80/
  );
});

test('GC-721.5: Migración SQL 20270102093000 es Expand-Only, fail-closed y contiene las 9 plantillas canónicas', () => {
  const sqlPath = path.join(
    process.cwd(),
    'supabase',
    'migrations',
    '20270102093000_escenario_721_seed_operational_system_roles.sql'
  );
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.match(sql, /RAISE EXCEPTION/);
  assert.doesNotMatch(sql, /EXCEPTION\s+WHEN\s+OTHERS\s+THEN\s+v_existing\s*:=/i);
  assert.match(sql, /SELECT EXISTS/i);
  assert.match(sql, /IF NOT v_exists/i);
  assert.match(sql, /ON CONFLICT \(key\) DO UPDATE/);

  for (const canon of CANONICAL_OPERATIONAL_ROLES) {
    assert.ok(sql.includes(`"${canon.value}"`), `Falta rol canónico ${canon.value} en migración SQL`);
  }
});
