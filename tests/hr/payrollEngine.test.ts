import test from 'node:test';
import assert from 'node:assert/strict';
import {
    calculateMonthlyCapCop,
    calculatePayslipTotals,
    parsePayrollMovementAmountCop,
} from '../../src/lib/hr/payrollEngine';

test('GC-5: Desprendible quincenal real SALDARRIAGA COLORADO MARYURY (01-11-2026 al 15-11-2026)', () => {
    const res = calculatePayslipTotals({
        salaryMonth: 1750905,
        daysWorked: 15,
        hasTransportAllowance: true,
        incapacityAmount: 0,
        overtimeOrdinaryAmount: 125065,
        salaryBonusesAmount: 0,
        otherEarningsAmount: 120500,
        ordinaryDeductionsAmount: 65600,
        cratesDeductionAmount: 5000,
        payrollAdvancesAmount: 0,
        loanDeductionsAmount: 86200,
        params: {
            smlv: 1750905,
            transportAllowance: 249095,
            healthPct: 4,
            pensionPct: 4,
        },
    });

    assert.equal(res.salaryPeriod, 875453);
    assert.equal(res.transportAllowanceAmount, 124548);
    assert.equal(res.totalEarnings, 1245566);
    assert.equal(res.ibcBase, 1000518);
    assert.equal(res.healthDeduction, 40021);
    assert.equal(res.pensionDeduction, 40021);
    assert.ok(Math.abs(res.totalDeductions - 236841) <= 1);
    assert.ok(Math.abs(res.netPay - 1008724) <= 1);
});

test('Auxilio de transporte es $0 cuando salario supera 2 SMLV', () => {
    const res = calculatePayslipTotals({
        salaryMonth: 3600000,
        daysWorked: 15,
        hasTransportAllowance: true,
        params: {
            smlv: 1750905,
            transportAllowance: 249095,
            healthPct: 4,
            pensionPct: 4,
        },
    });

    assert.equal(res.salaryPeriod, 1800000);
    assert.equal(res.transportAllowanceAmount, 0);
    assert.equal(res.healthDeduction, 72000);
    assert.equal(res.pensionDeduction, 72000);
});

test('calculateMonthlyCapCop devuelve 0 si salario base es 0 (sin fallback a SMLV)', () => {
    assert.equal(calculateMonthlyCapCop(2000000, 1750905, 30), 600000);
    assert.equal(calculateMonthlyCapCop(0, 1750905, 30), 0);
});

test('parsePayrollMovementAmountCop prioriza payroll_amount_cop y hace fallback a notes', () => {
    assert.equal(
        parsePayrollMovementAmountCop({ payroll_amount_cop: 48500, notes: 'Valor Nómina: $10.000' }),
        48500
    );
    assert.equal(
        parsePayrollMovementAmountCop({ payroll_amount_cop: null, notes: 'Empleado: Ana | Valor Nómina: $65.600' }),
        65600
    );
    assert.equal(
        parsePayrollMovementAmountCop({ payroll_amount_cop: null, notes: 'Valor Nómina: 15.000' }),
        15000
    );
});
