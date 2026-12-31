import assert from 'node:assert/strict';
import test from 'node:test';
import { calculatePayslipTotals } from '../../src/lib/hr/payrollEngine';
import {
    buildWorldOfficePayrollEntries,
    WorldOfficeMissingAccountMapError,
    type WoAccountMapRow,
} from '../../src/lib/hr/worldOfficePayrollExport';
import {
    buildFinalSettlementPrintHtml,
    buildPayslipPrintHtml,
} from '../../src/lib/hr/hrGoldenPrint';

const BASE_ACCOUNT_MAP: WoAccountMapRow[] = [
    { concept_code: 'SALARIO_BASE', cost_center_scope: 'ALL', puc_account: '520506', entry_type: 'debit', third_party_mode: 'collaborator' },
    { concept_code: 'RET_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '237005', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'RET_PENSION_EMP', cost_center_scope: 'ALL', puc_account: '238030', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_TIENDA_WEB', cost_center_scope: 'ALL', puc_account: '136510', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_TIENDA_SEGUNDAS', cost_center_scope: 'ALL', puc_account: '136512', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_PRESTAMOS', cost_center_scope: 'ALL', puc_account: '136515', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_ADELANTOS', cost_center_scope: 'ALL', puc_account: '136518', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_FALTANTE_INVENTARIO', cost_center_scope: 'ALL', puc_account: '136522', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'CXC_FALTANTE_RUTA', cost_center_scope: 'ALL', puc_account: '136524', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'SALARIOS_POR_PAGAR', cost_center_scope: 'ALL', puc_account: '250505', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'APORTE_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '520569', entry_type: 'debit', third_party_mode: 'entity_eps' },
    { concept_code: 'PASIVO_SALUD_EMP', cost_center_scope: 'ALL', puc_account: '237006', entry_type: 'credit', third_party_mode: 'entity_eps' },
    { concept_code: 'APORTE_PENSION_EMP', cost_center_scope: 'ALL', puc_account: '520570', entry_type: 'debit', third_party_mode: 'entity_afp' },
    { concept_code: 'PASIVO_PENSION_EMP', cost_center_scope: 'ALL', puc_account: '238031', entry_type: 'credit', third_party_mode: 'entity_afp' },
    { concept_code: 'APORTE_ARL_EMP', cost_center_scope: 'ALL', puc_account: '520568', entry_type: 'debit', third_party_mode: 'entity_arl' },
    { concept_code: 'PASIVO_ARL_EMP', cost_center_scope: 'ALL', puc_account: '237010', entry_type: 'credit', third_party_mode: 'entity_arl' },
    { concept_code: 'APORTE_CCF_EMP', cost_center_scope: 'ALL', puc_account: '520572', entry_type: 'debit', third_party_mode: 'entity_ccf' },
    { concept_code: 'PASIVO_CCF_EMP', cost_center_scope: 'ALL', puc_account: '237015', entry_type: 'credit', third_party_mode: 'entity_ccf' },
    { concept_code: 'PROV_PRIMA', cost_center_scope: 'ALL', puc_account: '520536', entry_type: 'debit', third_party_mode: 'collaborator' },
    { concept_code: 'PASIVO_PRIMA', cost_center_scope: 'ALL', puc_account: '252005', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'PROV_CESANTIAS', cost_center_scope: 'ALL', puc_account: '520530', entry_type: 'debit', third_party_mode: 'collaborator' },
    { concept_code: 'PASIVO_CESANTIAS', cost_center_scope: 'ALL', puc_account: '251005', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'PROV_INT_CESANTIAS', cost_center_scope: 'ALL', puc_account: '520533', entry_type: 'debit', third_party_mode: 'collaborator' },
    { concept_code: 'PASIVO_INT_CESANTIAS', cost_center_scope: 'ALL', puc_account: '251505', entry_type: 'credit', third_party_mode: 'collaborator' },
    { concept_code: 'PROV_VACACIONES', cost_center_scope: 'ALL', puc_account: '520539', entry_type: 'debit', third_party_mode: 'collaborator' },
    { concept_code: 'PASIVO_VACACIONES', cost_center_scope: 'ALL', puc_account: '252505', entry_type: 'credit', third_party_mode: 'collaborator' },
];

test('GC-713.1: calculatePayslipTotals suma faltantes inventario y ruta en contrato ordinario y SENA', () => {
    const ord = calculatePayslipTotals({
        salaryMonth: 2_000_000,
        daysWorked: 15,
        hasTransportAllowance: false,
        payrollAdvancesAmount: 100_000,
        loanDeductionsAmount: 50_000,
        inventoryShortageDeductionAmount: 35_000,
        routeShortageDeductionAmount: 25_000,
        webStoreDeductionAmount: 40_000,
        segundasDeductionAmount: 15_000,
    });
    assert.equal(ord.inventoryShortageDeductionAmount, 35_000);
    assert.equal(ord.routeShortageDeductionAmount, 25_000);
    assert.equal(
        ord.totalDeductions,
        ord.healthDeduction + ord.pensionDeduction + ord.fspDeduction + 100_000 + 50_000 + 35_000 + 25_000 + 40_000 + 15_000
    );
    assert.equal(ord.netPay, ord.totalEarnings - ord.totalDeductions);

    const sena = calculatePayslipTotals({
        salaryMonth: 1_750_905,
        daysWorked: 15,
        hasTransportAllowance: false,
        contractType: 'aprendizaje',
        apprenticeshipStage: 'practica',
        inventoryShortageDeductionAmount: 20_000,
        routeShortageDeductionAmount: 10_000,
    });
    assert.equal(sena.inventoryShortageDeductionAmount, 20_000);
    assert.equal(sena.routeShortageDeductionAmount, 10_000);
    assert.equal(sena.totalDeductions, 30_000);
    assert.equal(sena.netPay, sena.totalEarnings - 30_000);
});

test('GC-713.5a: buildWorldOfficePayrollEntries emite 136522 y 136524 con partida doble exacta y lanza 422 si falta PUC', () => {
    const collabId = '11111111-1111-4111-8111-111111111111';
    const collaboratorsById = new Map([
        [
            collabId,
            {
                id: collabId,
                contact_name: 'OPERARIO PRUEBA',
                document_id: '10101010',
                cost_center: 'OPERACIONES',
                eps_name: 'SURA',
                afp_name: 'PORVENIR',
                arl_name: 'SURA',
                ccf_name: 'COMPENSAR',
            },
        ],
    ]);
    const ssEntities = [
        { entity_type: 'eps', name: 'SURA', nit: '800088702' },
        { entity_type: 'afp', name: 'PORVENIR', nit: '800144331' },
        { entity_type: 'arl', name: 'SURA', nit: '890903790' },
        { entity_type: 'ccf', name: 'COMPENSAR', nit: '860066942' },
    ];
    const slip = {
        collaborator_id: collabId,
        collaborator_name: 'OPERARIO PRUEBA',
        salary_period: 1_000_000,
        health_deduction: 40_000,
        pension_deduction: 40_000,
        fsp_deduction: 0,
        web_store_deduction_amount: 20_000,
        segundas_deduction_amount: 10_000,
        loan_deductions_amount: 30_000,
        payroll_advances_amount: 50_000,
        inventory_shortage_deduction_amount: 35_000,
        route_shortage_deduction_amount: 25_000,
        rnc_deduction_amount: 0,
        crates_deduction_amount: 0,
        ordinary_deductions_amount: 0,
        net_pay: 750_000,
        employer_health_cop: 0,
        employer_pension_cop: 120_000,
        employer_arl_cop: 5_220,
        employer_ccf_cop: 40_000,
        employer_sena_cop: 0,
        employer_icbf_cop: 0,
        provision_prima_cop: 83_300,
        provision_cesantias_cop: 83_300,
        provision_int_cesantias_cop: 10_000,
        provision_vacations_cop: 41_700,
    };

    const wo = buildWorldOfficePayrollEntries({
        slips: [slip],
        collaboratorsById,
        accountMap: BASE_ACCOUNT_MAP,
        ssEntities,
        company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
        periodLabel: '2026-12-16 a 2026-12-31',
    });
    assert.equal(wo.totalDebit, wo.totalCredit);
    assert.ok(wo.entries.some((e) => e.concept_code === 'CXC_FALTANTE_INVENTARIO' && e.puc_account === '136522' && e.credit_cop === 35_000));
    assert.ok(wo.entries.some((e) => e.concept_code === 'CXC_FALTANTE_RUTA' && e.puc_account === '136524' && e.credit_cop === 25_000));

    assert.throws(
        () =>
            buildWorldOfficePayrollEntries({
                slips: [slip],
                collaboratorsById,
                accountMap: BASE_ACCOUNT_MAP.filter((r) => r.concept_code !== 'CXC_FALTANTE_INVENTARIO'),
                ssEntities,
                company: { nit: '901393217-5', name: 'INVESTMENTS CORTES SAS' },
                periodLabel: '2026-12-16 a 2026-12-31',
            }),
        (err: unknown) => err instanceof WorldOfficeMissingAccountMapError && err.status === 422 && err.missingConcepts.includes('CXC_FALTANTE_INVENTARIO')
    );
});

test('GC-713.5b: Golden Print imprime los 6 conceptos diferenciados y actualiza etiquetas en liquidación', () => {
    const company = { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' };
    const html = buildPayslipPrintHtml(
        company,
        '2026-12-16 a 2026-12-31',
        [
            {
                collaborator_name: 'OPERARIO PRUEBA',
                document_id: '10101010',
                salary_month: 2_000_000,
                days_worked: 15,
                ibc_base: 1_000_000,
                salary_period: 1_000_000,
                health_deduction: 40_000,
                pension_deduction: 40_000,
                fsp_deduction: 0,
                web_store_deduction_amount: 20_000,
                segundas_deduction_amount: 10_000,
                loan_deductions_amount: 30_000,
                payroll_advances_amount: 50_000,
                inventory_shortage_deduction_amount: 35_000,
                route_shortage_deduction_amount: 25_000,
                rnc_deduction_amount: 0,
                ordinary_deductions_amount: 0,
                crates_deduction_amount: 0,
                total_earnings: 1_000_000,
                total_deductions: 250_000,
                net_pay: 750_000,
            },
        ]
    );
    for (const label of [
        'Mercado Primera (Tienda)',
        'Mercado Segundas',
        'Préstamos (Cuotas)',
        'Adelantos de Nómina',
        'Faltantes de Inventario',
        'Faltantes en Ruta',
    ]) {
        assert.ok(html.includes(label), `Falta etiqueta en desprendible PDF: ${label}`);
    }

    const stHtml = buildFinalSettlementPrintHtml(
        company,
        { contact_name: 'OPERARIO PRUEBA', document_id: '10101010' },
        {
            settlement_type: 'final_termination',
            period_start: '2026-01-01',
            period_end: '2026-12-30',
            worked_days: 360,
            base_salary_cop: 2_000_000,
            variable_avg_cop: 0,
            transport_allowance_cop: 249_095,
            prestacional_base_cop: 2_249_095,
            pending_salary_cop: 0,
            cesantias_cop: 0,
            cesantias_interest_cop: 0,
            prima_cop: 0,
            vacation_cop: 0,
            vacation_days_settled: 0,
            indemnity_cop: 0,
            gross_total_cop: 0,
            deductions_loans_cop: 50_000,
            deductions_store_web_cop: 0,
            deductions_segundas_cop: 0,
            deductions_rnc_cop: 0,
            deductions_crates_cop: 0,
            deductions_statutory_cop: 0,
            deductions_other_cop: 85_000,
            deductions_total_cop: 135_000,
            net_payable_cop: 0,
            status: 'draft',
        }
    );
    assert.ok(stHtml.includes('Préstamos de Nómina'));
    assert.ok(stHtml.includes('Adelantos, Faltantes y Otros Descuentos Autorizados'));
});
