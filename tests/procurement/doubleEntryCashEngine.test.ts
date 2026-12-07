import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  isActiveCashBudgetStatus,
  filterLivePurchases,
  evaluateCashBalance,
  detectPurchaseAnomalies,
} from '../../src/lib/procurement/doubleEntryCashEngine';

describe('Double-Entry Cash Engine (Escenario 526 / 536 / 558)', () => {
  it('solo considera activas las bolsas authorized y accepted (excluye pending_acceptance)', () => {
    assert.strictEqual(isActiveCashBudgetStatus('accepted'), true);
    assert.strictEqual(isActiveCashBudgetStatus('authorized'), true);
    assert.strictEqual(isActiveCashBudgetStatus('pending_acceptance'), false);
    assert.strictEqual(isActiveCashBudgetStatus('closed'), false);
    assert.strictEqual(isActiveCashBudgetStatus(null), false);
  });

  it('calcula Saldo en Mano restando efectivo y manteniendo Crédito CxP aparte', () => {
    const res = evaluateCashBalance({
      rolloverIn: 0,
      delivered: 3200000,
      cashSpent: 1338360,
      creditSpent: 72000,
    });
    assert.strictEqual(res.totalAvailable, 3200000);
    assert.strictEqual(res.expectedCashInHand, 1861640);
    assert.strictEqual(res.creditTotal, 72000);
  });

  it('refleja sobregiro negativo cuando cashSpent supera delivered', () => {
    const res = evaluateCashBalance({
      rolloverIn: 0,
      delivered: 4000000,
      cashSpent: 4085000,
      creditSpent: 0,
    });
    assert.strictEqual(res.expectedCashInHand, -85000);
  });

  it('filtra compras anuladas con voided_at (Caso Pimentón)', () => {
    const live = filterLivePurchases([
      { id: '1', voided_at: null },
      { id: '2', voided_at: '2026-12-07T02:00:00Z' },
      { id: '3' },
    ]);
    assert.deepStrictEqual(
      live.map((x) => x.id),
      ['1', '3']
    );
  });

  it('detecta sobreprecio vs mediana 7d y omite compras anuladas', () => {
    const anomalies = detectPurchaseAnomalies({
      purchases: [
        {
          id: 'p1',
          product_id: 'prod-1',
          product_name: 'Papa Criolla',
          purchase_unit: 'Kg',
          quantity: 10,
          unit_price: 5000,
          total_cost: 50000,
          payment_method: 'cash',
          voided_at: null,
        },
        {
          id: 'p2',
          product_id: 'prod-1',
          product_name: 'Papa Criolla',
          purchase_unit: 'Kg',
          quantity: 10,
          unit_price: 8000,
          total_cost: 80000,
          payment_method: 'cash',
          voided_at: '2026-12-07T01:00:00Z',
        },
      ],
      weeklyMedianByProductUnit: { 'prod-1__kg': 4000 },
      priceAlertPct: 15,
    });
    assert.strictEqual(anomalies.length, 1);
    assert.strictEqual(anomalies[0].type, 'overprice');
    assert.strictEqual(anomalies[0].purchaseId, 'p1');
  });
});
