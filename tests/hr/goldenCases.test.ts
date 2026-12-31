import test from 'node:test';
import assert from 'node:assert/strict';
import {
    calculatePayslipTotals,
    calculateMonthlyCapCop,
    DEFAULT_PAYROLL_PARAMS,
} from '../../src/lib/hr/payrollEngine';
import { buildLoanSchedule } from '../../src/lib/hr/loanCalculator';
import { calculateCollaboratorCheckoutPricing } from '../../src/lib/hr/collaboratorCheckoutPricing';
import { generateBankDispersionFile, validateBankExportReadiness } from '../../src/lib/hr/bankDispersionExport';
import { buildWorldOfficePayrollEntries, buildWorldOfficeSettlementEntries, WorldOfficeMissingNitError } from '../../src/lib/hr/worldOfficePayrollExport';
import {
    buildBiometricConsent1581PrintHtml,
    buildCollaboratorBadgePrintHtml,
    buildCollaboratorBadgesBatchPrintHtml,
    buildPayslipPrintHtml,
    buildVacationNoticePrintHtml,
    buildFinalSettlementPrintHtml,
    escapeHtml,
    sanitizeBadgeSvgMarkup,
} from '../../src/lib/hr/hrGoldenPrint';
import {
    HR_AVATAR_PRESET_VALUES,
    resolvePublicAvatarUrl,
    resolvePrivatePortraitUrl,
} from '../../src/lib/hr/hrAvatarCatalog';
import fs from 'node:fs';
import path from 'node:path';
import {
    evaluateFaceMatch,
    evaluateLivenessScores,
    evaluatePunchSequenceTransition,
    extractValidEmbedding,
    findBestFaceMatch,
    resolveEffectivePunchAt,
    resolvePunchWorkDate,
} from '../../src/lib/hr/biometricsHelpers';
import { sortQueuedPunchesChronologically } from '../../src/lib/hr/biometriaOfflineQueue';
import {
    formatApprovalStatusLabel,
    formatAuditActionLabel,
    formatAuditDetailsSummary,
    formatAuditModuleLabel,
    formatContractTypeLabel,
    formatDocExpirationStatusLabel,
    formatEmploymentStatusLabel,
    formatEntrySideLabel,
    formatHistoryEventTypeLabel,
    formatHrRoleLabel,
    formatLoanBasisLabel,
    formatLoanStatusLabel,
    formatOperationalRoleSourceLabel,
    formatPaymentMethodLabel,
    formatPaymentStatusLabel,
    formatPeriodStatusLabel,
    formatPucThirdPartyLabel,
    formatPunchMethodLabel,
    formatPunchStatusLabel,
    formatPunchTypeLabel,
    formatRncStatusLabel,
    formatSettlementTypeLabel,
    formatVacationEntryLabel,
} from '../../src/lib/hr/hrUiLabels';
import { checkUserPermission } from '../../src/lib/auth/permissionUtils';
import {
    calculateCommercial360Days,
    calculateSettlement,
    calculateVacationBalance,
    countVacationBusinessAndCalendarDays,
    getMonthLastDay,
    splitVacationByFortnights,
} from '../../src/lib/hr/settlementEngine';
import {
    calculatePilaContributorRow,
    generatePilaFlatTxt,
    roundPila100,
    splitCollaboratorFullName,
    validatePilaReadiness,
} from '../../src/lib/hr/pilaExport';
import { generateCesantiasFundsWorkbook, validateCesantiasFundsReadiness } from '../../src/lib/hr/bankDispersionExport';

test('GC-01: Madrugada + Movilidad + Exceso 24h + Semáforo UGPP 40% + Cruce Medianoche', () => {
    const overtimeRecords = Array.from({ length: 6 }, (_, i) => ({
        work_date: `2026-12-${String(i + 1).padStart(2, '0')}`,
        overtime_type: 'HED' as const,
        minutes: 300, // 5h * 6 = 30h HED
    }));

    const res = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        mobilityAllowanceMonthly: 1000000,
        overtimeRecords,
        params: DEFAULT_PAYROLL_PARAMS,
    });

    assert.equal(res.salaryPeriod, 875453);
    assert.equal(res.transportAllowanceAmount, 124548);
    assert.equal(res.mobilityAllowanceAmount, 500000);
    assert.equal(res.overtimeOrdinaryAmount, 238760);
    assert.equal(res.overtimeExcessBonusAmount, 59690);
    assert.equal(res.ugppNonSalariedPct, 33.44);
    assert.equal(res.ugppExcess40Cop, 0);
    assert.equal(res.ibcBase, 1114213);
    assert.equal(res.healthDeduction, 44569);
    assert.equal(res.pensionDeduction, 44569);

    // Variante +$250.000 bono no salarial -> 42.09% Ámbar, ugpp_excess_40_cop = $40.129
    const amber = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        mobilityAllowanceMonthly: 1000000,
        overtimeRecords,
        nonSalariedBonusesAmount: 250000,
        params: DEFAULT_PAYROLL_PARAMS,
    });
    assert.equal(amber.ugppNonSalariedPct, 42.09);
    assert.equal(amber.ugppExcess40Cop, 40129);

    // Cruce de medianoche: salida 04:05 AM (09:05Z) en turno 18:00->04:00 atribuida al día anterior
    const wd = resolvePunchWorkDate('2026-12-10T09:05:00.000Z', {
        start_time: '18:00',
        end_time: '04:00',
        crosses_midnight: true,
    });
    assert.equal(wd, '2026-12-09');
});

test('GC-02: Aprendiz SENA etapa práctica vs. etapa lectiva', () => {
    const practica = calculatePayslipTotals({
        salaryMonth: 0,
        daysWorked: 15,
        hasTransportAllowance: true,
        contractType: 'aprendizaje',
        apprenticeshipStage: 'practica',
        arlRiskClass: 3,
        params: DEFAULT_PAYROLL_PARAMS,
    });
    assert.equal(practica.salaryPeriod, 875453);
    assert.equal(practica.transportAllowanceAmount, 0);
    assert.equal(practica.healthDeduction, 0);
    assert.equal(practica.pensionDeduction, 0);
    assert.equal(practica.fspDeduction, 0);
    assert.equal(practica.netPay, 875453);
    assert.equal(practica.employerHealthCop, 109432);
    assert.equal(practica.employerArlCop, 21326);
    assert.equal(practica.employerPensionCop, 0);
    assert.equal(practica.employerCcfCop, 0);
    assert.equal(practica.provisionPrimaCop, 0);

    const lectiva = calculatePayslipTotals({
        salaryMonth: 0,
        daysWorked: 15,
        hasTransportAllowance: true,
        contractType: 'aprendizaje',
        apprenticeshipStage: 'lectiva',
        arlRiskClass: 3,
        params: DEFAULT_PAYROLL_PARAMS,
    });
    assert.equal(lectiva.salaryPeriod, 437726);
    assert.equal(lectiva.employerHealthCop, 109432);
    assert.equal(lectiva.employerArlCop, 0);
});

test('GC-03: Pedido Web $151.000 (envío gratis >= $150k antes de 5%) + cupo sobre base', () => {
    const cap = calculateMonthlyCapCop(1750905, 1750905, 30);
    assert.equal(cap, 525272);

    const checkout = calculateCollaboratorCheckoutPricing({
        items: [{ productId: 'prod-1', quantity: 1, unitPrice: 151000 }],
        fulfillmentMode: 'delivery',
        employeeFreeShippingMin: 150000,
        employeeDeliveryFee: 12000,
        discountPct: 5,
    });
    assert.equal(checkout.deliveryFee, 0);
    assert.equal(checkout.discountAmount, 7550);
    assert.equal(checkout.total, 143450);
    assert.ok(checkout.total <= cap);
});

test('GC-04: Préstamo 12 cuotas + Mínimo Neto (violación vs. RNC pospuesto) + Bancos + WO', () => {
    const schedule = buildLoanSchedule({
        principalCop: 1200000,
        interestRatePct: 2,
        interestBasis: 'monthly_flat',
        installmentsCount: 12,
        firstPeriodStart: '2026-12-01',
    });
    assert.equal(schedule.totalPayableCop, 1344000);
    assert.equal(schedule.installments.length, 12);
    assert.equal(schedule.installments[0].totalInstallmentCop, 112000);
    assert.equal(
        schedule.installments.reduce((a, b) => a + b.totalInstallmentCop, 0),
        1344000
    );

    const blocked = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        webStoreDeductionAmount: 280000,
        rncDeductionAmount: 147965,
        loanDeductionsAmount: 112000,
        params: DEFAULT_PAYROLL_PARAMS,
    });
    assert.equal(blocked.netPay, 390000);
    assert.equal(blocked.minNetPayProtectedCop, 437727);
    assert.equal(blocked.netPayViolation, true);

    const unblocked = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        webStoreDeductionAmount: 280000,
        rncDeductionAmount: 0,
        loanDeductionsAmount: 112000,
        params: DEFAULT_PAYROLL_PARAMS,
    });
    assert.equal(unblocked.netPay, 537965);
    assert.equal(unblocked.netPayViolation, false);

    // Bancos: longitudes exactas, CRLF y aserción de suma
    const payees = [{
        collaboratorId: 'c1',
        name: 'JOSE PEREZ',
        documentType: 'CC',
        documentId: '1000123456',
        bankName: 'Bancolombia',
        accountType: 'ahorros',
        accountNumber: '12345678901',
        amountCop: unblocked.netPay,
    }];
    const payer = {
        companyNit: '901393217-5',
        companyName: 'INVESTMENTS CORTES SAS',
        payerBank: 'bancolombia',
        payerAccount: '98765432100',
        payerAccountType: 'ahorros',
        bancolombiaAgreement: '12345',
        daviviendaAgreement: '67890',
        bogotaAgreement: '11223',
        transmissionDate: '2026-12-15',
    };
    assert.deepEqual(validateBankExportReadiness('bancolombia_pab', payees, payer), []);
    const pab = generateBankDispersionFile('bancolombia_pab', payees, payer);
    const pabLines = String(pab.data).split('\r\n').filter((l) => l.length > 0);
    assert.equal(pabLines[0].length, 106);
    assert.ok(pabLines[0].endsWith('98765432100S'));
    assert.equal(pabLines[1].length, 156);

    const dav = generateBankDispersionFile('davivienda', payees, payer);
    const davLines = String(dav.data).split('\r\n').filter((l) => l.length > 0);
    assert.equal(davLines[0].length, 170);
    assert.equal(davLines[1].length, 170);

    const bog = generateBankDispersionFile('bogota', payees, payer);
    const bogLines = String(bog.data).split('\r\n').filter((l) => l.length > 0);
    assert.equal(bogLines[0].length, 240);
    assert.equal(bogLines[1].length, 240);

    // World Office: partida doble exacta y separación VACACIONES_DISFRUTADAS vs INCAPACIDADES
    const wo = buildWorldOfficePayrollEntries({
        slips: [{
            collaborator_id: 'c1',
            collaborator_name: 'JOSE PEREZ',
            document_id: '1000123456',
            contract_type: 'termino_indefinido',
            cost_center: 'OPERACIONES',
            salary_period: unblocked.salaryPeriod,
            transport_allowance_amount: unblocked.transportAllowanceAmount,
            health_deduction: unblocked.healthDeduction,
            pension_deduction: unblocked.pensionDeduction,
            web_store_deduction_amount: unblocked.webStoreDeductionAmount,
            loan_deductions_amount: unblocked.loanDeductionsAmount,
            net_pay: unblocked.netPay,
        }],
        collaboratorsById: new Map(),
        accountMap: [
            { concept_code: 'SALARIO_BASE', cost_center_scope: 'ALL', puc_account: '520506', entry_type: 'debit', third_party_mode: 'collaborator' },
            { concept_code: 'AUX_TRANSPORTE', cost_center_scope: 'ALL', puc_account: '520527', entry_type: 'debit', third_party_mode: 'collaborator' },
            { concept_code: 'RET_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '237005', entry_type: 'credit', third_party_mode: 'collaborator' },
            { concept_code: 'RET_PENSION_EMP', cost_center_scope: 'ALL', puc_account: '238030', entry_type: 'credit', third_party_mode: 'collaborator' },
            { concept_code: 'CXC_TIENDA_WEB', cost_center_scope: 'ALL', puc_account: '136510', entry_type: 'credit', third_party_mode: 'collaborator' },
            { concept_code: 'CXC_PRESTAMOS', cost_center_scope: 'ALL', puc_account: '136515', entry_type: 'credit', third_party_mode: 'collaborator' },
            { concept_code: 'SALARIOS_POR_PAGAR', cost_center_scope: 'ALL', puc_account: '250505', entry_type: 'credit', third_party_mode: 'collaborator' },
        ],
        ssEntities: [],
        company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
        periodLabel: '1Q Dic 2026',
    });
    assert.equal(wo.totalDebit, wo.totalCredit);
    assert.ok(wo.totalDebit > 0);
});

test('GC-05 & Golden Print: RBAC Zero-Trust y escapeHtml sin Google Fonts', () => {
    assert.equal(checkUserPermission({ role: 'staff', custom_permissions: ['*'] }, 'admin.hr.manager'), false);
    assert.equal(checkUserPermission({ role: 'staff', custom_permissions: ['admin.hr.auditor'] }, 'admin.hr.auditor'), true);
    assert.equal(checkUserPermission({ role: 'staff', custom_permissions: ['admin.hr.assistant'] }, 'admin.hr.manager'), false);

    assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    const html = buildBiometricConsent1581PrintHtml(
        { name: 'INVESTMENTS <CORTES>', nit: '901393217-5', phone: '313' },
        { contact_name: 'Juan <script>', document_id: '123' },
        '2026-12-29'
    );
    assert.equal(html.includes('fonts.googleapis.com'), false);
    assert.equal(html.includes('<script>alert'), false);
    assert.ok(html.includes('&lt;script&gt;'));
});

test('GC-06: Liquidación Definitiva (sin_justa_causa) + SENA + Integral + Art. 53 + PILA Res. 2388/2016', () => {
    const gc06 = calculateSettlement({
        settlementType: 'final_termination',
        contractType: 'termino_indefinido',
        salaryModality: 'ordinario',
        baseSalaryCop: 1750905,
        variableAvgCop: 0,
        hasTransportAllowance: true,
        smlv: 1750905,
        transportAllowance: 249095,
        workedDays: 180,
        pendingVacationDays: 7.5,
        terminationCause: 'sin_justa_causa',
    });
    assert.equal(gc06.prestacionalBaseCop, 2000000);
    assert.equal(gc06.cesantiasCop, 1000000);
    assert.equal(gc06.cesantiasInterestCop, 60000);
    assert.equal(gc06.primaCop, 1000000);
    assert.equal(gc06.vacationCop, 437726);
    assert.equal(gc06.indemnityCop, 1750905);
    assert.equal(gc06.grossTotalCop, 4248631);
    assert.equal(gc06.netPayableCop, 4248631);

    // Aprendiz SENA = $0 en prestaciones/indemnización
    const sena = calculateSettlement({
        settlementType: 'final_termination',
        contractType: 'aprendizaje',
        baseSalaryCop: 1750905,
        hasTransportAllowance: true,
        workedDays: 180,
        pendingVacationDays: 7.5,
        terminationCause: 'sin_justa_causa',
        pendingSalaryCop: 300000,
    });
    assert.equal(sena.cesantiasCop, 0);
    assert.equal(sena.cesantiasInterestCop, 0);
    assert.equal(sena.primaCop, 0);
    assert.equal(sena.vacationCop, 0);
    assert.equal(sena.indemnityCop, 0);
    assert.equal(sena.grossTotalCop, 300000);

    // Salario Integral Art. 132 CST (>= 10 SMLV -> 20 días primer año)
    const integral = calculateSettlement({
        settlementType: 'final_termination',
        contractType: 'termino_indefinido',
        salaryModality: 'integral',
        baseSalaryCop: 20000000,
        hasTransportAllowance: false,
        smlv: 1750905,
        workedDays: 360,
        pendingVacationDays: 15,
        terminationCause: 'sin_justa_causa',
    });
    assert.equal(integral.cesantiasCop, 0);
    assert.equal(integral.cesantiasInterestCop, 0);
    assert.equal(integral.primaCop, 0);
    assert.equal(integral.vacationCop, 10000000);
    assert.equal(integral.indemnityDays, 20);
    assert.equal(integral.indemnityCop, Math.round((20000000 / 30) * 20));

    // < 10 SMLV con 720 días -> 30 + 20 = 50 días; Art. 53 descuenta días no remunerados
    const art53 = calculateSettlement({
        settlementType: 'final_termination',
        contractType: 'termino_indefinido',
        baseSalaryCop: 1750905,
        hasTransportAllowance: true,
        smlv: 1750905,
        transportAllowance: 249095,
        workedDays: 720,
        daysCesantias: 180,
        daysSemester: 180,
        art53UnpaidDaysCesantias: 18,
        art53UnpaidDaysPrima: 18,
        terminationCause: 'sin_justa_causa',
    });
    assert.equal(art53.indemnityDays, 50);
    assert.equal(art53.effectiveCesantiasDays, 162);
    assert.equal(art53.cesantiasCop, Math.round((2000000 * 162) / 360));

    // PILA exacto GC-06 (centena superior Decreto 1990/2016)
    assert.equal(roundPila100(280144.8), 280200);
    assert.equal(roundPila100(70036.2), 70100);
    assert.equal(roundPila100(42652.0458), 42700);
    const pilaRow = calculatePilaContributorRow({
        collaboratorId: 'c1',
        documentType: 'CC',
        documentId: '1000123456',
        contactName: 'PEREZ LOPEZ JUAN CARLOS',
        contractType: 'termino_indefinido',
        salaryMonth: 1750905,
        daysWorked: 30,
        ibcBase: 1750905,
        arlRiskClass: 3,
        ley1607Exonerated: true,
        smlv: 1750905,
        afpCode: '230301',
        epsCode: 'EPS010',
        arlCode: '14-28',
        ccfCode: 'CCF24',
    });
    assert.equal(pilaRow.cotizanteType, '01');
    assert.equal(pilaRow.pensionCop, 280200);
    assert.equal(pilaRow.saludCop, 70100);
    assert.equal(pilaRow.ccfCop, 70100);
    assert.equal(pilaRow.arlCop, 42700);
    assert.equal(pilaRow.senaCop, 0);
    assert.equal(pilaRow.icbfCop, 0);

    // SENA 12 (lectiva) y 19 (practica)
    const sena12 = calculatePilaContributorRow({
        collaboratorId: 's1', documentType: 'CC', documentId: '1000999888', contactName: 'APPR LECTIVA',
        contractType: 'aprendizaje', apprenticeshipStage: 'lectiva', salaryMonth: 875453, daysWorked: 30, ibcBase: 0, epsCode: 'EPS010',
    });
    assert.equal(sena12.cotizanteType, '12');
    assert.equal(sena12.pensionCop, 0);
    assert.equal(sena12.arlCop, 0);

    const sena19 = calculatePilaContributorRow({
        collaboratorId: 's2', documentType: 'CC', documentId: '1000999777', contactName: 'APPR PRACTICA',
        contractType: 'aprendizaje', apprenticeshipStage: 'practica', salaryMonth: 1750905, daysWorked: 30, ibcBase: 0, arlRiskClass: 3, epsCode: 'EPS010', arlCode: '14-28',
    });
    assert.equal(sena19.cotizanteType, '19');
    assert.equal(sena19.arlCop, 42700);

    // Archivo plano Res. 2388/2016: Tipo 1 = 359 chars, Tipo 2 = 696 chars, CRLF, ASCII puro
    const flat = generatePilaFlatTxt(
        {
            companyName: 'INVESTMENTS CORTES S.A.S.',
            companyNit: '901393217-5',
            pilaOperator: 'soi',
            pilaEmail: 'nomina@frufresco.com',
            daneDept: '11',
            daneCity: '001',
            aportanteClass: 'A',
            legalNature: '2',
            arlCode: '14-28',
            paymentDate: '2026-12-30',
        },
        [pilaRow, sena12, sena19],
        '2026-12'
    );
    const lines = flat.data.split('\r\n').filter((l) => l.length > 0);
    assert.equal(lines.length, 4);
    assert.equal(lines[0].length, 359);
    assert.equal(lines[1].length, 696);
    assert.equal(lines[2].length, 696);
    assert.equal(lines[3].length, 696);
    assert.ok(/^[\x20-\x7E\r\n]+$/.test(flat.data));
});

test('Ola 5 & Corte 2 Hardening: Vacaciones, Fin de Mes Real, WO Settlement/NIT 422, Cesantías Fondos & Golden Print #7/#8', () => {
    // Fin de mes real (bisiesto y 31 días)
    assert.equal(getMonthLastDay('2024-02'), '2024-02-29');
    assert.equal(getMonthLastDay('2026-02'), '2026-02-28');
    assert.equal(getMonthLastDay('2026-12'), '2026-12-31');

    // Conteo días hábiles descontando domingo y festivo + división por quincena
    const holidays = new Set(['2026-12-25']);
    const cnt = countVacationBusinessAndCalendarDays('2026-12-24', '2026-12-28', holidays);
    assert.equal(cnt.calendarDays, 5);
    assert.equal(cnt.businessDays, 3); // 24, 26, 28 (excluye festivo 25 y domingo 27)
    const segs = splitVacationByFortnights('2026-12-12', '2026-12-20');
    assert.equal(segs.length, 2);
    assert.equal(segs[0].calendarDays, 4);
    assert.equal(segs[1].calendarDays, 5);

    // Balance vacaciones + tope 50% Art. 189
    const bal = calculateVacationBalance({
        contractType: 'termino_indefinido',
        hireDate: '2025-01-01',
        cutoverDate: '2026-12-29',
        asOfDate: '2026-12-29',
        entries: [
            { entry_type: 'opening_balance', direction: 'credit', business_days: 15, status: 'applied' },
            { entry_type: 'taken', direction: 'debit', business_days: 3, status: 'pending' },
        ],
    });
    assert.equal(bal.availableForRequestDays, 12.04);
    assert.equal(bal.maxCompensableDays, 6);
    assert.equal(bal.overdueAlert, true);

    // World Office: separación VACACIONES_DISFRUTADAS vs INCAPACIDADES y error 422 si falta NIT SS
    const woMap = [
        { concept_code: 'SALARIO_BASE', cost_center_scope: 'ALL', puc_account: '520506', entry_type: 'debit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'INCAPACIDADES', cost_center_scope: 'ALL', puc_account: '520524', entry_type: 'debit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'VACACIONES_DISFRUTADAS', cost_center_scope: 'ALL', puc_account: '520539', entry_type: 'debit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'APORTE_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '520569', entry_type: 'debit' as const, third_party_mode: 'entity_eps' as const },
        { concept_code: 'PASIVO_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '237006', entry_type: 'credit' as const, third_party_mode: 'entity_eps' as const },
        { concept_code: 'SALARIOS_POR_PAGAR', cost_center_scope: 'ALL', puc_account: '250505', entry_type: 'credit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'PASIVO_CESANTIAS', cost_center_scope: 'ALL', puc_account: '251005', entry_type: 'credit' as const, third_party_mode: 'entity_cesantias' as const },
        { concept_code: 'PASIVO_INT_CESANTIAS', cost_center_scope: 'ALL', puc_account: '251505', entry_type: 'credit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'PASIVO_PRIMA', cost_center_scope: 'ALL', puc_account: '252005', entry_type: 'credit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'PASIVO_VACACIONES', cost_center_scope: 'ALL', puc_account: '252505', entry_type: 'credit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'GASTO_INDEMNIZACION', cost_center_scope: 'ALL', puc_account: '520566', entry_type: 'debit' as const, third_party_mode: 'collaborator' as const },
        { concept_code: 'LIQUIDACIONES_POR_PAGAR', cost_center_scope: 'ALL', puc_account: '250510', entry_type: 'credit' as const, third_party_mode: 'collaborator' as const },
    ];
    const slipCalc = calculatePayslipTotals({
        salaryMonth: 1750905, daysWorked: 10, hasTransportAllowance: false, incapacityAmount: 100000, vacationEnjoyedAmount: 200000,
    });
    assert.equal(slipCalc.vacationEnjoyedAmount, 200000);
    assert.equal(slipCalc.otherEarningsAmount, 0);

    assert.throws(
        () => buildWorldOfficePayrollEntries({
            slips: [{ collaborator_id: 'c1', collaborator_name: 'ANA', document_id: '123', salary_period: 500000, incapacity_amount: 100000, vacation_enjoyed_amount: 200000, employer_health_cop: 50000, net_pay: 800000 }],
            collaboratorsById: new Map([['c1', { contact_name: 'ANA', document_id: '123', eps_name: 'EPS FANTASMA' }]]),
            accountMap: woMap,
            ssEntities: [],
            company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
            periodLabel: '1Q Dic',
        }),
        WorldOfficeMissingNitError
    );

    const woSt = buildWorldOfficeSettlementEntries({
        settlements: [{
            collaborator_id: 'c1', settlement_type: 'final_termination', pending_salary_cop: 0,
            cesantias_cop: 1000000, cesantias_interest_cop: 60000, prima_cop: 1000000,
            vacation_cop: 437726, indemnity_cop: 1750905, net_payable_cop: 4248631,
        }],
        collaboratorsById: new Map([['c1', { contact_name: 'ANA', document_id: '123', cesantias_fund: 'Porvenir Cesantías' }]]),
        accountMap: woMap,
        ssEntities: [{ entity_type: 'cesantias', name: 'Porvenir Cesantías', nit: '800144331-3' }],
        company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
        batchLabel: 'LIQ-GC06',
    });
    assert.equal(woSt.totalDebit, 4248631);
    assert.equal(woSt.totalCredit, 4248631);

    // Cesantías por fondo Excel
    const cesRecords = [{
        collaboratorId: 'c1', collaboratorName: 'ANA PEREZ', documentType: 'CC', documentId: '1000123456',
        fundName: 'Porvenir Cesantías', fundNit: '800144331-3', fundPilaCode: '230301', amountCop: 1000000,
    }];
    assert.deepEqual(validateCesantiasFundsReadiness(cesRecords), []);
    const cesFile = generateCesantiasFundsWorkbook(cesRecords, '2026-12-30');
    assert.equal(cesFile.totalCop, 1000000);
    assert.ok(cesFile.data.length > 0);

    // Golden Print #7 y #8 sin Google Fonts y con escapeHtml
    const p7 = buildVacationNoticePrintHtml(
        { name: 'EMP', nit: '901', phone: '313' },
        { contact_name: '<b>X</b>', document_id: '123', base_salary: 1750905 },
        { entry_type: 'taken', start_date: '2026-12-01', end_date: '2026-12-05', business_days: 5, calendar_days: 5, amount_cop: 291818, status: 'approved' },
        10
    );
    assert.equal(p7.includes('fonts.googleapis.com'), false);
    assert.ok(p7.includes('&lt;b&gt;X&lt;/b&gt;'));

    const p8 = buildFinalSettlementPrintHtml(
        { name: 'EMP', nit: '901', phone: '313' },
        { contact_name: '<b>Y</b>', document_id: '123' },
        {
            settlement_type: 'final_termination', period_start: '2026-07-01', period_end: '2026-12-30',
            worked_days: 180, base_salary_cop: 1750905, variable_avg_cop: 0, transport_allowance_cop: 249095,
            prestacional_base_cop: 2000000, pending_salary_cop: 0, cesantias_cop: 1000000,
            cesantias_interest_cop: 60000, prima_cop: 1000000, vacation_cop: 437726, vacation_days_settled: 7.5,
            indemnity_cop: 1750905, termination_cause: 'sin_justa_causa', gross_total_cop: 4248631,
            deductions_loans_cop: 0, deductions_store_web_cop: 0, deductions_segundas_cop: 0, deductions_rnc_cop: 0,
            deductions_crates_cop: 0, deductions_statutory_cop: 0, deductions_other_cop: 0, deductions_total_cop: 0,
            net_payable_cop: 4248631, status: 'closed',
        }
    );
    assert.equal(p8.includes('fonts.googleapis.com'), false);
    assert.ok(p8.includes('&lt;b&gt;Y&lt;/b&gt;'));
});

test('Goldfish Round 1 Hardening Regressions: PILA email/rates/integral/names/FSP, Feb 30d, OT excess, Print & Davivienda CC/CA', () => {
    // 1. splitCollaboratorFullName con token único no genera 'ND' ni duplica token -> validatePilaReadiness bloquea
    const single = splitCollaboratorFullName({ contactName: 'SOLO' });
    assert.equal(single.firstName, '');

    const badRow = calculatePilaContributorRow({
        collaboratorId: 'c-bad',
        documentType: 'CC',
        documentId: '1000999888',
        contactName: 'SOLO',
        contractType: 'termino_indefinido',
        salaryMonth: 1750905,
        daysWorked: 30,
        ibcBase: 1750905,
        afpCode: '230301',
        epsCode: 'EPS005',
        arlCode: '14-28',
        ccfCode: 'CCF04',
    });
    const readinessErrors = validatePilaReadiness(
        [badRow],
        {
            companyName: 'INVESTMENTS CORTES SAS',
            companyNit: '901393217-5',
            pilaOperator: 'soi',
            pilaEmail: 'nomina@frufresco.com',
            daneDept: '11',
            daneCity: '001',
            aportanteClass: 'A',
            legalNature: '2',
            arlCode: '14-28',
        }
    );
    assert.ok(readinessErrors.length > 0, 'Debe bloquear cotizante con nombre incompleto');

    // 2. Email @ preservado en Tipo 1, fmtRate7 decimal (0016000 / 0002436) e 'X' en salario integral Tipo 2
    const integralRow = calculatePilaContributorRow({
        collaboratorId: 'c-int',
        documentType: 'CC',
        documentId: '1000555666',
        contactName: 'GOMEZ PEREZ CARLOS ANDRES',
        contractType: 'termino_indefinido',
        salaryModality: 'integral',
        salaryMonth: 25000000,
        daysWorked: 30,
        ibcBase: 17500000,
        arlRiskClass: 3, // 2.436%
        ley1607Exonerated: false,
        afpCode: '230301',
        epsCode: 'EPS005',
        arlCode: '14-28',
        ccfCode: 'CCF04',
    });
    assert.equal(integralRow.isIntegral, true);
    const flatInt = generatePilaFlatTxt(
        {
            companyName: 'INVESTMENTS CORTES SAS',
            companyNit: '901393217-5',
            pilaOperator: 'soi',
            pilaEmail: 'nomina@frufresco.com',
            daneDept: '11',
            daneCity: '001',
            aportanteClass: 'A',
            legalNature: '2',
            arlCode: '14-28',
            paymentDate: '2026-12-30',
        },
        [integralRow],
        '2026-12'
    );
    const intLines = flatInt.data.split('\r\n').filter((l) => l.length > 0);
    assert.equal(intLines[0].length, 359);
    assert.ok(intLines[0].includes('nomina@frufresco.com'), 'Tipo 1 debe preservar @ en correo');
    assert.equal(intLines[1].length, 696);
    assert.ok(intLines[1].includes('0016000'), 'Tarifa pensión 16% debe codificarse como 0016000');
    assert.ok(intLines[1].includes('0002436'), 'Tarifa ARL clase 3 (2.436%) debe codificarse como 0002436');
    assert.ok(intLines[1].includes('025000000X'), 'Salario integral debe marcar X en Tipo 2');

    // 3. daysWorked = 0 con IBC > 0 no dispara FSP 2% fantasma
    const zeroDaysRow = calculatePilaContributorRow({
        collaboratorId: 'c-zero',
        documentType: 'CC',
        documentId: '1000777888',
        contactName: 'RUIZ DIAZ LAURA',
        contractType: 'termino_indefinido',
        salaryMonth: 5000000,
        daysWorked: 0,
        ibcBase: 5000000,
        afpCode: '230301',
        epsCode: 'EPS005',
        arlCode: '14-28',
        ccfCode: 'CCF04',
    });
    assert.equal(zeroDaysRow.fspCop, 0);

    // 4. Comercial 360 días: febrero 28/29 normaliza a 30
    assert.equal(calculateCommercial360Days('2026-02-01', '2026-02-28'), 30);
    assert.equal(calculateCommercial360Days('2024-02-01', '2024-02-29'), 30);

    // 5. calculatePayslipTotals preserva overtimeExcessBonusAmount sin overtimeRecords
    const preserved = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        overtimeExcessBonusAmount: 150000,
    });
    const baseline = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
    });
    assert.equal(preserved.overtimeExcessBonusAmount, 150000);
    assert.equal(preserved.totalEarnings - baseline.totalEarnings, 150000);
    assert.equal(preserved.netPay - baseline.netPay, 150000);
    assert.ok(preserved.ugppNonSalariedPct > 0);

    // 6. buildPayslipPrintHtml incluye filas de vacaciones disfrutadas/compensadas y otros devengados sin Google Fonts
    const p1 = buildPayslipPrintHtml(
        { name: 'EMP', nit: '901', phone: '313' },
        '1Q Dic 2026',
        [{
            collaborator_name: 'ANA PEREZ',
            document_id: '123',
            salary_month: 1750905,
            days_worked: 10,
            ibc_base: 1000000,
            vacation_enjoyed_amount: 200000,
            vacation_compensated_amount: 50000,
            other_earnings_amount: 33000,
            total_earnings: 1200000,
            total_deductions: 80000,
            net_pay: 1120000,
        }]
    );
    assert.equal(p1.includes('fonts.googleapis.com'), false);
    assert.ok(p1.includes('Vacaciones Disfrutadas / Comp.'));
    assert.ok(p1.includes('250.000'));
    assert.ok(p1.includes('33.000'));

    // 7. Davivienda encabezado usa 'CC' para corriente y 'CA' para ahorros
    const payee = [{
        collaboratorId: 'c1',
        name: 'ANA PEREZ',
        documentType: 'CC' as const,
        documentId: '1000123456',
        bankName: 'Davivienda',
        accountType: 'ahorros' as const,
        accountNumber: '1234567890',
        amountCop: 500000,
    }];
    const davCc = generateBankDispersionFile('davivienda', payee, {
        companyNit: '901393217-5',
        companyName: 'INVESTMENTS CORTES SAS',
        payerBank: 'Davivienda',
        payerAccount: '9876543210',
        payerAccountType: 'corriente',
        daviviendaAgreement: '12345',
        transmissionDate: '2026-12-30',
    });
    const davCa = generateBankDispersionFile('davivienda', payee, {
        companyNit: '901393217-5',
        companyName: 'INVESTMENTS CORTES SAS',
        payerBank: 'Davivienda',
        payerAccount: '9876543210',
        payerAccountType: 'ahorros',
        daviviendaAgreement: '12345',
        transmissionDate: '2026-12-30',
    });
    assert.equal(String(davCc.data).split('\r\n')[0].slice(44, 46), 'CC');
    assert.equal(String(davCa.data).split('\r\n')[0].slice(44, 46), 'CA');
});

test('GC-07: Biometría Escenario 698 — calibración 0.72 + margen 0.08, Float32Array, fail-closed y guardias contractuales', () => {
    const unitWithCos = (c: number): number[] => {
        const vec = new Array(128).fill(0);
        vec[0] = c;
        vec[1] = Math.sqrt(Math.max(0, 1 - c * c));
        return vec;
    };
    const probe = unitWithCos(1);
    const makeItem = (id: string, c: number) => ({
        collaborator_id: id,
        contact_name: id,
        embedding: unitWithCos(c),
    });

    // 1. score 0.68 (< 0.72) -> no_match
    const r1 = evaluateFaceMatch(probe, [makeItem('juan', 0.68)]);
    assert.equal(r1.status, 'no_match');

    // 2. Frontera exacta 0.72 (sin competidor y con margen exacto 0.08) -> matched
    const r2a = evaluateFaceMatch(probe, [makeItem('juan', 0.72)]);
    assert.equal(r2a.status, 'matched');
    const r2b = evaluateFaceMatch(probe, [makeItem('juan', 0.72), makeItem('pedro', 0.64)]);
    assert.equal(r2b.status, 'matched');

    // 3. Ambiguo #1=0.76 vs #2=0.71 (margin 0.05 < 0.08) -> ambiguous + findBestFaceMatch null
    const rosterAmbig = [makeItem('juan', 0.76), makeItem('pedro', 0.71)];
    const r3 = evaluateFaceMatch(probe, rosterAmbig);
    assert.equal(r3.status, 'ambiguous');
    assert.equal(findBestFaceMatch(probe, rosterAmbig), null);

    // 4. Empate exacto #1=0.80 vs #2=0.80 -> ambiguous
    const r4 = evaluateFaceMatch(probe, [makeItem('juan', 0.80), makeItem('pedro', 0.80)]);
    assert.equal(r4.status, 'ambiguous');

    // 5. Match claro #1=0.84 vs #2=0.62 -> matched
    const r5 = evaluateFaceMatch(probe, [makeItem('pedro', 0.62), makeItem('juan', 0.84)]);
    assert.equal(r5.status, 'matched');
    if (r5.status === 'matched') {
        assert.equal(r5.collaborator.collaborator_id, 'juan');
    }

    // 6. Roster de 1 solo item (0.78) -> matched, secondBestScore null, margin null
    const r6 = evaluateFaceMatch(probe, [makeItem('juan', 0.78)]);
    assert.equal(r6.status, 'matched');
    if (r6.status === 'matched') {
        assert.equal(r6.secondBestScore, null);
        assert.equal(r6.margin, null);
    }

    // 7. Roster vacío y vector norma cero -> no_match
    assert.equal(evaluateFaceMatch(probe, []).status, 'no_match');
    assert.equal(evaluateFaceMatch(new Array(128).fill(0), [makeItem('juan', 0.9)]).status, 'no_match');

    // 8. Segundo candidato con similitud negativa (-0.25) -> secondBestScore = -0.25 (jamás null)
    const r8 = evaluateFaceMatch(probe, [makeItem('juan', 0.85), makeItem('pedro', -0.25)]);
    assert.equal(r8.status, 'matched');
    if (r8.status === 'matched') {
        assert.equal(r8.secondBestScore, -0.25);
        assert.equal(r8.margin, 1.1);
    }

    // 9. Float32Array válido, vector todo-ceros rechazado y liveness fail-closed
    const f32 = new Float32Array(128);
    f32[0] = 1;
    assert.ok(extractValidEmbedding(f32));
    assert.equal(extractValidEmbedding(new Float32Array(128)), null);
    assert.deepEqual(evaluateLivenessScores(undefined, undefined), { ok: false, score: 0 });
    assert.equal(evaluateLivenessScores(0.6, 0.44).ok, false);
    assert.equal(evaluateLivenessScores(0.6, 0.45).ok, true);

    // 10. Guardias contractuales estáticas en disco
    const root = process.cwd();
    const enrollRoute = fs.readFileSync(path.join(root, 'src/app/api/hr/biometrics/enroll/route.ts'), 'utf8');
    assert.equal(enrollRoute.includes('verifyBiometricsKioskOrHr'), false);
    assert.equal(enrollRoute.includes('X-Biometrics-Kiosk-Token'), false);

    const enrollModal = fs.readFileSync(path.join(root, 'src/components/hr/BiometriaKioskEnrollModal.tsx'), 'utf8');
    assert.ok(enrollModal.includes('persistSession: false'));
    assert.ok(enrollModal.includes("scope: 'local'"));

    const swSrc = fs.readFileSync(path.join(root, 'public/display/biometria/sw.js'), 'utf8');
    assert.ok(swSrc.includes('frufresco-biometria-v4'));

    const punchRoute = fs.readFileSync(path.join(root, 'src/app/api/hr/biometrics/punch/route.ts'), 'utf8');
    assert.ok(punchRoute.includes('DEFAULT_FACE_MATCH_MIN_SCORE'));
    assert.ok(punchRoute.includes('DEFAULT_FACE_MIN_LIVENESS'));
});

test('GC-715 (Escenario 715): Contrato PWA kiosco dedicado, WakeLock, cola FIFO offline y guardia RootLayout', () => {
    const root = process.cwd();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest-biometria.json'), 'utf8'));
    assert.equal(manifest.id, '/display/biometria');
    assert.equal(manifest.start_url, '/display/biometria');
    assert.equal(manifest.scope, '/display/biometria');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.every((i: any) => i.purpose === 'any'));

    const nextCfg = fs.readFileSync(path.join(root, 'next.config.js'), 'utf8');
    assert.ok(nextCfg.includes('Service-Worker-Allowed'));
    assert.ok(nextCfg.includes('/display/biometria/sw.js'));

    const rootLayout = fs.readFileSync(path.join(root, 'src/app/layout.tsx'), 'utf8');
    assert.ok(rootLayout.includes('isDisplayKiosk'));
    assert.ok(rootLayout.includes("startsWith('/display/')"));

    const swSrc = fs.readFileSync(path.join(root, 'public/display/biometria/sw.js'), 'utf8');
    assert.ok(swSrc.includes('frufresco-biometria-v4'));
    assert.ok(swSrc.includes('/manifest-biometria.json'));
    assert.ok(swSrc.includes('/_next/static/'));
    assert.ok(swSrc.includes('/icons/icon-192.png'));

    const kioskLayout = fs.readFileSync(path.join(root, 'src/app/display/biometria/layout.tsx'), 'utf8');
    assert.ok(kioskLayout.includes('appleWebApp'));
    assert.ok(kioskLayout.includes('apple: \'/icons/icon-192.png\''));

    const kioskPage = fs.readFileSync(path.join(root, 'src/app/display/biometria/page.tsx'), 'utf8');
    assert.ok(kioskPage.includes('WakeLockSentinel'));
    assert.ok(kioskPage.includes('wakeRequesting'));
    assert.ok(kioskPage.includes('flushingRef'));
    assert.ok(kioskPage.includes('safeQueuePunch'));
    assert.ok(kioskPage.includes('res.status >= 500 || res.status === 429'));
    assert.ok(kioskPage.includes('res.status === 401 || res.status === 403'));
    assert.ok(kioskPage.includes('navigator.storage?.persist'));
    assert.ok(kioskPage.split(/\r?\n/).length <= 540, `page.tsx excede 540 L (${kioskPage.split(/\r?\n/).length})`);
});

test('GC-08 (Escenario 700): Diccionario hrUiLabels, cero jerga técnica en JSX, sticky/tabular-nums, WebGL/CPU y presupuestos de líneas', () => {
    // 1. Cobertura unitaria de hrUiLabels.ts (enums reales BD/TS + fallback seguro)
    assert.equal(formatHrRoleLabel('manager'), 'Jefe de Talento Humano');
    assert.equal(formatEmploymentStatusLabel('active'), 'Activo');
    assert.equal(formatEmploymentStatusLabel('incapacitated'), 'Incapacitado');
    assert.equal(formatContractTypeLabel('termino_indefinido'), 'Término indefinido');
    assert.equal(formatContractTypeLabel('aprendizaje', 'practica'), 'Aprendizaje SENA (Práctica)');
    assert.equal(formatPunchTypeLabel('break_out'), 'Inicio pausa');
    assert.equal(formatPunchMethodLabel('doc_fallback'), 'Cédula');
    assert.equal(formatPunchStatusLabel('verified', false), 'Verificada');
    assert.equal(formatPunchStatusLabel('pending_review', true), 'Salida pendiente');
    assert.equal(formatApprovalStatusLabel('suggested'), 'Por aprobar');
    assert.equal(formatLoanStatusLabel('settled_on_termination'), 'Saldado en liquidación');
    assert.equal(formatLoanBasisLabel('monthly_flat'), 'Interés mensual fijo');
    assert.equal(formatRncStatusLabel('pending_collaborator_map'), 'Falta asignar');
    assert.equal(formatPeriodStatusLabel('closed'), 'Cerrada');
    assert.equal(formatSettlementTypeLabel('final_termination'), 'Liquidación definitiva');
    assert.equal(formatVacationEntryLabel('opening_balance', 'credit'), 'Saldo inicial (Suma)');
    assert.equal(formatAuditModuleLabel('PAYROLL'), 'Nómina');
    assert.ok(formatAuditDetailsSummary({ period_id: 'p1', half_label: '1Q' }).includes('Quincena: 1Q'));
    assert.equal(formatEntrySideLabel('debit'), 'Débito');
    assert.equal(formatPucThirdPartyLabel('entity_afp'), 'Fondo de Pensión (AFP)');
    assert.equal(formatDocExpirationStatusLabel('expiring_soon'), 'Por vencer');
    assert.equal(formatOperationalRoleSourceLabel('ops_backup'), 'Respaldo operativo');
    assert.equal(formatHistoryEventTypeLabel('termination_phase1'), 'Inicio de retiro');
    assert.equal(formatPaymentMethodLabel('payroll_deduction'), 'Descuento por nómina');
    assert.equal(formatPaymentStatusLabel('paid'), 'Pagado');
    assert.ok(formatAuditActionLabel(null).length > 0);

    // 2. Auditoría estática de cero jerga técnica visible en TSX de HR y Biometría
    const root = process.cwd();
    const walkTsx = (dir: string): string[] => {
        const out: string[] = [];
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, ent.name);
            if (ent.isDirectory()) out.push(...walkTsx(p));
            else if (ent.name.endsWith('.tsx')) out.push(p);
        }
        return out;
    };
    const hrTsxFiles = [
        ...walkTsx(path.join(root, 'src/app/admin/hr')),
        ...walkTsx(path.join(root, 'src/components/hr')),
        ...walkTsx(path.join(root, 'src/app/display/biometria')),
    ];
    const forbiddenUiStrings = [
        'Escenario 695',
        'Columna N',
        'por UUID',
        '/ UUID',
        'Autenticar RH (Efímero)',
        'Validar (Dry-Run)',
        'status = voided',
        'SALIDA_PENDIENTE',
        'Herramientas Día Cero',
        '0 afectación a Inventario',
        'Abrir Kiosco PWA',
        'Token de Kiosco (Admin TH → Config)',
        'SHA-256',
        '(422)',
        'IBC+',
        '+IBC?',
    ];

    for (const filePath of hrTsxFiles) {
        const content = fs.readFileSync(filePath, 'utf8');
        const rel = path.relative(root, filePath).replace(/\\/g, '/');
        for (const bad of forbiddenUiStrings) {
            assert.equal(content.includes(bad), false, `${rel} contiene cadena prohibida: ${bad}`);
        }
        assert.equal(content.includes('<code>{JSON.stringify'), false, `${rel} expone JSON crudo en UI`);

        const lineCount = content.split(/\r?\n/).length;
        if (rel === 'src/app/display/biometria/page.tsx') {
            assert.ok(lineCount <= 540, `${rel} excede 540 L (${lineCount})`);
        } else if (rel === 'src/components/hr/BiometriaKioskEnrollModal.tsx') {
            assert.ok(lineCount <= 360, `${rel} excede 360 L (${lineCount})`);
        } else if (rel === 'src/components/hr/BiometriaKioskViewport.tsx') {
            assert.ok(lineCount <= 160, `${rel} excede 160 L (${lineCount})`);
        } else {
            assert.ok(lineCount <= 600, `${rel} excede 600 L (${lineCount})`);
        }
    }

    const loansSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrLoansSubtab.tsx'), 'utf8');
    assert.equal(/Art\.\s*149/.test(loansSrc), false, 'HrLoansSubtab.tsx todavía contiene Art. 149');

    const uiLabelsLines = fs.readFileSync(path.join(root, 'src/lib/hr/hrUiLabels.ts'), 'utf8').split(/\r?\n/).length;
    assert.ok(uiLabelsLines <= 220, `hrUiLabels.ts excede 220 L (${uiLabelsLines})`);

    // 3. Verificaciones estructurales (WebGL/CPU, accesibilidad modal, sticky, tabular-nums)
    const modelSrc = fs.readFileSync(path.join(root, 'src/lib/hr/biometriaClientModel.ts'), 'utf8');
    assert.ok(modelSrc.includes("typeof document === 'undefined'"));
    assert.ok(modelSrc.includes("'webgl'"));
    assert.ok(modelSrc.includes("'cpu'"));
    assert.equal(modelSrc.toLowerCase().includes('wasm'), false);

    const modalSrc = fs.readFileSync(path.join(root, 'src/components/hr/BiometriaKioskEnrollModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('role="dialog"'));
    assert.ok(modalSrc.includes('aria-modal="true"'));

    const thSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrSortableTh.tsx'), 'utf8');
    assert.ok(thSrc.includes("position: 'sticky'"));

    const payslipsSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrPayslipsTab.tsx'), 'utf8');
    assert.ok(payslipsSrc.includes("fontVariantNumeric: 'tabular-nums'"));
    assert.ok(payslipsSrc.includes("textAlign: 'right'"));
});

test('GC-09: Escenario 705 — Máquina de estados Poka-Yoke, sincronización offline cronológica y blindaje server/UI', () => {
    // GC-09.1: Sin marcas en work_date solo acepta clock_in
    const emptyIn = evaluatePunchSequenceTransition([], 'clock_in');
    assert.equal(emptyIn.ok, true);
    assert.deepEqual(emptyIn.allowedNext, ['clock_in']);

    for (const badType of ['lunch_out', 'lunch_in', 'break_out', 'break_in', 'clock_out'] as const) {
        const res = evaluatePunchSequenceTransition([], badType);
        assert.equal(res.ok, false);
        assert.equal(res.code, 'INVALID_PUNCH_SEQUENCE');
        assert.deepEqual(res.allowedNext, ['clock_in']);
    }

    // GC-09.2: Tras clock_in bloquea clock_in duplicado, lunch_in y break_in; acepta lunch_out, break_out, clock_out
    const afterIn = [{ id: '1', punch_type: 'clock_in' as const, effective_at: '2026-12-30T11:00:00.000Z' }];
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'clock_in').ok, false);
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'lunch_in').ok, false);
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'break_in').ok, false);
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'lunch_out').ok, true);
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'break_out').ok, true);
    assert.equal(evaluatePunchSequenceTransition(afterIn, 'clock_out').ok, true);

    // GC-09.3: Almuerzo máximo 1 ciclo; lunch_in huérfano no bloquea almuerzo real; breaks múltiples en pares
    const duringLunch = [
        ...afterIn,
        { id: '2', punch_type: 'lunch_out' as const, effective_at: '2026-12-30T17:00:00.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(duringLunch, 'lunch_in').ok, true);
    assert.equal(evaluatePunchSequenceTransition(duringLunch, 'clock_out').ok, false);
    assert.deepEqual(evaluatePunchSequenceTransition(duringLunch, 'clock_in').allowedNext, ['lunch_in']);

    const afterLunchDone = [
        ...duringLunch,
        { id: '3', punch_type: 'lunch_in' as const, effective_at: '2026-12-30T18:00:00.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(afterLunchDone, 'lunch_out').ok, false);
    assert.equal(evaluatePunchSequenceTransition(afterLunchDone, 'break_out').ok, true);
    assert.equal(evaluatePunchSequenceTransition(afterLunchDone, 'clock_out').ok, true);

    const orphanLunchIn = [
        ...afterIn,
        { id: '2b', punch_type: 'lunch_in' as const, effective_at: '2026-12-30T13:00:00.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(orphanLunchIn, 'lunch_out').ok, true);

    const duringBreak = [
        ...afterLunchDone,
        { id: '4', punch_type: 'break_out' as const, effective_at: '2026-12-30T20:00:00.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(duringBreak, 'break_in').ok, true);
    assert.equal(evaluatePunchSequenceTransition(duringBreak, 'clock_out').ok, false);
    const afterTwoBreaks = [
        ...duringBreak,
        { id: '5', punch_type: 'break_in' as const, effective_at: '2026-12-30T20:15:00.000Z' },
        { id: '6', punch_type: 'break_out' as const, effective_at: '2026-12-30T22:00:00.000Z' },
        { id: '7', punch_type: 'break_in' as const, effective_at: '2026-12-30T22:15:00.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(afterTwoBreaks, 'break_out').ok, true);
    assert.equal(evaluatePunchSequenceTransition(afterTwoBreaks, 'clock_out').ok, true);

    // GC-09.4: Tras clock_out cierra turno; rejected se ignora; pending_review mantiene estado; desempate e inválidos
    const closedDay = [
        ...afterTwoBreaks,
        { id: '8', punch_type: 'clock_out' as const, effective_at: '2026-12-30T23:00:00.000Z' },
    ];
    const afterClose = evaluatePunchSequenceTransition(closedDay, 'clock_in');
    assert.equal(afterClose.ok, false);
    assert.deepEqual(afterClose.allowedNext, []);

    const withRejected = [
        { id: 'r1', punch_type: 'clock_in' as const, effective_at: '2026-12-30T11:00:00.000Z', verification_status: 'rejected' },
    ];
    assert.equal(evaluatePunchSequenceTransition(withRejected, 'clock_in').ok, true);

    const withPendingReview = [
        { id: 'p1', punch_type: 'clock_in' as const, effective_at: '2026-12-30T11:00:00.000Z', verification_status: 'pending_review' },
    ];
    assert.equal(evaluatePunchSequenceTransition(withPendingReview, 'clock_in').ok, false);

    // Desempate determinista con mismo effective_at
    const tied = [
        { id: 'b', punch_type: 'clock_out' as const, effective_at: '2026-12-30T11:00:00.000Z', received_at_server: '2026-12-30T11:00:05.000Z' },
        { id: 'a', punch_type: 'clock_in' as const, effective_at: '2026-12-30T11:00:00.000Z', received_at_server: '2026-12-30T11:00:01.000Z' },
    ];
    assert.equal(evaluatePunchSequenceTransition(tied, 'clock_in').ok, false);
    assert.deepEqual(evaluatePunchSequenceTransition(tied, 'clock_in').allowedNext, []);

    // Timestamp inválido no lanza RangeError
    const badDateRes = evaluatePunchSequenceTransition(
        [{ id: 'bad', punch_type: 'clock_in', effective_at: 'not-a-date' }],
        'clock_in'
    );
    assert.equal(badDateRes.ok, false);
    assert.ok(badDateRes.error?.includes('hora no disponible'));

    // GC-09.5: resolveEffectivePunchAt y sortQueuedPunchesChronologically
    const serverNow = '2026-12-30T18:00:00.000Z';
    const offline4h = resolveEffectivePunchAt('2026-12-30T14:00:00.000Z', serverNow);
    assert.equal(offline4h.effectiveAtIso, '2026-12-30T14:00:00.000Z');
    assert.equal(offline4h.requiresReview, true);

    const futureSkew = resolveEffectivePunchAt('2026-12-30T18:10:00.000Z', serverNow);
    assert.equal(futureSkew.effectiveAtIso, serverNow);
    assert.equal(futureSkew.requiresReview, true);

    const invalidSkew = resolveEffectivePunchAt('invalid-date', serverNow);
    assert.equal(invalidSkew.effectiveAtIso, serverNow);
    assert.equal(invalidSkew.requiresReview, true);

    const sortedQueue = sortQueuedPunchesChronologically([
        { client_event_id: '0000-last-uuid-first', punch_type: 'clock_out', captured_at_client: '2026-12-30T23:00:00.000Z', method: 'face_liveness' },
        { client_event_id: 'ffff-first-uuid-last', punch_type: 'clock_in', captured_at_client: '2026-12-30T11:00:00.000Z', method: 'face_liveness' },
        { client_event_id: 'aaaa-mid', punch_type: 'lunch_out', captured_at_client: '2026-12-30T17:00:00.000Z', method: 'face_liveness' },
    ]);
    assert.deepEqual(sortedQueue.map((q) => q.punch_type), ['clock_in', 'lunch_out', 'clock_out']);

    // GC-09.6: Verificaciones estáticas en punch/route.ts, display/biometria/page.tsx y HrAttendanceShiftsSubtab.tsx
    const root = process.cwd();
    const punchRouteSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/biometrics/punch/route.ts'), 'utf8');
    assert.ok(punchRouteSrc.includes('evaluatePunchSequenceTransition'));
    assert.ok(punchRouteSrc.includes('resolveEffectivePunchAt'));
    assert.ok(punchRouteSrc.includes(".neq('verification_status', 'rejected')"));
    assert.ok(punchRouteSrc.includes('effective_from'));
    assert.ok(punchRouteSrc.includes('INVALID_PUNCH_SEQUENCE'));

    const kioskSrc = fs.readFileSync(path.join(root, 'src/app/display/biometria/page.tsx'), 'utf8');
    assert.ok(kioskSrc.includes('INVALID_PUNCH_SEQUENCE'));
    assert.ok(kioskSrc.includes('VALID_PUNCH_TYPES.has') || kioskSrc.includes('PUNCH_LABELS.some'));
    assert.ok(kioskSrc.split(/\r?\n/).length <= 540, 'display/biometria/page.tsx excede 540 L');

    const shiftsSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrAttendanceShiftsSubtab.tsx'), 'utf8');
    assert.ok(shiftsSrc.includes('value="break_out"'));
    assert.ok(shiftsSrc.includes('value="break_in"'));
});

test('GC-10 Escenario 706: Privacidad 2 Niveles, 9 Avatares FruFresco, Retrato en Enrolamiento y Carnet CR80 Doble Cara con Doble QR', () => {
    // GC-10.1: resolvePublicAvatarUrl jamás retorna portraitSignedUrl cuando photoDisplayConsent !== true
    assert.equal(
        resolvePublicAvatarUrl({
            photoDisplayConsent: false,
            portraitSignedUrl: 'https://signed.example/portrait.webp',
            avatarPreset: 'f_02',
        }),
        '/avatars/f_02.jpg'
    );
    assert.equal(
        resolvePublicAvatarUrl({
            photoDisplayConsent: true,
            portraitSignedUrl: 'https://signed.example/portrait.webp',
            avatarPreset: 'f_02',
        }),
        'https://signed.example/portrait.webp'
    );

    // GC-10.2: resolvePrivatePortraitUrl usa portraitSignedUrl si existe y cae al avatar si falta; todos los 9 avatares existen en disco
    assert.equal(
        resolvePrivatePortraitUrl({ portraitSignedUrl: 'https://signed.example/portrait.webp', avatarPreset: 'm_01' }),
        'https://signed.example/portrait.webp'
    );
    assert.equal(
        resolvePrivatePortraitUrl({ portraitSignedUrl: null, avatarPreset: 'm_01' }),
        '/avatars/m_01.jpg'
    );
    const root = process.cwd();
    assert.equal(HR_AVATAR_PRESET_VALUES.length, 9);
    for (const preset of HR_AVATAR_PRESET_VALUES) {
        assert.ok(fs.existsSync(path.join(root, 'public/avatars', `${preset}.jpg`)), `Falta avatar ${preset}.jpg`);
    }

    // GC-10.3: Carnet vertical CR80 (54mm × 85.6mm) doble cara con doble QR y sanitización SVG
    const cleanSvg = sanitizeBadgeSvgMarkup('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    assert.ok(cleanSvg.startsWith('<svg'));
    assert.equal(sanitizeBadgeSvgMarkup('<svg onclick="alert(1)"><script>x()</script></svg>'), '');

    const badgeHtml = buildCollaboratorBadgePrintHtml(
        { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' },
        {
            contact_name: 'María Fernanda Gómez',
            document_type: 'CC',
            document_id: '1012345678',
            role: 'AUXILIAR BODEGA',
            site: 'Planta Norte',
            blood_type: 'O+',
            eps_name: 'SURA',
            arl_name: 'POSITIVA',
            emergency_contact_name: 'Carlos Gómez',
            emergency_contact_phone: '3001112233',
            qr_token: 'QR-MFG-01',
            portrait_url: '/avatars/f_02.jpg',
        },
        { qrSvgFront: cleanSvg, qrSvgBack: cleanSvg },
        'http://localhost:3001'
    );
    assert.ok(badgeHtml.includes('54mm 85.6mm'));
    assert.ok(badgeHtml.includes('/logo.png'));
    assert.ok(badgeHtml.includes('RH O+'));
    assert.ok(badgeHtml.includes('18mm'));
    assert.ok(badgeHtml.includes('24mm'));
    assert.ok(badgeHtml.includes('Carlos Gómez'));
    assert.ok(badgeHtml.includes('SURA'));
    assert.ok(badgeHtml.includes('POSITIVA'));

    const batchHtml = buildCollaboratorBadgesBatchPrintHtml(
        { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' },
        [{ collaborator: { contact_name: 'Juan Pérez' }, qrSvgs: { qrSvgFront: cleanSvg, qrSvgBack: cleanSvg } }],
        'http://localhost:3001'
    );
    assert.ok(batchHtml.includes('size: letter portrait'));

    // GC-10.4: Consentimiento 1581 incluye Nivel 1 y Nivel 2 opcional
    const consentHtml = buildBiometricConsent1581PrintHtml(
        { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' },
        { contact_name: 'Juan Pérez', document_id: '12345678', document_type: 'CC' },
        '2026-12-30',
        'http://localhost:3001'
    );
    assert.ok(consentHtml.includes('NIVEL 1'));
    assert.ok(consentHtml.includes('NIVEL 2'));
    assert.ok(consentHtml.includes('SÍ autorizo'));
    assert.ok(consentHtml.includes('NO autorizo'));

    // GC-10.5: Contratos estáticos API
    const enrollSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/biometrics/enroll/route.ts'), 'utf8');
    assert.ok(enrollSrc.includes('81920'));
    assert.ok(enrollSrc.includes('portraits/'));
    assert.ok(enrollSrc.includes('photo_display_consent: false'));
    const punchSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/biometrics/punch/route.ts'), 'utf8');
    assert.ok(punchSrc.includes('resolvePunchAvatarUrl'));
    assert.ok(punchSrc.includes('avatar_url'));
    const collabIdSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/collaborators/[id]/route.ts'), 'utf8');
    assert.ok(collabIdSrc.includes('portrait_signed_url'));
    assert.ok(collabIdSrc.includes('photo_display_consent'));
    assert.ok(collabIdSrc.includes('avatar_preset'));
    assert.ok(collabIdSrc.includes('422'));
    assert.ok(collabIdSrc.includes('.strict()'));

    // GC-10.7 (Escenario 707): Carnet físico exige foto real (FOTO PENDIENTE si falta) + PDF CR80 vectorial [54, 85.6]
    const noPhotoBadge = buildCollaboratorBadgePrintHtml(
        { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' },
        {
            contact_name: 'Pedro Sin Foto',
            document_id: '1000222333',
            has_real_photo: false,
            portrait_url: '/avatars/m_01.jpg',
        },
        { qrSvgFront: cleanSvg, qrSvgBack: cleanSvg },
        'http://localhost:3001'
    );
    assert.ok(noPhotoBadge.includes('FOTO<br/>PENDIENTE'));
    assert.equal(noPhotoBadge.includes('/avatars/'), false);

    const carnetPdfSrc = fs.readFileSync(path.join(root, 'src/lib/hr/hrCarnetPdf.ts'), 'utf8');
    assert.ok(carnetPdfSrc.includes('downloadCr80BadgesPdf'));
    assert.ok(carnetPdfSrc.includes('CR80_WIDTH_MM = 54'));
    assert.ok(carnetPdfSrc.includes('CR80_HEIGHT_MM = 85.6'));
    assert.ok(carnetPdfSrc.includes('FOTO PENDIENTE'));
});

test('GC-11 (Escenario 709): Seguridad pre-RedTeam, rendimiento lazy, Golden Print y Kiosco Camera Hero', () => {
    const root = process.cwd();

    // GC-11.1: Migración RLS preserva billing_% y bloquea system_roles a non-superadmin
    const migSrc = fs.readFileSync(
        path.join(root, 'supabase/migrations/20261230140000_escenario_709_hr_security_hardening.sql'),
        'utf8'
    );
    assert.ok(migSrc.includes("key LIKE 'billing_%'"));
    assert.ok(migSrc.includes("key = 'system_roles'"));
    assert.ok(migSrc.includes('public.is_super_admin(auth.uid())'));

    // GC-11.2: operational-roles allowlist + anti auto-delegación/revocación + cron timingSafeEqual
    const opRolesSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/operational-roles/route.ts'), 'utf8');
    assert.ok(opRolesSrc.includes('isAllowedOperationalRoleKey'));
    assert.ok(opRolesSrc.includes('profile.id === gate.staff.userId'));
    assert.ok(opRolesSrc.includes('roleRow.profile_id === gate.staff.userId'));

    const cronSrc = fs.readFileSync(path.join(root, 'src/app/api/cron/hr-biometrics-maintenance/route.ts'), 'utf8');
    assert.ok(cronSrc.includes('timingSafeEqual'));
    assert.equal(cronSrc.includes("searchParams.get('token')"), false);
    assert.equal(cronSrc.includes('SUPABASE_SERVICE_ROLE_KEY'), false);

    // GC-11.3 & GC-11.4: Payslips Zod + Documents Ley 1581 batch/revocation
    const payslipsSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/payslips/route.ts'), 'utf8');
    assert.ok(payslipsSrc.includes('PatchPayslipSlipSchema'));
    assert.ok(payslipsSrc.includes('payroll_read_sensitive'));

    const docsSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/documents/route.ts'), 'utf8');
    assert.ok(docsSrc.includes('createSignedUrls'));
    assert.ok(docsSrc.includes("doc.doc_type === 'biometric_consent_1581' && doc.is_current === true"));

    // GC-11.5: Lazy jspdf & HrCarnetPreviewModal
    const equipoSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrEquipoTab.tsx'), 'utf8');
    assert.ok(equipoSrc.includes("dynamic(() => import('./HrCarnetPreviewModal')"));
    const carnetPdfSrc = fs.readFileSync(path.join(root, 'src/lib/hr/hrCarnetPdf.ts'), 'utf8');
    assert.ok(carnetPdfSrc.includes("await import('jspdf')"));
    assert.equal(/^import\s+.*from\s+['"]jspdf['"]/m.test(carnetPdfSrc), false);

    // GC-11.6: Golden Print img.decode, table-header-group, sin Col. N / DRAFT crudo
    const goldenSrc = fs.readFileSync(path.join(root, 'src/lib/hr/hrGoldenPrint.ts'), 'utf8');
    assert.ok(goldenSrc.includes('table-header-group'));
    assert.ok(goldenSrc.includes('img.decode'));
    assert.equal(goldenSrc.includes('(Col. N)'), false);

    // GC-11.7: /display/biometria Hero Split, <= 540 L, sin "Break"
    const kioskPageSrc = fs.readFileSync(path.join(root, 'src/app/display/biometria/page.tsx'), 'utf8');
    const kioskLines = kioskPageSrc.split(/\r?\n/).length;
    assert.ok(kioskLines <= 540, `page.tsx excede 540 líneas: ${kioskLines}`);
    assert.ok(kioskPageSrc.includes('.bio-kiosk-grid'));
    assert.equal(kioskPageSrc.includes('Break'), false);

    const dockSrc = fs.readFileSync(path.join(root, 'src/components/hr/BiometriaKioskActionDock.tsx'), 'utf8');
    assert.ok(dockSrc.includes('Sal. Descanso'));
    assert.equal(dockSrc.includes('Break'), false);
});
