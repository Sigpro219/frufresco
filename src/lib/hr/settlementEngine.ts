/**
 * Motor puro de Vacaciones CST (Arts. 186-192) y Liquidaciones Legales
 * (Cesantías, Intereses 12%, Prima S1/S2, Vacaciones, Indemnización Art. 64 CST,
 * Salario Integral Art. 132, Aprendizaje SENA y descuento Art. 53 CST).
 * SPEC.md Escenario 695 Bloque 11.
 */
import { addBogotaDays, parseBogotaDate } from '@/lib/dateUtils';
import { DEFAULT_PAYROLL_PARAMS } from './payrollEngine';

export type SettlementType =
    | 'final_termination'
    | 'prima_s1'
    | 'prima_s2'
    | 'cesantias_annual'
    | 'cesantias_interest';

export type TerminationCause =
    | 'renuncia'
    | 'justa_causa'
    | 'sin_justa_causa'
    | 'mutuo_acuerdo'
    | 'fin_aprendizaje';

export interface VacationLedgerEntryLike {
    entry_type: 'opening_balance' | 'taken' | 'compensated' | 'adjustment' | 'termination_payout' | string;
    direction: 'credit' | 'debit' | string;
    business_days: number;
    status: 'pending' | 'approved' | 'applied' | 'rejected' | 'voided' | string;
}

export interface VacationBalanceResult {
    hasOpeningBalance: boolean;
    anchorDate: string | null;
    workedDaysSinceAnchor: number;
    accruedSinceAnchor: number;
    creditsApprovedOrApplied: number;
    debitsApprovedOrApplied: number;
    debitsPending: number;
    consolidatedBalanceDays: number;
    availableForRequestDays: number;
    maxCompensableDays: number;
    overduePeriods: number;
    overdueAlert: boolean;
}

export interface SettlementCalculationInput {
    settlementType: SettlementType;
    contractType?: 'termino_indefinido' | 'aprendizaje' | string | null;
    salaryModality?: 'ordinario' | 'integral' | string | null;
    baseSalaryCop: number;
    variableAvgCop?: number;
    hasTransportAllowance: boolean;
    smlv?: number;
    transportAllowance?: number;
    workedDays: number;
    daysCesantias?: number;
    daysSemester?: number;
    art53UnpaidDaysTotal?: number;
    art53UnpaidDaysCesantias?: number;
    art53UnpaidDaysPrima?: number;
    pendingVacationDays?: number;
    pendingSalaryCop?: number;
    terminationCause?: TerminationCause | null;
    deductionsLoansCop?: number;
    deductionsStoreWebCop?: number;
    deductionsSegundasCop?: number;
    deductionsRncCop?: number;
    deductionsCratesCop?: number;
    deductionsStatutoryCop?: number;
    deductionsOtherCop?: number;
}

export interface SettlementCalculationResult {
    baseSalaryCop: number;
    variableAvgCop: number;
    transportAllowanceCop: number;
    prestacionalBaseCop: number;
    workedDays: number;
    effectiveCesantiasDays: number;
    effectivePrimaDays: number;
    pendingSalaryCop: number;
    cesantiasCop: number;
    cesantiasInterestCop: number;
    primaCop: number;
    vacationCop: number;
    vacationDaysSettled: number;
    indemnityDays: number;
    indemnityCop: number;
    grossTotalCop: number;
    deductionsLoansCop: number;
    deductionsStoreWebCop: number;
    deductionsSegundasCop: number;
    deductionsRncCop: number;
    deductionsCratesCop: number;
    deductionsStatutoryCop: number;
    deductionsOtherCop: number;
    deductionsTotalCop: number;
    netPayableCop: number;
}

const nonNeg = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Retorna el último día calendario real del mes ('YYYY-MM-DD'), respetando febrero bisiesto y meses de 31 días.
 */
export function getMonthLastDay(yearMonth: string): string {
    const m = String(yearMonth || '').trim().match(/^(\d{4})-(\d{2})$/);
    if (!m) return '';
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo < 1 || mo > 12) return '';
    const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return `${m[1]}-${m[2]}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Calcula días comerciales colombianos (año 360 días / meses de 30 días), inclusivo en ambos extremos.
 */
export function calculateCommercial360Days(startDate: string, endDate: string): number {
    const m1 = String(startDate || '').trim().match(DATE_RE);
    const m2 = String(endDate || '').trim().match(DATE_RE);
    if (!m1 || !m2) return 0;
    if (endDate < startDate) return 0;
    const y1 = Number(m1[1]);
    const mo1 = Number(m1[2]);
    let d1 = Math.min(30, Number(m1[3]));
    if (mo1 === 2 && startDate === getMonthLastDay(startDate.slice(0, 7))) d1 = 30;
    const y2 = Number(m2[1]);
    const mo2 = Number(m2[2]);
    let d2 = Math.min(30, Number(m2[3]));
    if (mo2 === 2 && endDate === getMonthLastDay(endDate.slice(0, 7))) d2 = 30;
    const total = (y2 - y1) * 360 + (mo2 - mo1) * 30 + (d2 - d1) + 1;
    return Math.max(0, total);
}

/**
 * Cuenta días hábiles (excluye domingos y festivos oficiales de hr_colombia_holidays) y días calendario.
 */
export function countVacationBusinessAndCalendarDays(
    startDate: string,
    endDate: string,
    holidays: Set<string>
): { businessDays: number; calendarDays: number } {
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || endDate < startDate) {
        return { businessDays: 0, calendarDays: 0 };
    }
    let businessDays = 0;
    let calendarDays = 0;
    let cur = startDate;
    let guard = 0;
    while (cur <= endDate && guard < 1500) {
        calendarDays += 1;
        const dow = parseBogotaDate(cur).getUTCDay();
        if (dow !== 0 && !holidays.has(cur)) {
            businessDays += 1;
        }
        cur = addBogotaDays(cur, 1);
        guard += 1;
    }
    return { businessDays, calendarDays };
}

/**
 * Divide un rango de vacaciones disfrutadas en tramos exactos por quincena (01..15 y 16..finDeMesReal).
 */
export function splitVacationByFortnights(
    startDate: string,
    endDate: string
): Array<{ startDate: string; endDate: string; calendarDays: number }> {
    if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate) || endDate < startDate) {
        return [];
    }
    const segments: Array<{ startDate: string; endDate: string; calendarDays: number }> = [];
    let cur = startDate;
    let guard = 0;
    while (cur <= endDate && guard < 200) {
        const ym = cur.slice(0, 7);
        const day = Number(cur.slice(8, 10));
        const segBoundary = day <= 15 ? `${ym}-15` : getMonthLastDay(ym);
        const segEnd = segBoundary < endDate ? segBoundary : endDate;
        const segStartMs = parseBogotaDate(cur).getTime();
        const segEndMs = parseBogotaDate(segEnd).getTime();
        const calendarDays = Math.round((segEndMs - segStartMs) / 86_400_000) + 1;
        segments.push({ startDate: cur, endDate: segEnd, calendarDays });
        cur = addBogotaDays(segEnd, 1);
        guard += 1;
    }
    return segments;
}

/**
 * Calcula saldo consolidado, saldo disponible para radicación y alerta de acumulación CST (Arts. 186-192).
 */
export function calculateVacationBalance(input: {
    contractType?: string | null;
    hireDate?: string | null;
    cutoverDate?: string | null;
    asOfDate: string;
    art53UnpaidDaysSinceAnchor?: number;
    entries: VacationLedgerEntryLike[];
}): VacationBalanceResult {
    if (input.contractType === 'aprendizaje') {
        return {
            hasOpeningBalance: false,
            anchorDate: null,
            workedDaysSinceAnchor: 0,
            accruedSinceAnchor: 0,
            creditsApprovedOrApplied: 0,
            debitsApprovedOrApplied: 0,
            debitsPending: 0,
            consolidatedBalanceDays: 0,
            availableForRequestDays: 0,
            maxCompensableDays: 0,
            overduePeriods: 0,
            overdueAlert: false,
        };
    }

    const activeEntries = (input.entries || []).filter(
        (e) => e.status !== 'voided' && e.status !== 'rejected'
    );
    const hasOpeningBalance = activeEntries.some((e) => e.entry_type === 'opening_balance');

    let anchorDate: string | null = null;
    const hireDate = input.hireDate && DATE_RE.test(input.hireDate) ? input.hireDate : null;
    const cutoverDate = input.cutoverDate && DATE_RE.test(input.cutoverDate) ? input.cutoverDate : null;

    if (hasOpeningBalance && cutoverDate && (!hireDate || hireDate <= cutoverDate)) {
        anchorDate = cutoverDate;
    } else if (hireDate) {
        anchorDate = hireDate;
    } else if (cutoverDate) {
        anchorDate = cutoverDate;
    }

    const rawWorked = anchorDate && input.asOfDate >= anchorDate
        ? calculateCommercial360Days(anchorDate, input.asOfDate)
        : 0;
    const workedDaysSinceAnchor = Math.max(0, rawWorked - nonNeg(input.art53UnpaidDaysSinceAnchor));
    const accruedSinceAnchor = Number(((workedDaysSinceAnchor * 15) / 360).toFixed(2));

    let creditsApprovedOrApplied = 0;
    let debitsApprovedOrApplied = 0;
    let debitsPending = 0;

    for (const e of activeEntries) {
        const days = nonNeg(e.business_days);
        if (e.direction === 'credit' && (e.status === 'approved' || e.status === 'applied')) {
            creditsApprovedOrApplied += days;
        } else if (e.direction === 'debit') {
            if (e.status === 'approved' || e.status === 'applied') {
                debitsApprovedOrApplied += days;
            } else if (e.status === 'pending') {
                debitsPending += days;
            }
        }
    }

    const consolidatedBalanceDays = Number(
        (creditsApprovedOrApplied + accruedSinceAnchor - debitsApprovedOrApplied).toFixed(2)
    );
    const availableForRequestDays = Number((consolidatedBalanceDays - debitsPending).toFixed(2));
    const maxCompensableDays = Math.floor(Math.max(0, availableForRequestDays) / 2);
    const overduePeriods = Math.floor(Math.max(0, consolidatedBalanceDays) / 15);
    const overdueAlert = consolidatedBalanceDays >= 15 || overduePeriods >= 2;

    return {
        hasOpeningBalance,
        anchorDate,
        workedDaysSinceAnchor,
        accruedSinceAnchor,
        creditsApprovedOrApplied: Number(creditsApprovedOrApplied.toFixed(2)),
        debitsApprovedOrApplied: Number(debitsApprovedOrApplied.toFixed(2)),
        debitsPending: Number(debitsPending.toFixed(2)),
        consolidatedBalanceDays,
        availableForRequestDays,
        maxCompensableDays,
        overduePeriods,
        overdueAlert,
    };
}

/**
 * Motor exacto de Liquidación Definitiva, Prima S1/S2, Cesantías e Intereses 12% (CST Colombia).
 */
export function calculateSettlement(input: SettlementCalculationInput): SettlementCalculationResult {
    const smlv = nonNeg(input.smlv) || DEFAULT_PAYROLL_PARAMS.smlv;
    const transportCfg = input.transportAllowance !== undefined
        ? nonNeg(input.transportAllowance)
        : DEFAULT_PAYROLL_PARAMS.transportAllowance;
    const isApprentice = input.contractType === 'aprendizaje';
    const isIntegral = !isApprentice && input.salaryModality === 'integral';

    const baseSalaryCop = Math.round(nonNeg(input.baseSalaryCop));
    const variableAvgCop = Math.round(nonNeg(input.variableAvgCop));
    const pendingSalaryCop = Math.round(nonNeg(input.pendingSalaryCop));
    const workedDays = nonNeg(input.workedDays);

    const art53Total = nonNeg(input.art53UnpaidDaysTotal);
    const daysCesantiasRaw = input.daysCesantias !== undefined ? nonNeg(input.daysCesantias) : workedDays;
    const daysPrimaRaw = input.daysSemester !== undefined ? nonNeg(input.daysSemester) : workedDays;
    const art53Ces = input.art53UnpaidDaysCesantias !== undefined ? nonNeg(input.art53UnpaidDaysCesantias) : art53Total;
    const art53Prima = input.art53UnpaidDaysPrima !== undefined ? nonNeg(input.art53UnpaidDaysPrima) : art53Total;

    const effectiveCesantiasDays = Math.max(0, daysCesantiasRaw - art53Ces);
    const effectivePrimaDays = Math.max(0, daysPrimaRaw - art53Prima);
    const effectiveWorkedDays = Math.max(0, workedDays - art53Total);

    const transportAllowanceCop =
        !isApprentice && !isIntegral && input.hasTransportAllowance && baseSalaryCop > 0 && baseSalaryCop <= 2 * smlv
            ? Math.round(transportCfg)
            : 0;
    const prestacionalBaseCop = isApprentice ? 0 : Math.round(baseSalaryCop + variableAvgCop + transportAllowanceCop);

    const pendingVacationDays = nonNeg(input.pendingVacationDays);

    let cesantiasCop = 0;
    let cesantiasInterestCop = 0;
    let primaCop = 0;
    let vacationCop = 0;
    let vacationDaysSettled = 0;
    let indemnityDays = 0;
    let indemnityCop = 0;

    if (!isApprentice) {
        if (!isIntegral) {
            const cesBase = Math.round((prestacionalBaseCop * effectiveCesantiasDays) / 360);
            if (input.settlementType === 'final_termination' || input.settlementType === 'cesantias_annual') {
                cesantiasCop = cesBase;
            }
            if (input.settlementType === 'final_termination' || input.settlementType === 'cesantias_interest') {
                cesantiasInterestCop = Math.round((cesBase * effectiveCesantiasDays * 0.12) / 360);
            }
            if (
                input.settlementType === 'final_termination' ||
                input.settlementType === 'prima_s1' ||
                input.settlementType === 'prima_s2'
            ) {
                primaCop = Math.round((prestacionalBaseCop * effectivePrimaDays) / 360);
            }
        }

        if (input.settlementType === 'final_termination') {
            vacationDaysSettled = Number(pendingVacationDays.toFixed(2));
            // Art. 192 CST: vacaciones sobre salario base únicamente (sin auxilio de transporte)
            vacationCop = Math.round((baseSalaryCop * pendingVacationDays) / 30);

            if (
                (input.contractType || 'termino_indefinido') === 'termino_indefinido' &&
                input.terminationCause === 'sin_justa_causa' &&
                baseSalaryCop > 0
            ) {
                if (baseSalaryCop < 10 * smlv) {
                    indemnityDays = workedDays <= 360 ? 30 : 30 + ((workedDays - 360) / 360) * 20;
                } else {
                    indemnityDays = workedDays <= 360 ? 20 : 20 + ((workedDays - 360) / 360) * 15;
                }
                indemnityCop = Math.round((baseSalaryCop / 30) * indemnityDays);
            }
        }
    }

    const grossTotalCop =
        pendingSalaryCop + cesantiasCop + cesantiasInterestCop + primaCop + vacationCop + indemnityCop;

    const deductionsLoansCop = Math.round(nonNeg(input.deductionsLoansCop));
    const deductionsStoreWebCop = Math.round(nonNeg(input.deductionsStoreWebCop));
    const deductionsSegundasCop = Math.round(nonNeg(input.deductionsSegundasCop));
    const deductionsRncCop = Math.round(nonNeg(input.deductionsRncCop));
    const deductionsCratesCop = Math.round(nonNeg(input.deductionsCratesCop));
    const deductionsStatutoryCop = Math.round(nonNeg(input.deductionsStatutoryCop));
    const deductionsOtherCop = Math.round(nonNeg(input.deductionsOtherCop));

    const deductionsTotalCop =
        deductionsLoansCop +
        deductionsStoreWebCop +
        deductionsSegundasCop +
        deductionsRncCop +
        deductionsCratesCop +
        deductionsStatutoryCop +
        deductionsOtherCop;

    const netPayableCop = grossTotalCop - deductionsTotalCop;

    return {
        baseSalaryCop,
        variableAvgCop,
        transportAllowanceCop,
        prestacionalBaseCop,
        workedDays: effectiveWorkedDays,
        effectiveCesantiasDays,
        effectivePrimaDays,
        pendingSalaryCop,
        cesantiasCop,
        cesantiasInterestCop,
        primaCop,
        vacationCop,
        vacationDaysSettled,
        indemnityDays: Number(indemnityDays.toFixed(4)),
        indemnityCop,
        grossTotalCop,
        deductionsLoansCop,
        deductionsStoreWebCop,
        deductionsSegundasCop,
        deductionsRncCop,
        deductionsCratesCop,
        deductionsStatutoryCop,
        deductionsOtherCop,
        deductionsTotalCop,
        netPayableCop,
    };
}
