import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterCaseBillingReturns, type CaseReturnLike, type PqrCaseLike } from '../../src/lib/pqrs/caseReturnsFilter';

describe('filterCaseBillingReturns — Multi-PQRS isolation', () => {
  const orderId = '75c0d417-f17f-47ef-91c0-687894e16603';

  it('1. Caso real #2625: PQRS abierto #630edd27 excluye filas approved de #1a8cd82b y conserva su pending_review', () => {
    const openPqr: PqrCaseLike = {
      id: '630edd27-da2b-492f-bef6-456301ffbdea',
      order_id: orderId,
      status: 'pending',
      created_at: '2026-12-02T20:02:08.940Z',
      resolved_at: null,
    };

    const novelties: CaseReturnLike[] = [
      {
        id: '95ae35d7',
        order_id: orderId,
        status: 'approved',
        reason: '[AJUSTE FACTURA PQR #1a8cd82b] AVERIA',
        notes: '[RETORNO_FISICO: SI]',
        created_at: '2026-12-02T17:31:20Z',
        resolved_at: '2026-12-02T17:32:39Z',
      },
      {
        id: 'aa9ca8e4',
        order_id: orderId,
        status: 'approved',
        reason: '[AJUSTE FACTURA PQR #1a8cd82b] AVERIA',
        notes: '[RETORNO_FISICO: SI]',
        created_at: '2026-12-02T17:31:45Z',
        resolved_at: '2026-12-02T17:32:39Z',
      },
      {
        id: '5ecab51a',
        order_id: orderId,
        status: 'pending_review',
        reason: 'Devolución (Característica / Calidad): DEVUELVE 9 DE PIMENTON ROJO',
        notes: '[RETORNO_FISICO: NO]',
        created_at: '2026-12-02T20:14:14Z',
        resolved_at: null,
      },
    ];

    const result = filterCaseBillingReturns(novelties, openPqr);
    assert.deepStrictEqual(
      result.map((r) => r.id),
      ['5ecab51a']
    );
  });

  it('2. Vista cerrada de #1a8cd82b solo muestra sus propias filas etiquetadas y excluye pending_review posterior', () => {
    const closedPqr: PqrCaseLike = {
      id: '1a8cd82b-2296-4efb-96ff-4b2030a0836d',
      order_id: orderId,
      status: 'resolved',
      created_at: '2026-12-02T17:30:43Z',
      resolved_at: '2026-12-02T17:32:39Z',
    };

    const novelties: CaseReturnLike[] = [
      {
        id: '95ae35d7',
        order_id: orderId,
        status: 'approved',
        reason: '[AJUSTE FACTURA PQR #1a8cd82b] AVERIA',
        notes: '[RETORNO_FISICO: SI]',
      },
      {
        id: '5ecab51a',
        order_id: orderId,
        status: 'pending_review',
        reason: 'Devolución: PIMENTON',
        notes: '[RETORNO_FISICO: NO] [PQR #630edd27]',
      },
    ];

    const result = filterCaseBillingReturns(novelties, closedPqr);
    assert.deepStrictEqual(
      result.map((r) => r.id),
      ['95ae35d7']
    );
  });

  it('3. PQRS abierto excluye filas rejected previas sin resolved_at (opt1 o caso rechazado)', () => {
    const openPqr: PqrCaseLike = {
      id: 'bbbbbbbb-1111-2222-3333-444444444444',
      order_id: orderId,
      status: 'pending',
    };

    const novelties: CaseReturnLike[] = [
      {
        id: 'old-opt1-rejected',
        order_id: orderId,
        status: 'rejected',
        reason: '[CERRADO CONFORME - SIN COSTO] RNC #2625',
        notes: 'Cerrado sin costo comercial.',
        resolved_at: null,
      },
      {
        id: 'new-pending',
        order_id: orderId,
        status: 'pending_review',
        reason: 'Avería / Calidad',
        notes: '[RETORNO_FISICO: NO]',
      },
    ];

    const result = filterCaseBillingReturns(novelties, openPqr);
    assert.deepStrictEqual(
      result.map((r) => r.id),
      ['new-pending']
    );
  });

  it('4. PQRS abierto preserva devoluciones pending_review creadas por conductor/muelle antes de pqr.created_at', () => {
    const openPqr: PqrCaseLike = {
      id: 'cccccccc-1111-2222-3333-444444444444',
      order_id: orderId,
      status: 'pending',
      created_at: '2026-12-02T18:00:00Z',
    };

    const novelties: CaseReturnLike[] = [
      {
        id: 'driver-return-early',
        order_id: orderId,
        status: 'pending_review',
        reason: 'Devolución registrada por conductor en ruta',
        notes: '[RETORNO_FISICO: SI]',
        created_at: '2026-12-02T14:00:00Z',
      },
    ];

    const result = filterCaseBillingReturns(novelties, openPqr);
    assert.deepStrictEqual(
      result.map((r) => r.id),
      ['driver-return-early']
    );
  });

  it('5. Dos PQRS abiertos simultáneos con tags [PQR #...] distintos no se mezclan', () => {
    const pqrA: PqrCaseLike = { id: 'aaaaaaaa-0000-0000-0000-000000000000', order_id: orderId, status: 'pending' };
    const pqrB: PqrCaseLike = { id: 'bbbbbbbb-0000-0000-0000-000000000000', order_id: orderId, status: 'pending' };

    const novelties: CaseReturnLike[] = [
      { id: 'ret-a1', order_id: orderId, status: 'pending_review', reason: 'Avería', notes: '[RETORNO_FISICO: NO] [PQR #aaaaaaaa]' },
      { id: 'ret-a2', order_id: orderId, status: 'pending_review', reason: 'Faltante', notes: '[RETORNO_FISICO: NO] [PQR #aaaaaaaa]' },
      { id: 'ret-b1', order_id: orderId, status: 'pending_review', reason: 'Avería', notes: '[RETORNO_FISICO: SI] [PQR #bbbbbbbb]' },
    ];

    assert.deepStrictEqual(
      filterCaseBillingReturns(novelties, pqrA).map((r) => r.id),
      ['ret-a1', 'ret-a2']
    );
    assert.deepStrictEqual(
      filterCaseBillingReturns(novelties, pqrB).map((r) => r.id),
      ['ret-b1']
    );
  });

  it('6. PQRS cerrado histórico sin tag PQR # hace fallback excluyendo otro PQR y pending_review posteriores', () => {
    const legacyClosed: PqrCaseLike = {
      id: 'dddddddd-0000-0000-0000-000000000000',
      order_id: orderId,
      status: 'resolved',
      resolved_at: '2026-12-02T15:00:00Z',
    };

    const novelties: CaseReturnLike[] = [
      {
        id: 'legacy-opt2',
        order_id: orderId,
        status: 'approved',
        reason: '[REPOSICIÓN #2640] Avería',
        created_at: '2026-12-02T14:55:00Z',
      },
      {
        id: 'later-other-pqr',
        order_id: orderId,
        status: 'approved',
        reason: '[AJUSTE FACTURA PQR #eeeeeeee] Otro',
        created_at: '2026-12-02T18:00:00Z',
      },
      {
        id: 'later-pending',
        order_id: orderId,
        status: 'pending_review',
        reason: 'Nuevo reclamo',
        created_at: '2026-12-02T19:00:00Z',
      },
    ];

    const result = filterCaseBillingReturns(novelties, legacyClosed);
    assert.deepStrictEqual(
      result.map((r) => r.id),
      ['legacy-opt2']
    );
  });
});
