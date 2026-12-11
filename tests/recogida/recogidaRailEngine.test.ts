import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDispatchUpdateOnPurchaseVoid,
  buildPickupContinuityOrFilter,
  buildRejectedAllDispatchClose,
  canReassignDispatchStatus,
  formatSlaDuration,
  hasUnresolvedTripItems,
  isWarehouseCollaboratorRole,
  mergeWarehouseOperators,
} from '../../src/lib/ops/recogidaHelpers';
import {
  estimatePurchaseWeightKg,
  resolveBodegaAndPuesto,
} from '../../src/lib/ops/recogidaWaveEngine';

describe('Recogidas Rail Engine & RBAC Helpers (Escenario 562)', () => {
  it('filtra estrictamente colaboradores de bodega/recogida y excluye roles administrativos/cartera/compras', () => {
    assert.equal(isWarehouseCollaboratorRole('AUX DE BODEGA'), true);
    assert.equal(isWarehouseCollaboratorRole('CONDUCTOR'), true);
    assert.equal(isWarehouseCollaboratorRole('COORDINADOR DE OPERACIONES'), true);
    assert.equal(isWarehouseCollaboratorRole('LIDER DE INVENTARIO'), true);

    assert.equal(isWarehouseCollaboratorRole('COMPRADOR'), false);
    assert.equal(isWarehouseCollaboratorRole('TESORERO'), false);
    assert.equal(isWarehouseCollaboratorRole('LIDER DE CARTERA'), false);
    assert.equal(isWarehouseCollaboratorRole('LIDER DE FACTURACION'), false);
    // Escenario 598: sys_admin habilitado para operar/auditar recogida en planta
    assert.equal(isWarehouseCollaboratorRole('sys_admin'), true);
    assert.equal(isWarehouseCollaboratorRole('b2b_client'), false);

    // Usuario con otro cargo pero con permiso explícito ops.recogida sí entra
    assert.equal(isWarehouseCollaboratorRole('SUPERVISOR', ['ops.recogida']), true);
  });

  it('permite reasignar despachos en assigned y accepted, y bloquea entregados/cerrados/cancelados', () => {
    assert.equal(canReassignDispatchStatus('assigned'), true);
    assert.equal(canReassignDispatchStatus('accepted'), true);

    assert.equal(canReassignDispatchStatus('delivered_awaiting_reception'), false);
    assert.equal(canReassignDispatchStatus('received_closed'), false);
    assert.equal(canReassignDispatchStatus('cancelled'), false);
    assert.equal(canReassignDispatchStatus(null), false);
  });

  it('cierra el SLA determinísticamente ante rechazo total (received_closed_at nunca queda null)', () => {
    const nowIso = '2026-12-07T18:30:00.000Z';
    const payload = buildRejectedAllDispatchClose(nowIso);
    assert.equal(payload.status, 'cancelled');
    assert.equal(payload.delivered_at, nowIso);
    assert.equal(payload.received_closed_at, nowIso);
    assert.equal(payload.notes, 'closed_by: rejected_all');
  });

  it('bloquea entrega a bodega si hay ítems del viaje aún sin cargar ni rechazar', () => {
    assert.equal(
      hasUnresolvedTripItems([
        { pickup_loaded_at: '2026-12-07T18:00:00.000Z' },
        { pickup_loaded_at: null },
      ]),
      true
    );
    assert.equal(
      hasUnresolvedTripItems([
        { pickup_loaded_at: '2026-12-07T18:00:00.000Z' },
        { pickup_loaded_at: '2026-12-07T18:05:00.000Z' },
      ]),
      false
    );
  });

  it('formatea correctamente el cronómetro SLA en MM:SS y H:MM:SS', () => {
    const start = '2026-12-07T18:00:00.000Z';
    assert.equal(formatSlaDuration(start, new Date('2026-12-07T18:02:09.000Z').getTime()), '02:09');
    assert.equal(formatSlaDuration(start, new Date('2026-12-07T19:05:30.000Z').getTime()), '1:05:30');
    assert.equal(formatSlaDuration('invalid', Date.now()), '00:00');
  });

  it('resuelve bodega/puesto y estima peso estándar (Lb = 0.5 kg, Kg = 1.0 kg)', () => {
    const loc = resolveBodegaAndPuesto({
      pickup_location: null,
      provider: { warehouse_location: 'Bodega 21', puesto: '61' },
    });
    assert.equal(loc.bodegaKey, '21');
    assert.equal(loc.puestoNum, 61);

    const kgFromLb = estimatePurchaseWeightKg(
      {
        quantity: 10,
        purchase_unit: 'Lb',
      },
      false
    );
    assert.equal(kgFromLb, 5);

    const kgFromUnWithWeight = estimatePurchaseWeightKg(
      {
        quantity: 1,
        purchase_unit: 'UN',
        product: { weight_kg: 50 },
      },
      false
    );
    assert.equal(kgFromUnWithWeight, 50);

    const kgFromUnFallback = estimatePurchaseWeightKg(
      {
        quantity: 10,
        purchase_unit: 'UN',
        product: { weight_kg: null },
      },
      false
    );
    assert.equal(kgFromUnFallback, 5);
  });

  it('construye filtro de continuidad 17:00 COT acotado a 48h + despachos activos (Escenario 580)', () => {
    const shiftIso = '2026-12-07T22:00:00.000Z';
    const cutoffIso = '2026-12-05T22:00:00.000Z';
    assert.equal(
      buildPickupContinuityOrFilter(shiftIso, [], cutoffIso),
      `created_at.gte.${shiftIso},and(status.eq.pending_pickup,created_at.gte.${cutoffIso})`
    );
    assert.equal(
      buildPickupContinuityOrFilter(shiftIso, ['d1', 'd2', 'd1'], cutoffIso),
      `created_at.gte.${shiftIso},and(status.eq.pending_pickup,created_at.gte.${cutoffIso}),pickup_dispatch_id.in.(d1,d2)`
    );
  });

  it('sincroniza pickup_dispatches al anular compras parciales o totales desde Compras', () => {
    const nowIso = '2026-12-07T21:00:00.000Z';
    const partialPatch = buildDispatchUpdateOnPurchaseVoid(
      { status: 'accepted', delivered_at: null },
      [{ quantity: 10, purchase_unit: 'Lb' }, { quantity: 8, purchase_unit: 'Kg' }],
      nowIso,
      (item) => estimatePurchaseWeightKg(item, false)
    );
    assert.deepEqual(partialPatch, { item_count: 2, total_estimated_kg: 13 });

    const totalPatch = buildDispatchUpdateOnPurchaseVoid(
      { status: 'assigned', delivered_at: null },
      [],
      nowIso,
      (item) => estimatePurchaseWeightKg(item, false)
    );
    assert.deepEqual(totalPatch, {
      status: 'cancelled',
      delivered_at: nowIso,
      received_closed_at: nowIso,
      notes: 'closed_by: purchase_voided_all',
    });

    assert.equal(
      buildDispatchUpdateOnPurchaseVoid(
        { status: 'received_closed', delivered_at: nowIso },
        [],
        nowIso,
        (item) => estimatePurchaseWeightKg(item, false)
      ),
      null
    );
  });

  it('cruza colaboradores BODEGA con profiles (collaborator_id, email y AUX DE RUTA) marcando sin cuenta como disabled (Escenario 570)', () => {
    assert.equal(isWarehouseCollaboratorRole('AUX DE RUTA'), true);

    const merged = mergeWarehouseOperators(
      [
        {
          id: 'col-1',
          full_name: 'Carlos Ruta',
          role: 'AUX DE RUTA',
          email: 'carlos@frufresco.com',
          specialty: 'BODEGA',
          is_active: true,
        },
        {
          id: 'col-2',
          full_name: 'Maria Auxiliar',
          role: 'AUX DE BODEGA',
          email: 'MARIA@frufresco.com',
          specialty: 'BODEGA',
          is_active: true,
        },
        {
          id: 'col-3',
          full_name: 'Pedro Sin Cuenta',
          role: 'AUX DE BODEGA',
          email: null,
          specialty: 'BODEGA',
          is_active: true,
        },
        {
          id: 'col-admin',
          full_name: 'Admin Contable',
          role: 'CONTADOR',
          email: 'admin@frufresco.com',
          specialty: 'ADMINISTRACION',
          is_active: true,
        },
      ],
      [
        {
          id: 'prof-1',
          role: null,
          contact_name: 'Carlos P',
          email: 'otro@frufresco.com',
          collaborator_id: 'col-1',
        },
        {
          id: 'prof-2',
          role: 'AUX DE BODEGA',
          contact_name: 'Maria P',
          email: 'maria@frufresco.com',
          collaborator_id: null,
        },
        {
          id: 'prof-sandbox',
          role: 'CONDUCTOR',
          contact_name: 'Conductor Sandbox',
          email: 'cond@sandbox.local',
          collaborator_id: null,
        },
        {
          id: 'prof-client',
          role: 'b2b_client',
          contact_name: 'Cliente B2B',
          email: 'cli@b2b.com',
          collaborator_id: 'col-3',
        },
      ]
    );

    assert.equal(merged.length, 4);
    assert.deepEqual(
      merged.map((m) => ({ id: m.id, disabled: m.disabled, linked: m.linked })),
      [
        { id: 'prof-1', disabled: false, linked: true },
        { id: 'prof-sandbox', disabled: false, linked: true },
        { id: 'prof-2', disabled: false, linked: true },
        { id: 'collab:col-3', disabled: true, linked: false },
      ]
    );
  });
});
