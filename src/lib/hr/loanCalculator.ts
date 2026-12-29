import { addBogotaDays } from '@/lib/dateUtils';

export type LoanInterestBasis = 'none' | 'monthly_flat' | 'fortnightly_flat' | 'total_flat';

export interface LoanScheduleInput {
    principalCop: number;
    interestRatePct: number;
    interestBasis: LoanInterestBasis;
    installmentsCount: number;
    firstPeriodStart: string; // YYYY-MM-DD (1Q: YYYY-MM-01, 2Q: YYYY-MM-16)
}

export interface LoanInstallmentPlan {
    installmentNumber: number;
    scheduledPeriodStart: string;
    principalPartCop: number;
    interestPartCop: number;
    totalInstallmentCop: number;
}

export interface LoanScheduleResult {
    principalCop: number;
    totalInterestCop: number;
    totalPayableCop: number;
    installments: LoanInstallmentPlan[];
}

/**
 * Avanza al siguiente inicio de quincena (01 -> 16, 16 -> 01 del mes siguiente).
 */
export function advanceFortnightStart(periodStart: string, steps: number): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) return periodStart;
    let [y, m, d] = periodStart.split('-').map(Number);
    let isSecondHalf = d >= 16;

    for (let i = 0; i < steps; i++) {
        if (!isSecondHalf) {
            isSecondHalf = true;
        } else {
            isSecondHalf = false;
            m += 1;
            if (m > 12) {
                m = 1;
                y += 1;
            }
        }
    }
    const dayStr = isSecondHalf ? '16' : '01';
    return `${y}-${String(m).padStart(2, '0')}-${dayStr}`;
}

/**
 * Calcula plan de cuotas determinístico (SPEC.md §4 Bloque 3):
 * - none: 0
 * - total_flat: round(P * rate / 100)
 * - fortnightly_flat: round(P * (rate / 100) * N)
 * - monthly_flat: round(P * (rate / 100) * (N / 2))
 * Cuotas 1..N-1 usan Math.floor; la cuota N absorbe el residuo exacto para garantizar
 * SUM(total_installment_cop) === total_payable_cop.
 */
export function buildLoanSchedule(input: LoanScheduleInput): LoanScheduleResult {
    const principalCop = Math.max(0, Math.round(Number(input.principalCop) || 0));
    const ratePct = Math.max(0, Math.min(100, Number(input.interestRatePct) || 0));
    const n = Math.max(1, Math.min(60, Math.floor(Number(input.installmentsCount) || 1)));

    let totalInterestCop = 0;
    if (input.interestBasis === 'total_flat') {
        totalInterestCop = Math.round(principalCop * (ratePct / 100));
    } else if (input.interestBasis === 'fortnightly_flat') {
        totalInterestCop = Math.round(principalCop * (ratePct / 100) * n);
    } else if (input.interestBasis === 'monthly_flat') {
        totalInterestCop = Math.round(principalCop * (ratePct / 100) * (n / 2));
    }

    const totalPayableCop = principalCop + totalInterestCop;
    const basePrincipal = Math.floor(principalCop / n);
    const baseInterest = Math.floor(totalInterestCop / n);

    const installments: LoanInstallmentPlan[] = [];
    for (let i = 1; i <= n; i++) {
        const isLast = i === n;
        const principalPartCop = isLast
            ? principalCop - basePrincipal * (n - 1)
            : basePrincipal;
        const interestPartCop = isLast
            ? totalInterestCop - baseInterest * (n - 1)
            : baseInterest;
        const totalInstallmentCop = principalPartCop + interestPartCop;
        const scheduledPeriodStart = /^\d{4}-\d{2}-\d{2}$/.test(input.firstPeriodStart)
            ? advanceFortnightStart(input.firstPeriodStart, i - 1)
            : addBogotaDays(input.firstPeriodStart, (i - 1) * 15);

        installments.push({
            installmentNumber: i,
            scheduledPeriodStart,
            principalPartCop,
            interestPartCop,
            totalInstallmentCop,
        });
    }

    return {
        principalCop,
        totalInterestCop,
        totalPayableCop,
        installments,
    };
}
