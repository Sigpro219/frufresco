/**
 * Motor puro de liquidación quincenal CST / SENA / UGPP / Integral / FSP
 * y cálculo de cupo mensual de compras por nómina (Escenario 695 Bloque 5).
 */

export interface PayrollParamsSnapshot {
    smlv: number;
    transportAllowance: number;
    healthPct: number;
    pensionPct: number;
    purchaseCapPct: number;
    senaLectivaPct: number;
    senaPracticaPct: number;
    senaEmployerHealthPct: number;
    ley1607Exonerated: boolean;
    epsDays1_2Pct: number;
    employerHealthPct: number;
    employerPensionPct: number;
    ccfPct: number;
    senaParafiscalPct: number;
    icbfParafiscalPct: number;
    arlRates: Record<string, number>;
    primaPct: number;
    cesantiasPct: number;
    intCesantiasPct: number;
    vacationsPct: number;
    monthlyHoursDivisor: number;
    sundaySurchargePct: number;
    multHed: number;
    multHen: number;
    multRn: number;
    overtimeCapFortnight: number;
    overtimeExcessRateMode: 'same_overtime_rate' | 'fixed_rate';
    overtimeExcessFixedCop: number;
    minNetPayMode: 'pct' | 'cop';
    minNetPayValue: number;
}

export const DEFAULT_PAYROLL_PARAMS: PayrollParamsSnapshot = {
    smlv: 1750905,
    transportAllowance: 249095,
    healthPct: 4,
    pensionPct: 4,
    purchaseCapPct: 30,
    senaLectivaPct: 50,
    senaPracticaPct: 100,
    senaEmployerHealthPct: 12.5,
    ley1607Exonerated: true,
    epsDays1_2Pct: 66.67,
    employerHealthPct: 8.5,
    employerPensionPct: 12,
    ccfPct: 4,
    senaParafiscalPct: 2,
    icbfParafiscalPct: 3,
    arlRates: { '1': 0.522, '2': 1.044, '3': 2.436, '4': 4.35, '5': 6.96 },
    primaPct: 8.33,
    cesantiasPct: 8.33,
    intCesantiasPct: 1,
    vacationsPct: 4.17,
    monthlyHoursDivisor: 220,
    sundaySurchargePct: 80,
    multHed: 1.25,
    multHen: 1.75,
    multRn: 0.35,
    overtimeCapFortnight: 24,
    overtimeExcessRateMode: 'same_overtime_rate',
    overtimeExcessFixedCop: 0,
    minNetPayMode: 'pct',
    minNetPayValue: 50,
};

export interface OvertimeRecordInput {
    work_date: string;
    overtime_type: 'HED' | 'HEN' | 'HEDF' | 'HENF' | 'RN' | 'RDF' | 'RNF';
    minutes: number;
}

export interface PayslipCalculationInput {
    salaryMonth: number;
    daysWorked: number;
    hasTransportAllowance: boolean;
    contractType?: 'termino_indefinido' | 'aprendizaje' | string | null;
    apprenticeshipStage?: 'lectiva' | 'practica' | string | null;
    salaryModality?: 'ordinario' | 'integral' | string | null;
    arlRiskClass?: number | null;
    mobilityAllowanceMonthly?: number;
    paidNonPlantLeaveDays?: number;
    incapacityAmount?: number;
    overtimeOrdinaryAmount?: number;
    surchargesAmount?: number;
    overtimeExcessBonusAmount?: number;
    overtimeRecords?: OvertimeRecordInput[];
    salaryBonusesAmount?: number;
    nonSalariedBonusesAmount?: number;
    otherEarningsAmount?: number;
    vacationEnjoyedAmount?: number;
    vacationCompensatedAmount?: number;
    ugppIncludeExcessInIbc?: boolean;
    ordinaryDeductionsAmount?: number;
    webStoreDeductionAmount?: number;
    segundasDeductionAmount?: number;
    rncDeductionAmount?: number;
    cratesDeductionAmount?: number;
    payrollAdvancesAmount?: number;
    loanDeductionsAmount?: number;
    inventoryShortageDeductionAmount?: number;
    routeShortageDeductionAmount?: number;
    params?: Partial<PayrollParamsSnapshot>;
}

export interface PayslipCalculationResult {
    salaryPeriod: number;
    incapacityAmount: number;
    overtimeOrdinaryAmount: number;
    surchargesAmount: number;
    overtimeExcessBonusAmount: number;
    transportAllowanceAmount: number;
    mobilityAllowanceAmount: number;
    salaryBonusesAmount: number;
    nonSalariedBonusesAmount: number;
    vacationEnjoyedAmount: number;
    vacationCompensatedAmount: number;
    otherEarningsAmount: number;
    totalEarnings: number;
    ibcBase: number;
    ugppNonSalariedPct: number;
    ugppExcess40Cop: number;
    healthDeduction: number;
    pensionDeduction: number;
    fspDeduction: number;
    webStoreDeductionAmount: number;
    segundasDeductionAmount: number;
    rncDeductionAmount: number;
    ordinaryDeductionsAmount: number;
    cratesDeductionAmount: number;
    payrollAdvancesAmount: number;
    loanDeductionsAmount: number;
    inventoryShortageDeductionAmount: number;
    routeShortageDeductionAmount: number;
    totalDeductions: number;
    netPay: number;
    minNetPayProtectedCop: number;
    netPayViolation: boolean;
    employerHealthCop: number;
    employerPensionCop: number;
    employerArlCop: number;
    employerCcfCop: number;
    employerSenaCop: number;
    employerIcbfCop: number;
    provisionPrimaCop: number;
    provisionCesantiasCop: number;
    provisionIntCesantiasCop: number;
    provisionVacationsCop: number;
}

const nonNegative = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Calcula los multiplicadores compuestos derivados de los 4 factores base en app_settings.
 */
export function getOvertimeMultiplier(
    type: OvertimeRecordInput['overtime_type'],
    params: Pick<PayrollParamsSnapshot, 'multHed' | 'multHen' | 'multRn' | 'sundaySurchargePct'>
): number {
    const sun = nonNegative(params.sundaySurchargePct) / 100;
    const hed = nonNegative(params.multHed);
    const hen = nonNegative(params.multHen);
    const rn = nonNegative(params.multRn);
    switch (type) {
        case 'HED': return hed;
        case 'HEN': return hen;
        case 'RN': return rn;
        case 'RDF': return sun;
        case 'RNF': return Number((rn + sun).toFixed(4));
        case 'HEDF': return Number((hed + sun).toFixed(4));
        case 'HENF': return Number((hen + sun).toFixed(4));
        default: return 1;
    }
}

/**
 * Calcula horas extras con split automático al tope quincenal (24h default) y recargos separados.
 */
export function computeOvertimeAndSurcharges(
    salaryMonth: number,
    records: OvertimeRecordInput[],
    params: PayrollParamsSnapshot
): { overtimeOrdinaryAmount: number; overtimeExcessBonusAmount: number; surchargesAmount: number } {
    const divisor = nonNegative(params.monthlyHoursDivisor) || 220;
    const hourlyRate = salaryMonth / divisor;
    const capMinutes = nonNegative(params.overtimeCapFortnight) * 60;

    const sorted = [...records].sort((a, b) => String(a.work_date).localeCompare(String(b.work_date)));
    let usedOtMinutes = 0;
    let otOrd = 0;
    let otExcess = 0;
    let surcharges = 0;

    for (const rec of sorted) {
        const mins = Math.max(0, Math.round(Number(rec.minutes) || 0));
        if (mins <= 0) continue;
        const mult = getOvertimeMultiplier(rec.overtime_type, params);

        if (rec.overtime_type === 'RN' || rec.overtime_type === 'RDF' || rec.overtime_type === 'RNF') {
            surcharges += (mins / 60) * hourlyRate * mult;
            continue;
        }

        const remainingCap = Math.max(0, capMinutes - usedOtMinutes);
        const salariedMins = Math.min(mins, remainingCap);
        const excessMins = mins - salariedMins;
        usedOtMinutes += salariedMins;

        if (salariedMins > 0) {
            otOrd += (salariedMins / 60) * hourlyRate * mult;
        }
        if (excessMins > 0) {
            if (params.overtimeExcessRateMode === 'fixed_rate' && params.overtimeExcessFixedCop > 0) {
                otExcess += (excessMins / 60) * params.overtimeExcessFixedCop;
            } else {
                otExcess += (excessMins / 60) * hourlyRate * mult;
            }
        }
    }

    return {
        overtimeOrdinaryAmount: Math.round(otOrd),
        overtimeExcessBonusAmount: Math.round(otExcess),
        surchargesAmount: Math.round(surcharges),
    };
}

/**
 * Calcula FSP progresivo según múltiplos de SMLV del IBC mensualizado.
 */
export function computeFspPct(monthlyIbc: number, smlv: number): number {
    if (smlv <= 0) return 0;
    const ratio = monthlyIbc / smlv;
    if (ratio < 4) return 0;
    if (ratio < 16) return 1.0;
    if (ratio < 17) return 1.2;
    if (ratio < 18) return 1.4;
    if (ratio < 19) return 1.6;
    if (ratio < 20) return 1.8;
    return 2.0;
}

/**
 * Calcula todos los rubros oficiales del desprendible quincenal (CST / SENA / UGPP / Integral).
 */
export function calculatePayslipTotals(input: PayslipCalculationInput): PayslipCalculationResult {
    const p: PayrollParamsSnapshot = {
        ...DEFAULT_PAYROLL_PARAMS,
        ...input.params,
        arlRates: { ...DEFAULT_PAYROLL_PARAMS.arlRates, ...(input.params?.arlRates || {}) },
    };

    const isApprentice = input.contractType === 'aprendizaje';
    const isIntegral = !isApprentice && input.salaryModality === 'integral';
    const daysWorked = Math.min(30, nonNegative(input.daysWorked));
    const salaryMonth = nonNegative(input.salaryMonth);

    const webStoreDeductionAmount = Math.round(nonNegative(input.webStoreDeductionAmount));
    const segundasDeductionAmount = Math.round(nonNegative(input.segundasDeductionAmount));
    const rncDeductionAmount = Math.round(nonNegative(input.rncDeductionAmount));
    const ordinaryDeductionsAmount = Math.round(nonNegative(input.ordinaryDeductionsAmount));
    const cratesDeductionAmount = Math.round(nonNegative(input.cratesDeductionAmount));
    const payrollAdvancesAmount = Math.round(nonNegative(input.payrollAdvancesAmount));
    const loanDeductionsAmount = Math.round(nonNegative(input.loanDeductionsAmount));
    const inventoryShortageDeductionAmount = Math.round(nonNegative(input.inventoryShortageDeductionAmount));
    const routeShortageDeductionAmount = Math.round(nonNegative(input.routeShortageDeductionAmount));

    const arlKey = String(input.arlRiskClass || 1);
    const arlPct = nonNegative(p.arlRates[arlKey] ?? p.arlRates['1'] ?? 0.522);

    if (isApprentice) {
        const senaPct = input.apprenticeshipStage === 'lectiva' ? p.senaLectivaPct : p.senaPracticaPct;
        const salaryPeriod = Math.round(p.smlv * (senaPct / 100) * (daysWorked / 30));
        const totalEarnings = salaryPeriod;
        const totalDeductions =
            webStoreDeductionAmount +
            segundasDeductionAmount +
            rncDeductionAmount +
            ordinaryDeductionsAmount +
            cratesDeductionAmount +
            payrollAdvancesAmount +
            loanDeductionsAmount +
            inventoryShortageDeductionAmount +
            routeShortageDeductionAmount;
        const netPay = totalEarnings - totalDeductions;
        const minNetPayProtectedCop =
            p.minNetPayMode === 'pct'
                ? Math.round(salaryPeriod * (p.minNetPayValue / 100))
                : Math.min(salaryPeriod, Math.round(p.minNetPayValue));

        const senaIbc = Math.round(p.smlv * (daysWorked / 30));
        const employerHealthCop = Math.round(senaIbc * (p.senaEmployerHealthPct / 100));
        const employerArlCop = input.apprenticeshipStage === 'practica' ? Math.round(senaIbc * (arlPct / 100)) : 0;

        return {
            salaryPeriod,
            incapacityAmount: 0,
            overtimeOrdinaryAmount: 0,
            surchargesAmount: 0,
            overtimeExcessBonusAmount: 0,
            transportAllowanceAmount: 0,
            mobilityAllowanceAmount: 0,
            salaryBonusesAmount: 0,
            nonSalariedBonusesAmount: 0,
            vacationEnjoyedAmount: 0,
            vacationCompensatedAmount: 0,
            otherEarningsAmount: 0,
            totalEarnings,
            ibcBase: 0,
            ugppNonSalariedPct: 0,
            ugppExcess40Cop: 0,
            healthDeduction: 0,
            pensionDeduction: 0,
            fspDeduction: 0,
            webStoreDeductionAmount,
            segundasDeductionAmount,
            rncDeductionAmount,
            ordinaryDeductionsAmount,
            cratesDeductionAmount,
            payrollAdvancesAmount,
            loanDeductionsAmount,
            inventoryShortageDeductionAmount,
            routeShortageDeductionAmount,
            totalDeductions,
            netPay,
            minNetPayProtectedCop,
            netPayViolation: netPay < minNetPayProtectedCop,
            employerHealthCop,
            employerPensionCop: 0,
            employerArlCop,
            employerCcfCop: 0,
            employerSenaCop: 0,
            employerIcbfCop: 0,
            provisionPrimaCop: 0,
            provisionCesantiasCop: 0,
            provisionIntCesantiasCop: 0,
            provisionVacationsCop: 0,
        };
    }

    const salaryPeriod = Math.round((salaryMonth * daysWorked) / 30);
    const transportEligibleDays = Math.max(0, daysWorked - nonNegative(input.paidNonPlantLeaveDays));
    const eligibleForTransport =
        !isIntegral &&
        Boolean(input.hasTransportAllowance) &&
        salaryMonth > 0 &&
        salaryMonth <= 2 * p.smlv;
    const transportAllowanceAmount = eligibleForTransport
        ? Math.round((p.transportAllowance * transportEligibleDays) / 30)
        : 0;

    const mobilityAllowanceAmount = Math.round((nonNegative(input.mobilityAllowanceMonthly) * daysWorked) / 30);
    const incapacityAmount = Math.round(nonNegative(input.incapacityAmount));
    const salaryBonusesAmount = Math.round(nonNegative(input.salaryBonusesAmount));
    const nonSalariedBonusesAmount = Math.round(nonNegative(input.nonSalariedBonusesAmount));
    const legacyOtherEarnings = Math.round(nonNegative(input.otherEarningsAmount));
    const vacationEnjoyedAmount = Math.round(nonNegative(input.vacationEnjoyedAmount));
    const otherEarningsAmount = legacyOtherEarnings;
    const vacationCompensatedAmount = Math.round(nonNegative(input.vacationCompensatedAmount));

    let overtimeOrdinaryAmount = Math.round(nonNegative(input.overtimeOrdinaryAmount));
    let surchargesAmount = Math.round(nonNegative(input.surchargesAmount));
    let overtimeExcessBonusAmount = Math.round(nonNegative(input.overtimeExcessBonusAmount));

    if (Array.isArray(input.overtimeRecords) && input.overtimeRecords.length > 0) {
        const otCalc = computeOvertimeAndSurcharges(salaryMonth, input.overtimeRecords, p);
        overtimeOrdinaryAmount = otCalc.overtimeOrdinaryAmount;
        surchargesAmount = otCalc.surchargesAmount;
        overtimeExcessBonusAmount = otCalc.overtimeExcessBonusAmount;
    }

    const salariedSubtotal =
        salaryPeriod +
        incapacityAmount +
        overtimeOrdinaryAmount +
        surchargesAmount +
        salaryBonusesAmount +
        vacationEnjoyedAmount;

    const nonSalariedTotal =
        mobilityAllowanceAmount +
        overtimeExcessBonusAmount +
        nonSalariedBonusesAmount;

    const totalRemuneration = salariedSubtotal + nonSalariedTotal;
    const ugppNonSalariedPct = totalRemuneration > 0
        ? Number(((nonSalariedTotal / totalRemuneration) * 100).toFixed(2))
        : 0;
    const ugppExcess40Cop = Math.max(0, Math.round(nonSalariedTotal - 0.4 * totalRemuneration));

    const totalEarnings =
        salariedSubtotal +
        legacyOtherEarnings +
        nonSalariedTotal +
        transportAllowanceAmount +
        vacationCompensatedAmount;

    const minIbc = Math.round((p.smlv * daysWorked) / 30);
    const maxIbc = Math.round((25 * p.smlv * daysWorked) / 30);
    let rawIbc = isIntegral ? Math.round(salariedSubtotal * 0.7) : salariedSubtotal;
    if (input.ugppIncludeExcessInIbc && ugppExcess40Cop > 0) {
        rawIbc += ugppExcess40Cop;
    }
    const ibcBase = rawIbc > 0 ? Math.min(maxIbc, Math.max(minIbc, rawIbc)) : 0;

    const healthDeduction = Math.round(ibcBase * (p.healthPct / 100));
    const pensionDeduction = Math.round(ibcBase * (p.pensionPct / 100));
    const annualizedMonthlyIbc = daysWorked > 0 ? (ibcBase * 30) / daysWorked : 0;
    const fspPct = computeFspPct(annualizedMonthlyIbc, p.smlv);
    const fspDeduction = Math.round(ibcBase * (fspPct / 100));

    const totalDeductions =
        healthDeduction +
        pensionDeduction +
        fspDeduction +
        webStoreDeductionAmount +
        segundasDeductionAmount +
        rncDeductionAmount +
        cratesDeductionAmount +
        loanDeductionsAmount +
        payrollAdvancesAmount +
        inventoryShortageDeductionAmount +
        routeShortageDeductionAmount +
        ordinaryDeductionsAmount;

    const netPay = totalEarnings - totalDeductions;
    const minNetPayProtectedCop =
        p.minNetPayMode === 'pct'
            ? Math.round(salaryPeriod * (p.minNetPayValue / 100))
            : Math.min(salaryPeriod, Math.round(p.minNetPayValue));

    const isExonerated = Boolean(p.ley1607Exonerated) && salaryMonth < 10 * p.smlv && !isIntegral;
    const employerHealthCop = isExonerated ? 0 : Math.round(ibcBase * (p.employerHealthPct / 100));
    const employerPensionCop = Math.round(ibcBase * (p.employerPensionPct / 100));
    const employerArlCop = Math.round(ibcBase * (arlPct / 100));
    const ccfBase = ibcBase + vacationCompensatedAmount;
    const employerCcfCop = Math.round(ccfBase * (p.ccfPct / 100));
    const employerSenaCop = isExonerated ? 0 : Math.round(ibcBase * (p.senaParafiscalPct / 100));
    const employerIcbfCop = isExonerated ? 0 : Math.round(ibcBase * (p.icbfParafiscalPct / 100));

    const prestBase = salariedSubtotal + transportAllowanceAmount;
    const provisionPrimaCop = isIntegral ? 0 : Math.round(prestBase * (p.primaPct / 100));
    const provisionCesantiasCop = isIntegral ? 0 : Math.round(prestBase * (p.cesantiasPct / 100));
    // Intereses sobre cesantías: 1% mensual del salario/base prestacional (= 12% anual de cesantías)
    const provisionIntCesantiasCop = isIntegral ? 0 : Math.round(prestBase * (p.intCesantiasPct / 100));
    const provisionVacationsCop = Math.round(salariedSubtotal * (p.vacationsPct / 100));

    return {
        salaryPeriod,
        incapacityAmount,
        overtimeOrdinaryAmount,
        surchargesAmount,
        overtimeExcessBonusAmount,
        transportAllowanceAmount,
        mobilityAllowanceAmount,
        salaryBonusesAmount,
        nonSalariedBonusesAmount,
        vacationEnjoyedAmount,
        vacationCompensatedAmount,
        otherEarningsAmount,
        totalEarnings,
        ibcBase,
        ugppNonSalariedPct,
        ugppExcess40Cop,
        healthDeduction,
        pensionDeduction,
        fspDeduction,
        webStoreDeductionAmount,
        segundasDeductionAmount,
        rncDeductionAmount,
        ordinaryDeductionsAmount,
        cratesDeductionAmount,
        payrollAdvancesAmount,
        loanDeductionsAmount,
        inventoryShortageDeductionAmount,
        routeShortageDeductionAmount,
        totalDeductions,
        netPay,
        minNetPayProtectedCop,
        netPayViolation: netPay < minNetPayProtectedCop,
        employerHealthCop,
        employerPensionCop,
        employerArlCop,
        employerCcfCop,
        employerSenaCop,
        employerIcbfCop,
        provisionPrimaCop,
        provisionCesantiasCop,
        provisionIntCesantiasCop,
        provisionVacationsCop,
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
