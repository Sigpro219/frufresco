export const WOMPI_AMOUNT_TOLERANCE_CENTS = 100;

export type WompiApprovalValidationResult =
    | {
          ok: true;
          expectedCents: number;
          providedCents: number;
          currency: string;
      }
    | {
          ok: false;
          reason: 'invalid_currency' | 'invalid_amount' | 'amount_mismatch';
          expectedCents: number;
          providedCents: number;
          currency: string;
      };

/**
 * Valida moneda COP y correspondencia exacta de monto (tolerancia <= 100 centavos = $1 COP)
 * antes de marcar un pedido como Pagado desde el webhook de Wompi.
 */
export function validateWompiApprovalPayload(input: {
    currency?: unknown;
    amountInCents?: unknown;
    orderTotalCop?: unknown;
}): WompiApprovalValidationResult {
    const currency = String(input.currency ?? '').trim().toUpperCase();
    const providedCents = Number(input.amountInCents);
    const expectedCents = Math.round(Number(input.orderTotalCop ?? 0) * 100);

    if (currency !== 'COP') {
        return {
            ok: false,
            reason: 'invalid_currency',
            expectedCents: Number.isFinite(expectedCents) ? expectedCents : 0,
            providedCents: Number.isFinite(providedCents) ? providedCents : 0,
            currency,
        };
    }

    if (!Number.isFinite(providedCents) || providedCents <= 0 || !Number.isFinite(expectedCents) || expectedCents <= 0) {
        return {
            ok: false,
            reason: 'invalid_amount',
            expectedCents: Number.isFinite(expectedCents) ? expectedCents : 0,
            providedCents: Number.isFinite(providedCents) ? providedCents : 0,
            currency,
        };
    }

    if (Math.abs(providedCents - expectedCents) > WOMPI_AMOUNT_TOLERANCE_CENTS) {
        return {
            ok: false,
            reason: 'amount_mismatch',
            expectedCents,
            providedCents,
            currency,
        };
    }

    return {
        ok: true,
        expectedCents,
        providedCents,
        currency,
    };
}
