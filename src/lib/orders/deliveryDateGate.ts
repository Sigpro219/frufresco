import {
  calculateStandardMinDeliveryDate,
  formatDateToYYYYMMDD,
  getNextValidDeliveryDate,
  isValidDeliveryDate,
  type StoreVacationConfig,
} from '@/lib/colombianHolidays';

export type PublicOrderStoreStatus = 'open' | 'vacation_preorder' | 'closed';

export interface PublicOrderDeliveryGateInput {
  storeStatus: PublicOrderStoreStatus;
  vacationConfig?: StoreVacationConfig | null;
  deliveryDate?: string | null;
  cutoffEnabled: boolean;
  cutoffHourPublic: number;
  allowSundays: boolean;
  allowHolidays: boolean;
  b2cAllowedDays?: number[] | null;
  isB2B?: boolean;
  isWarehousePickup?: boolean;
}

export type PublicOrderDeliveryGateResult =
  | {
      ok: true;
      minDeliveryDate: string;
    }
  | {
      ok: false;
      httpStatus: 403 | 422;
      code: 'STORE_CLOSED' | 'INVALID_DELIVERY_DATE';
      error: string;
      nextValidDate?: string;
    };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates store_status and delivery_date against cutoff, Sundays, holidays, recess, and B2C allowed days. */
export function validatePublicOrderDeliveryGate(
  params: PublicOrderDeliveryGateInput
): PublicOrderDeliveryGateResult {
  if (params.storeStatus === 'closed') {
    return {
      ok: false,
      httpStatus: 403,
      code: 'STORE_CLOSED',
      error:
        'La tienda se encuentra cerrada temporalmente. Guarda tu carrito para nuestra reapertura.',
    };
  }

  const effectiveAllowedDays =
    !params.isB2B &&
    !params.isWarehousePickup &&
    Array.isArray(params.b2cAllowedDays) &&
    params.b2cAllowedDays.length > 0
      ? params.b2cAllowedDays
      : null;

  const minDeliveryDate = calculateStandardMinDeliveryDate(
    params.cutoffEnabled,
    params.cutoffHourPublic,
    params.allowSundays,
    params.allowHolidays,
    params.vacationConfig,
    effectiveAllowedDays
  );

  const rawDate = typeof params.deliveryDate === 'string' ? params.deliveryDate.trim().slice(0, 10) : '';
  const hasValidFormat = ISO_DATE_RE.test(rawDate);

  if (!hasValidFormat) {
    const nextValidDate = formatDateToYYYYMMDD(
      getNextValidDeliveryDate(
        minDeliveryDate,
        params.allowSundays,
        params.allowHolidays,
        params.vacationConfig,
        effectiveAllowedDays
      )
    );
    return {
      ok: false,
      httpStatus: 422,
      code: 'INVALID_DELIVERY_DATE',
      error: `La fecha de entrega es obligatoria o tiene formato inválido. Próxima fecha habilitada: ${nextValidDate}.`,
      nextValidDate,
    };
  }

  const dateCheck = isValidDeliveryDate(
    rawDate,
    params.allowSundays,
    params.allowHolidays,
    params.vacationConfig,
    effectiveAllowedDays
  );

  if (rawDate < minDeliveryDate || !dateCheck.valid) {
    const baseCandidate = rawDate < minDeliveryDate ? minDeliveryDate : rawDate;
    const nextValidDate = formatDateToYYYYMMDD(
      getNextValidDeliveryDate(
        baseCandidate,
        params.allowSundays,
        params.allowHolidays,
        params.vacationConfig,
        effectiveAllowedDays
      )
    );
    return {
      ok: false,
      httpStatus: 422,
      code: 'INVALID_DELIVERY_DATE',
      error:
        dateCheck.reason ||
        `La fecha seleccionada (${rawDate}) no está habilitada para despacho. Próxima fecha disponible: ${nextValidDate}.`,
      nextValidDate,
    };
  }

  return {
    ok: true,
    minDeliveryDate,
  };
}
