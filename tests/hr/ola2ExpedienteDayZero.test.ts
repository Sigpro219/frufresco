import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getDocumentExpiryStatus,
    isBirthdayWithinDays,
    isCollaboratorPayrollReady,
    parseExcelDateToBogotaIso,
    resolveBankAchCode,
} from '../../src/lib/hr/hrCatalogs';

test('Ola 2: isCollaboratorPayrollReady distingue termino_indefinido vs aprendizaje SENA', () => {
    const senaReady = isCollaboratorPayrollReady({
        document_id: '10101010',
        hire_date: '2026-01-15',
        contract_type: 'aprendizaje',
        base_salary: 1750905,
        eps_name: 'EPS Sura',
        bank_name: 'Bancolombia',
        bank_account: '1234567890',
    });
    assert.equal(senaReady.ready, true);

    const indefinidoIncomplete = isCollaboratorPayrollReady({
        document_id: '10101010',
        hire_date: '2026-01-15',
        contract_type: 'termino_indefinido',
        base_salary: 1750905,
        eps_name: 'EPS Sura',
        bank_name: 'Bancolombia',
        bank_account: '1234567890',
    });
    assert.equal(indefinidoIncomplete.ready, false);
    assert.ok(indefinidoIncomplete.missingFields.includes('afp_name'));
    assert.ok(indefinidoIncomplete.missingFields.includes('cesantias_fund'));

    const indefinidoReady = isCollaboratorPayrollReady({
        document_id: '10101010',
        hire_date: '2026-01-15',
        contract_type: 'termino_indefinido',
        base_salary: 1750905,
        eps_name: 'EPS Sura',
        afp_name: 'Porvenir',
        arl_name: 'ARL Sura',
        arl_risk_class: 3,
        ccf_name: 'Compensar CCF',
        cesantias_fund: 'Porvenir Cesantías',
        bank_name: 'Bancolombia',
        bank_account: '1234567890',
    });
    assert.equal(indefinidoReady.ready, true);
});

test('Ola 2: getDocumentExpiryStatus y isBirthdayWithinDays en America/Bogota', () => {
    assert.equal(getDocumentExpiryStatus('2026-12-28', '2026-12-29'), 'expired');
    assert.equal(getDocumentExpiryStatus('2027-01-15', '2026-12-29'), 'expiring_soon');
    assert.equal(getDocumentExpiryStatus('2027-06-01', '2026-12-29'), 'valid');

    assert.equal(isBirthdayWithinDays('1995-01-02', '2026-12-29', 7), true);
    assert.equal(isBirthdayWithinDays('1995-02-15', '2026-12-29', 7), false);
});

test('Ola 2: resolveBankAchCode y parseExcelDateToBogotaIso', () => {
    assert.equal(resolveBankAchCode('Bancolombia')?.code, '1007');
    assert.equal(resolveBankAchCode('1507')?.name, 'Nequi');
    assert.equal(resolveBankAchCode('Banco Inventado'), null);

    assert.equal(parseExcelDateToBogotaIso('29/12/2026'), '2026-12-29');
    assert.equal(parseExcelDateToBogotaIso('2026-12-29'), '2026-12-29');
    assert.equal(parseExcelDateToBogotaIso(46020), '2025-12-29');
});
