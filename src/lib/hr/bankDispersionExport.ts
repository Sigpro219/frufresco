import * as XLSX from 'xlsx';
import { getBogotaDateString } from '@/lib/dateUtils';
import { resolveBankAchCode } from './hrCatalogs';

export type BankExportFormat = 'bancolombia_pab' | 'davivienda' | 'bogota' | 'excel';

export interface BankPayeeRecord {
    collaboratorId: string;
    name: string;
    documentType: 'CC' | 'CE' | 'PPT' | string;
    documentId: string;
    bankName: string;
    accountType: 'ahorros' | 'corriente' | 'billetera' | string;
    accountNumber: string;
    amountCop: number;
}

export interface PayerConfig {
    companyNit: string;
    companyName: string;
    payerBank: string;
    payerAccount: string;
    payerAccountType: 'ahorros' | 'corriente' | string;
    bancolombiaAgreement?: string;
    daviviendaAgreement?: string;
    bogotaAgreement?: string;
    transmissionDate?: string; // YYYY-MM-DD
}

export function toCleanAscii(str: string): string {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9 .\-_]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
}

function padRight(v: string, len: number): string {
    return toCleanAscii(v).slice(0, len).padEnd(len, ' ');
}

function padDigits(v: string | number, len: number): string {
    const d = String(v ?? '').replace(/\D/g, '');
    return d.slice(-len).padStart(len, '0');
}

function formatAmountCents(cop: number, len: number): string {
    const cents = Math.max(0, Math.round(cop)) * 100;
    return String(cents).padStart(len, '0').slice(-len);
}

/**
 * Valida que todos los beneficiarios con net_pay > 0 y la cuenta dispersora tengan datos válidos.
 */
export function validateBankExportReadiness(
    bank: BankExportFormat,
    payees: BankPayeeRecord[],
    payer: PayerConfig
): string[] {
    const errors: string[] = [];
    if (bank !== 'excel') {
        if (!payer.companyNit.replace(/\D/g, '')) errors.push('Falta NIT de la empresa (hr_payroll_company_nit).');
        if (!/^[0-9]{6,20}$/.test(payer.payerAccount.replace(/\D/g, ''))) {
            errors.push('Falta o es inválida la cuenta débito dispersora (hr_payroll_payer_account).');
        }
        if (bank === 'bancolombia_pab' && !String(payer.bancolombiaAgreement || '').trim()) {
            errors.push('Falta convenio Bancolombia PAB (hr_payroll_payer_bancolombia_agreement).');
        }
        if (bank === 'davivienda' && !String(payer.daviviendaAgreement || '').trim()) {
            errors.push('Falta convenio Davivienda (hr_payroll_payer_davivienda_agreement).');
        }
        if (bank === 'bogota' && !String(payer.bogotaAgreement || '').trim()) {
            errors.push('Falta convenio Banco de Bogotá (hr_payroll_payer_bogota_agreement).');
        }
    }

    for (const p of payees) {
        if (p.amountCop <= 0) continue;
        if (!p.documentId || !/^\d{5,15}$/.test(p.documentId.replace(/\D/g, ''))) {
            errors.push(`${p.name}: falta document_id numérico válido.`);
        }
        if (!resolveBankAchCode(p.bankName)) {
            errors.push(`${p.name}: banco '${p.bankName || 'vacío'}' no pertenece al catálogo ACH.`);
        }
        if (!['ahorros', 'corriente', 'billetera'].includes(String(p.accountType))) {
            errors.push(`${p.name}: falta bank_account_type (ahorros/corriente/billetera).`);
        }
        if (!/^[0-9]{6,20}$/.test(String(p.accountNumber || '').replace(/\D/g, ''))) {
            errors.push(`${p.name}: bank_account debe tener 6 a 20 dígitos.`);
        }
    }
    return errors;
}

export function generateBankDispersionFile(
    bank: BankExportFormat,
    rawPayees: BankPayeeRecord[],
    payer: PayerConfig
): { filename: string; contentType: string; data: Buffer | string; totalCop: number; count: number } {
    const payees = rawPayees.filter((p) => p.amountCop > 0);
    const totalCop = payees.reduce((acc, p) => acc + Math.round(p.amountCop), 0);
    const txDate = (payer.transmissionDate || getBogotaDateString()).replace(/-/g, '');
    const nitDigits = padDigits(payer.companyNit, 15);
    const payerAcc = padDigits(payer.payerAccount, 11);

    if (bank === 'excel') {
        const wb = XLSX.utils.book_new();
        const detailRows = payees.map((p) => {
            const ach = resolveBankAchCode(p.bankName);
            return {
                Tipo_Doc: p.documentType,
                Documento: p.documentId,
                Beneficiario: toCleanAscii(p.name),
                Banco: ach?.name || p.bankName,
                Codigo_ACH: ach?.code || '',
                Tipo_Cuenta: p.accountType,
                Numero_Cuenta: p.accountNumber,
                Valor_COP: Math.round(p.amountCop),
            };
        });
        const ws1 = XLSX.utils.json_to_sheet(detailRows);
        XLSX.utils.book_append_sheet(wb, ws1, 'Dispersion_Nomina');

        const summaryMap = new Map<string, { banco: string; registros: number; total: number }>();
        for (const p of payees) {
            const bName = resolveBankAchCode(p.bankName)?.name || p.bankName;
            const cur = summaryMap.get(bName) || { banco: bName, registros: 0, total: 0 };
            cur.registros += 1;
            cur.total += Math.round(p.amountCop);
            summaryMap.set(bName, cur);
        }
        const ws2 = XLSX.utils.json_to_sheet(Array.from(summaryMap.values()));
        XLSX.utils.book_append_sheet(wb, ws2, 'Resumen_Bancos');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
        return {
            filename: `dispersion_nomina_${txDate}.xlsx`,
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            data: buf,
            totalCop,
            count: payees.length,
        };
    }

    const lines: string[] = [];
    let detailSum = 0;

    if (bank === 'bancolombia_pab') {
        // Encabezado tipo 1 (exactamente 106 chars sin truncar cuenta ni tipo de débito)
        const debitType = payer.payerAccountType === 'corriente' ? 'D' : 'S';
        const header =
            '1' +
            nitDigits +
            'I' +
            ' '.repeat(6) +
            '225' +
            padRight('NOMINA FRU', 10) +
            txDate +
            'A ' +
            txDate +
            padDigits(payees.length, 6) +
            formatAmountCents(0, 17) +
            formatAmountCents(totalCop, 17) +
            payerAcc +
            debitType;
        if (header.length !== 106) {
            throw new Error(`Header Bancolombia PAB inválido: len=${header.length}`);
        }
        lines.push(header);

        for (const p of payees) {
            const amt = Math.round(p.amountCop);
            detailSum += amt;
            const ach = resolveBankAchCode(p.bankName)!;
            const docCode = p.documentType === 'CE' ? '2' : p.documentType === 'PPT' ? '4' : '1';
            const txCode = p.accountType === 'corriente' ? '27' : '37';
            const detail =
                '6' +
                padDigits(p.documentId, 15) +
                padRight(p.name, 30) +
                padDigits(ach.code, 9) +
                padRight(p.accountNumber.replace(/\D/g, ''), 17) +
                ' ' +
                txCode +
                formatAmountCents(amt, 17) +
                txDate +
                padRight('', 21) +
                docCode +
                padRight('', 34);
            lines.push(detail.slice(0, 156).padEnd(156, ' '));
        }
    } else if (bank === 'davivienda') {
        // Encabezado RC (exactamente 170 chars)
        const headerProd = payer.payerAccountType === 'corriente' ? 'CC' : 'CA';
        const header =
            'RC' +
            nitDigits +
            'NOMI' +
            padDigits(payer.daviviendaAgreement || '0', 12) +
            payerAcc +
            headerProd +
            padDigits(payees.length, 6) +
            formatAmountCents(totalCop, 18) +
            txDate +
            ' '.repeat(92);
        lines.push(header.slice(0, 170).padEnd(170, ' '));

        for (const p of payees) {
            const amt = Math.round(p.amountCop);
            detailSum += amt;
            const ach = resolveBankAchCode(p.bankName)!;
            const docCode = p.documentType === 'CE' ? '2' : p.documentType === 'PPT' ? '4' : '1';
            const prod = p.accountType === 'corriente' ? 'CC' : p.accountType === 'billetera' ? 'DP' : 'CA';
            const detail =
                'TR' +
                docCode +
                padDigits(p.documentId, 15) +
                padDigits(ach.code, 4) +
                prod +
                padRight(p.accountNumber.replace(/\D/g, ''), 16) +
                padRight(p.name, 40) +
                formatAmountCents(amt, 18) +
                ' '.repeat(72);
            lines.push(detail.slice(0, 170).padEnd(170, ' '));
        }
    } else {
        // Banco de Bogotá: tipo 1 y tipo 2 (exactamente 240 chars)
        const header =
            '1' +
            txDate +
            padDigits(payer.bogotaAgreement || '0', 10) +
            nitDigits +
            padRight(payer.companyName, 40) +
            payerAcc +
            padDigits(payees.length, 6) +
            formatAmountCents(totalCop, 18) +
            ' '.repeat(131);
        if (header.length !== 240) {
            throw new Error(`Header Banco de Bogotá inválido: len=${header.length}`);
        }
        lines.push(header);

        for (const p of payees) {
            const amt = Math.round(p.amountCop);
            detailSum += amt;
            const ach = resolveBankAchCode(p.bankName)!;
            const docCode = p.documentType === 'CE' ? 'E' : p.documentType === 'PPT' ? 'P' : 'C';
            const prod = p.accountType === 'corriente' ? 'C' : 'A';
            const detail =
                '2' +
                docCode +
                padDigits(p.documentId, 15) +
                padRight(p.name, 40) +
                padDigits(ach.code, 4) +
                prod +
                padRight(p.accountNumber.replace(/\D/g, ''), 18) +
                formatAmountCents(amt, 18) +
                txDate +
                ' '.repeat(134);
            lines.push(detail.slice(0, 240).padEnd(240, ' '));
        }
    }

    if (detailSum !== totalCop) {
        throw new Error(`Aserción bancaria fallida: sum(detalle)=${detailSum} !== total=${totalCop}`);
    }

    return {
        filename: `dispersion_${bank}_${txDate}.txt`,
        contentType: 'text/plain; charset=ascii',
        data: lines.join('\r\n') + '\r\n',
        totalCop,
        count: payees.length,
    };
}

export interface CesantiasFundPayeeRecord {
    collaboratorId: string;
    collaboratorName: string;
    documentType: string;
    documentId: string;
    fundName: string;
    fundNit: string;
    fundPilaCode: string;
    amountCop: number;
}

export function validateCesantiasFundsReadiness(records: CesantiasFundPayeeRecord[]): string[] {
    const errors: string[] = [];
    for (const r of records) {
        if (r.amountCop <= 0) continue;
        if (!r.documentId || !/^\d{5,15}$/.test(r.documentId.replace(/\D/g, ''))) {
            errors.push(`${r.collaboratorName}: falta document_id numérico válido.`);
        }
        if (!String(r.fundName || '').trim()) {
            errors.push(`${r.collaboratorName}: falta Fondo de Cesantías asignado.`);
        }
        if (!String(r.fundNit || '').replace(/\D/g, '')) {
            errors.push(`${r.collaboratorName}: Fondo '${r.fundName || 'vacío'}' sin NIT en hr_social_security_entities.`);
        }
        if (!String(r.fundPilaCode || '').trim()) {
            errors.push(`${r.collaboratorName}: Fondo '${r.fundName || 'vacío'}' sin pila_code en hr_social_security_entities.`);
        }
    }
    return errors;
}

export function generateCesantiasFundsWorkbook(
    rawRecords: CesantiasFundPayeeRecord[],
    transmissionDate?: string
): { filename: string; contentType: string; data: Buffer; totalCop: number; count: number } {
    const records = rawRecords.filter((r) => r.amountCop > 0);
    const totalCop = records.reduce((a, r) => a + Math.round(r.amountCop), 0);
    const txDate = (transmissionDate || getBogotaDateString()).replace(/-/g, '');

    const detailRows = records.map((r) => ({
        Fondo_Cesantias: r.fundName,
        NIT_Fondo: r.fundNit,
        Codigo_PILA: r.fundPilaCode,
        Tipo_Doc: r.documentType,
        Documento: r.documentId,
        Colaborador: toCleanAscii(r.collaboratorName),
        Valor_COP: Math.round(r.amountCop),
    }));

    const grouped = new Map<string, { Fondo_Cesantias: string; NIT_Fondo: string; Codigo_PILA: string; Colaboradores: number; Total_COP: number }>();
    for (const r of records) {
        const key = `${r.fundNit}::${r.fundPilaCode}`;
        const cur = grouped.get(key) || {
            Fondo_Cesantias: r.fundName,
            NIT_Fondo: r.fundNit,
            Codigo_PILA: r.fundPilaCode,
            Colaboradores: 0,
            Total_COP: 0,
        };
        cur.Colaboradores += 1;
        cur.Total_COP += Math.round(r.amountCop);
        grouped.set(key, cur);
    }

    const summaryTotal = Array.from(grouped.values()).reduce((a, b) => a + b.Total_COP, 0);
    if (summaryTotal !== totalCop) {
        throw new Error(`Aserción fondos cesantías fallida: ${summaryTotal} !== ${totalCop}`);
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Detalle_Por_Fondo');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Array.from(grouped.values())), 'Resumen_Fondos');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    return {
        filename: `cesantias_fondos_${txDate}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        data: buf,
        totalCop,
        count: records.length,
    };
}
