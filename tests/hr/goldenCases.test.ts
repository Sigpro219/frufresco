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
import { buildWorldOfficePayrollEntries } from '../../src/lib/hr/worldOfficePayrollExport';
import { buildBiometricConsent1581PrintHtml, escapeHtml } from '../../src/lib/hr/hrGoldenPrint';
import { resolvePunchWorkDate } from '../../src/lib/hr/biometricsHelpers';
import { checkUserPermission } from '../../src/lib/auth/permissionUtils';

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

    // World Office: partida doble exacta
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
