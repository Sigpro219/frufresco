import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePublicOrderDeliveryGate } from '@/lib/orders/deliveryDateGate';
import { isValidDeliveryDate, parseStoreVacationConfig, resolveEffectiveStoreStatus } from '@/lib/colombianHolidays';
import { buildStorefrontRuntimeConfig } from '@/lib/storefront/storefrontEngine';
import { getBogotaDateString, addBogotaDays, parseBogotaDate } from '../../src/lib/dateUtils';

test('parseStoreVacationConfig uses neutral default title when raw is empty', () => {
  const cfg = parseStoreVacationConfig(null);
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.reasonTitle, 'Receso Operativo Programado');
});

test('validatePublicOrderDeliveryGate returns 403 STORE_CLOSED when store is closed', () => {
  const res = validatePublicOrderDeliveryGate({
    storeStatus: 'closed',
    deliveryDate: '2026-12-10',
    cutoffEnabled: false,
    cutoffHourPublic: 17,
    allowSundays: false,
    allowHolidays: false,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.httpStatus, 403);
    assert.equal(res.code, 'STORE_CLOSED');
  }
});

test('validatePublicOrderDeliveryGate blocks dates inside active recess and returns nextValidDate', () => {
  const vac = parseStoreVacationConfig(
    JSON.stringify({
      enabled: true,
      startDate: '2026-12-08',
      endDate: '2026-12-09',
      reopenTime: '06:00 AM',
      reasonTitle: 'Cierre Festivo',
    })
  );

  const checkRecess = isValidDeliveryDate('2026-12-08', false, true, vac, null);
  assert.equal(checkRecess.valid, false);
  assert.equal(checkRecess.isVacationRecess, true);

  const res = validatePublicOrderDeliveryGate({
    storeStatus: 'vacation_preorder',
    vacationConfig: vac,
    deliveryDate: '2026-12-08',
    cutoffEnabled: false,
    cutoffHourPublic: 17,
    allowSundays: false,
    allowHolidays: true,
    b2cAllowedDays: [1, 2, 3, 4, 5, 6],
    isB2B: false,
    isWarehousePickup: false,
  });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.httpStatus, 422);
    assert.equal(res.code, 'INVALID_DELIVERY_DATE');
    assert.ok(res.nextValidDate && res.nextValidDate >= '2026-12-10');
  }
});

test('validatePublicOrderDeliveryGate excludes b2cAllowedDays for B2B and warehouse_pickup', () => {
  // Compute next future Saturday (>= today + 2 days in Bogota) so the test never expires with wall-clock time.
  let nextSaturday = addBogotaDays(getBogotaDateString(), 2);
  while (parseBogotaDate(nextSaturday).getUTCDay() !== 6) {
    nextSaturday = addBogotaDays(nextSaturday, 1);
  }
  const b2cRes = validatePublicOrderDeliveryGate({
    storeStatus: 'open',
    deliveryDate: nextSaturday,
    cutoffEnabled: false,
    cutoffHourPublic: 17,
    allowSundays: false,
    allowHolidays: true,
    b2cAllowedDays: [1, 2, 3, 4, 5],
    isB2B: false,
    isWarehousePickup: false,
  });
  assert.equal(b2cRes.ok, false);
  if (!b2cRes.ok) {
    assert.equal(b2cRes.httpStatus, 422);
  }

  const b2bRes = validatePublicOrderDeliveryGate({
    storeStatus: 'open',
    deliveryDate: nextSaturday,
    cutoffEnabled: false,
    cutoffHourPublic: 17,
    allowSundays: false,
    allowHolidays: true,
    b2cAllowedDays: [1, 2, 3, 4, 5],
    isB2B: true,
    isWarehousePickup: false,
  });
  assert.equal(b2bRes.ok, true);

  const pickupRes = validatePublicOrderDeliveryGate({
    storeStatus: 'open',
    deliveryDate: nextSaturday,
    cutoffEnabled: false,
    cutoffHourPublic: 17,
    allowSundays: false,
    allowHolidays: true,
    b2cAllowedDays: [1, 2, 3, 4, 5],
    isB2B: false,
    isWarehousePickup: true,
  });
  assert.equal(pickupRes.ok, true);
});

test('buildStorefrontRuntimeConfig precomputes nextValidDeliveryDate and isVacationRecessActive', () => {
  const today = getBogotaDateString();
  const futureStart = addBogotaDays(today, 2);
  const futureEnd = addBogotaDays(today, 3);
  const cfg = buildStorefrontRuntimeConfig(
    [
      { key: 'store_status', value: 'vacation_preorder' },
      { key: 'enable_cutoff_rules', value: 'false' },
      { key: 'allow_sunday_deliveries', value: 'false' },
      { key: 'allow_holiday_deliveries', value: 'false' },
      {
        key: 'store_vacation_config',
        value: JSON.stringify({
          enabled: true,
          startDate: futureStart,
          endDate: futureEnd,
          reopenTime: '06:00 AM',
          reasonTitle: 'Cierre Operativo',
        }),
      },
    ],
    []
  );

  assert.equal(cfg.storeStatus, 'vacation_preorder');
  assert.equal(cfg.isVacationRecessActive, true);
  assert.match(cfg.nextValidDeliveryDate || '', /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(cfg.nextValidDeliveryDate, futureStart);
  assert.notEqual(cfg.nextValidDeliveryDate, futureEnd);
});

test('buildStorefrontRuntimeConfig auto-expires vacation_preorder when endDate is in the past', () => {
  const today = getBogotaDateString();
  const pastStart = addBogotaDays(today, -6);
  const pastEnd = addBogotaDays(today, -5);
  const cfg = buildStorefrontRuntimeConfig(
    [
      { key: 'store_status', value: 'vacation_preorder' },
      {
        key: 'store_vacation_config',
        value: JSON.stringify({
          enabled: true,
          startDate: pastStart,
          endDate: pastEnd,
          reopenTime: '06:00 AM',
          reasonTitle: 'Festivo Vencido',
        }),
      },
    ],
    []
  );

  assert.equal(cfg.storeStatus, 'open');
  assert.equal(cfg.isVacationRecessActive, false);
});

test('resolveEffectiveStoreStatus never auto-expires manual closed status even with expired vacation endDate', () => {
  const today = getBogotaDateString();
  const res = resolveEffectiveStoreStatus(
    'closed',
    {
      enabled: true,
      startDate: addBogotaDays(today, -6),
      endDate: addBogotaDays(today, -5),
      reopenTime: '06:00 AM',
      reasonTitle: 'Festivo Vencido',
    },
    today
  );

  assert.equal(res.effectiveStatus, 'closed');
  assert.equal(res.isVacationRecessActive, false);
});
