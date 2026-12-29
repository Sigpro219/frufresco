/**
 * Motor puro de liquidación quincenal y cálculo de cupo mensual de compras por nómina
 * (Escenario 544 — Formato oficial INVESTMENTS CORTES SAS).
 */

export interface PayrollParamsSnapshot {
    smlv: number;
    transportAllowance: number;
    healthPct: number;
    pensionPct: number;
    purchaseCapPct: number;
}

export const DEFAULT_PAYROLL_PARAMS: PayrollParamsSnapshot = {
    smlv: 1750905,
    transportAllowance: 249095,
    healthPct: 4,
    pensionPct: 4,
    purchaseCapPct: 30,
};

export interface PayslipCalculationInput {
    salaryMonth: number;
    daysWorked: number;
    hasTransportAllowance: boolean;
    incapacityAmount?: number;
    overtimeOrdinaryAmount?: number;
    salaryBonusesAmount?: number;
    otherEarningsAmount?: number;
    ordinaryDeductionsAmount?: number;
    cratesDeductionAmount?: number;
    payrollAdvancesAmount?: number;
    loanDeductionsAmount?: number;
    params?: Partial<PayrollParamsSnapshot>;
}

export interface PayslipCalculationResult {
    salaryPeriod: number;
    incapacityAmount: number;
    overtimeOrdinaryAmount: number;
    transportAllowanceAmount: number;
    salaryBonusesAmount: number;
    otherEarningsAmount: number;
    totalEarnings: number;
    ibcBase: number;
    healthDeduction: number;
    pensionDeduction: number;
    ordinaryDeductionsAmount: number;
    cratesDeductionAmount: number;
    payrollAdvancesAmount: number;
    loanDeductionsAmount: number;
    totalDeductions: number;
    netPay: number;
}

const nonNegative = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Calcula los 19 rubros oficiales del desprendible quincenal.
 * Auxilio de transporte aplica únicamente si `hasTransportAllowance && salaryMonth > 0 && salaryMonth <= 2 * smlv`.
 * El IBC excluye auxilio de transporte y otros devengos no salariales.
 */
export function calculatePayslipTotals(input: PayslipCalculationInput): PayslipCalculationResult {
    const smlv = nonNegative(input.params?.smlv ?? DEFAULT_PAYROLL_PARAMS.smlv);
    const transportAllowance = nonNegative(input.params?.transportAllowance ?? DEFAULT_PAYROLL_PARAMS.transportAllowance);
    const healthPct = nonNegative(input.params?.healthPct ?? DEFAULT_PAYROLL_PARAMS.healthPct);
    const pensionPct = nonNegative(input.params?.pensionPct ?? DEFAULT_PAYROLL_PARAMS.pensionPct);

    const salaryMonth = nonNegative(input.salaryMonth);
    const daysWorked = Math.min(30, nonNegative(input.daysWorked));
    const incapacityAmount = Math.round(nonNegative(input.incapacityAmount));
    const overtimeOrdinaryAmount = Math.round(nonNegative(input.overtimeOrdinaryAmount));
    const salaryBonusesAmount = Math.round(nonNegative(input.salaryBonusesAmount));
    const otherEarningsAmount = Math.round(nonNegative(input.otherEarningsAmount));

    const salaryPeriod = Math.round((salaryMonth * daysWorked) / 30);
    const eligibleForTransport =
        Boolean(input.hasTransportAllowance) &&
        salaryMonth > 0 &&
        salaryMonth <= 2 * smlv;
    const transportAllowanceAmount = eligibleForTransport
        ? Math.round((transportAllowance * daysWorked) / 30)
        : 0;

    const totalEarnings =
        salaryPeriod +
        incapacityAmount +
        overtimeOrdinaryAmount +
        transportAllowanceAmount +
        salaryBonusesAmount +
        otherEarningsAmount;

    const ibcBase =
        salaryPeriod +
        incapacityAmount +
        overtimeOrdinaryAmount +
        salaryBonusesAmount;

    const healthDeduction = Math.round(ibcBase * (healthPct / 100));
    const pensionDeduction = Math.round(ibcBase * (pensionPct / 100));

    const ordinaryDeductionsAmount = Math.round(nonNegative(input.ordinaryDeductionsAmount));
    const cratesDeductionAmount = Math.round(nonNegative(input.cratesDeductionAmount));
    const payrollAdvancesAmount = Math.round(nonNegative(input.payrollAdvancesAmount));
    const loanDeductionsAmount = Math.round(nonNegative(input.loanDeductionsAmount));

    const totalDeductions =
        healthDeduction +
        pensionDeduction +
        ordinaryDeductionsAmount +
        cratesDeductionAmount +
        payrollAdvancesAmount +
        loanDeductionsAmount;

    const netPay = totalEarnings - totalDeductions;

    return {
        salaryPeriod,
        incapacityAmount,
        overtimeOrdinaryAmount,
        transportAllowanceAmount,
        salaryBonusesAmount,
        otherEarningsAmount,
        totalEarnings,
        ibcBase,
        healthDeduction,
        pensionDeduction,
        ordinaryDeductionsAmount,
        cratesDeductionAmount,
        payrollAdvancesAmount,
        loanDeductionsAmount,
        totalDeductions,
        netPay,
    };
}

/**
 * Calcula el tope máximo mensual de compras por nómina en COP (Escenario 695 Bloque 4).
 * Prohibido el fallback silencioso a 1 SMLV cuando baseSalary <= 0 en termino_indefinido.
 */
export function calculateMonthlyCapCop(
    baseSalary: number,
    smlv: number = DEFAULT_PAYROLL_PARAMS.smlv,
    capPct: number = DEFAULT_PAYROLL_PARAMS.purchaseCapPct,
    options?: {
        contractType?: 'termino_indefinido' | 'aprendizaje' | string | null;
        apprenticeshipStage?: 'lectiva' | 'practica' | string | null;
        senaLectivaPct?: number;
        senaPracticaPct?: number;
    }
): number {
    const cleanSmlv = nonNegative(smlv) || DEFAULT_PAYROLL_PARAMS.smlv;
    const cleanPct = nonNegative(capPct);

    if (options?.contractType === 'aprendizaje') {
        const senaPct = options.apprenticeshipStage === 'lectiva'
            ? (nonNegative(options.senaLectivaPct) || 50)
            : (nonNegative(options.senaPracticaPct) || 100);
        const senaSupport = Math.round(cleanSmlv * (senaPct / 100));
        return Math.round(senaSupport * (cleanPct / 100));
    }

    const cleanSalary = nonNegative(baseSalary);
    if (cleanSalary <= 0) return 0;
    return Math.round(cleanSalary * (cleanPct / 100));
}

/**
 * Extrae el monto de nómina desde `payroll_amount_cop` o, como fallback histórico, desde `notes`.
 */
export function parsePayrollMovementAmountCop(mov: {
    payroll_amount_cop?: number | string | null;
    notes?: string | null;
}): number {
    if (mov.payroll_amount_cop !== null && mov.payroll_amount_cop !== undefined) {
        const num = Number(mov.payroll_amount_cop);
        if (Number.isFinite(num) && num >= 0) return Math.round(num);
    }
    const notes = String(mov.notes || '');
    const match = notes.match(/Valor N[oó]mina:\s*\$?([0-9.,]+)/i);
    if (!match) return 0;
    const cleaned = match[1].replace(/\./g, '').replace(',', '.');
    const parsed = parseFloat(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}
