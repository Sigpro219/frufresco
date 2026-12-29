/**
 * Generador oficial de Planilla Integrada de Liquidación de Aportes (PILA)
 * Resolución 2388/2016 — Planilla E (Tipo 1: 359 chars, Tipo 2: 696 chars) + Control .xlsx.
 * Redondeo Decreto 1990/2016: centena superior IEEE-754 seguro.
 */
import * as XLSX from 'xlsx';
import { getBogotaDateString } from '@/lib/dateUtils';
import { toCleanAscii } from './bankDispersionExport';
import { computeFspPct, DEFAULT_PAYROLL_PARAMS } from './payrollEngine';

export interface PilaAportanteConfig {
    companyName: string;
    companyNit: string;
    pilaOperator: string;
    pilaEmail: string;
    daneDept: string;
    daneCity: string;
    aportanteClass: string;
    legalNature: string;
    branchCode?: string;
    arlCode: string;
    paymentDate?: string; // YYYY-MM-DD
}

export interface PilaContributorInput {
    collaboratorId: string;
    documentType: 'CC' | 'CE' | 'PPT' | string;
    documentId: string;
    contactName: string;
    firstNames?: string | null;
    lastNames?: string | null;
    daneDeptCode?: string | null;
    daneCityCode?: string | null;
    contractType?: 'termino_indefinido' | 'aprendizaje' | string | null;
    apprenticeshipStage?: 'lectiva' | 'practica' | string | null;
    salaryModality?: 'ordinario' | 'integral' | string | null;
    salaryMonth: number;
    daysWorked: number;
    ibcBase: number;
    vacationCompensatedAmount?: number;
    arlRiskClass?: number | null;
    ley1607Exonerated?: boolean;
    smlv?: number;
    arlRates?: Record<string, number>;
    afpCode?: string | null;
    epsCode?: string | null;
    arlCode?: string | null;
    ccfCode?: string | null;
    novelties?: {
        ing?: boolean;
        ret?: boolean;
        sln?: boolean;
        ige?: boolean;
        lma?: boolean;
        irl?: boolean;
        vac?: boolean;
        vst?: boolean;
        vsp?: boolean;
    };
}

export interface PilaContributorRow {
    collaboratorId: string;
    documentType: string;
    documentId: string;
    cotizanteType: '01' | '12' | '19';
    subtype: '00';
    isIntegral: boolean;
    daneDeptCode: string;
    daneCityCode: string;
    firstSurname: string;
    secondSurname: string;
    firstName: string;
    secondName: string;
    flags: {
        ing: boolean;
        ret: boolean;
        sln: boolean;
        ige: boolean;
        lma: boolean;
        irl: boolean;
        vac: boolean;
        vst: boolean;
        vsp: boolean;
    };
    afpCode: string;
    epsCode: string;
    arlCode: string;
    ccfCode: string;
    daysPension: number;
    daysHealth: number;
    daysArl: number;
    daysCcf: number;
    salaryMonth: number;
    ibcPension: number;
    ibcHealth: number;
    ibcArl: number;
    ibcCcf: number;
    pensionRatePct: number;
    pensionCop: number;
    fspSolidaridadCop: number;
    fspSubsistenciaCop: number;
    fspCop: number;
    saludRatePct: number;
    saludCop: number;
    arlRatePct: number;
    arlCop: number;
    ccfRatePct: number;
    ccfCop: number;
    senaRatePct: number;
    senaCop: number;
    icbfRatePct: number;
    icbfCop: number;
    totalCop: number;
    exoneratedLey1607: boolean;
}

/**
 * Redondeo Decreto 1990/2016 a la centena superior con protección IEEE-754.
 */
export function roundPila100(v: number): number {
    if (!Number.isFinite(v) || v <= 0) return 0;
    return Math.ceil(Math.round(v * 100) / 10000) * 100;
}

function padRight(v: string, len: number): string {
    return toCleanAscii(v).slice(0, len).padEnd(len, ' ');
}

function padEmailRight(v: string, len: number): string {
    const clean = String(v || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9@.\-_+]/g, '')
        .trim()
        .toLowerCase();
    return clean.slice(0, len).padEnd(len, ' ');
}

function padDigits(v: string | number, len: number): string {
    const d = String(v ?? '').replace(/\D/g, '');
    return d.slice(-len).padStart(len, '0');
}

function splitNitAndDv(rawNit: string): { nit: string; dv: string } {
    const clean = String(rawNit || '').trim();
    const parts = clean.split('-');
    if (parts.length >= 2) {
        return {
            nit: parts[0].replace(/\D/g, ''),
            dv: parts[1].replace(/\D/g, '').slice(0, 1) || '0',
        };
    }
    const digits = clean.replace(/\D/g, '');
    return { nit: digits, dv: '0' };
}

/**
 * Separa nombres y apellidos sin inventar placeholders que evadan la guarda 422 de PILA.
 */
export function splitCollaboratorFullName(collab: {
    contactName: string;
    firstNames?: string | null;
    lastNames?: string | null;
}): { firstSurname: string; secondSurname: string; firstName: string; secondName: string } {
    const fn = String(collab.firstNames || '').trim();
    const ln = String(collab.lastNames || '').trim();
    if (fn || ln) {
        const lParts = ln.split(/\s+/).filter(Boolean);
        const fParts = fn.split(/\s+/).filter(Boolean);
        return {
            firstSurname: lParts[0] || '',
            secondSurname: lParts.slice(1).join(' '),
            firstName: fParts[0] || '',
            secondName: fParts.slice(1).join(' '),
        };
    }
    const tokens = String(collab.contactName || '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
        return { firstSurname: '', secondSurname: '', firstName: '', secondName: '' };
    }
    if (tokens.length === 1) {
        return { firstSurname: tokens[0], secondSurname: '', firstName: '', secondName: '' };
    }
    if (tokens.length === 2) {
        return { firstSurname: tokens[0], secondSurname: '', firstName: tokens[1], secondName: '' };
    }
    if (tokens.length === 3) {
        return { firstSurname: tokens[0], secondSurname: tokens[1], firstName: tokens[2], secondName: '' };
    }
    return {
        firstSurname: tokens[0],
        secondSurname: tokens[1],
        firstName: tokens[2],
        secondName: tokens.slice(3).join(' '),
    };
}

/**
 * Calcula una fila consolidada mensual PILA con redondeo oficial a centena superior.
 */
export function calculatePilaContributorRow(input: PilaContributorInput): PilaContributorRow {
    const smlv = input.smlv || DEFAULT_PAYROLL_PARAMS.smlv;
    const arlRates = { ...DEFAULT_PAYROLL_PARAMS.arlRates, ...(input.arlRates || {}) };
    const isApprentice = input.contractType === 'aprendizaje';
    const isLectiva = isApprentice && input.apprenticeshipStage === 'lectiva';
    const isPractica = isApprentice && !isLectiva;
    const cotizanteType: '01' | '12' | '19' = isLectiva ? '12' : isPractica ? '19' : '01';
    const isIntegral = !isApprentice && input.salaryModality === 'integral';

    const days = Math.max(0, Math.min(30, Math.round(Number(input.daysWorked) || 0)));
    const salaryMonth = Math.round(Number(input.salaryMonth) || 0);
    const arlKey = String(input.arlRiskClass || 1);
    const arlPct = Number(arlRates[arlKey] ?? arlRates['1'] ?? 0.522);
    const nameParts = splitCollaboratorFullName(input);

    const flags = {
        ing: Boolean(input.novelties?.ing),
        ret: Boolean(input.novelties?.ret),
        sln: Boolean(input.novelties?.sln),
        ige: Boolean(input.novelties?.ige),
        lma: Boolean(input.novelties?.lma),
        irl: Boolean(input.novelties?.irl),
        vac: Boolean(input.novelties?.vac),
        vst: Boolean(input.novelties?.vst),
        vsp: Boolean(input.novelties?.vsp),
    };

    if (cotizanteType === '12' || cotizanteType === '19') {
        const senaIbc = days > 0
            ? Math.max(Math.round((smlv * days) / 30), Math.round(input.ibcBase || 0))
            : Math.round(input.ibcBase || 0);
        const saludCop = roundPila100(senaIbc * 0.125);
        const arlCop = cotizanteType === '19' ? roundPila100(senaIbc * (arlPct / 100)) : 0;
        return {
            collaboratorId: input.collaboratorId,
            documentType: input.documentType || 'CC',
            documentId: String(input.documentId || '').replace(/\D/g, ''),
            cotizanteType,
            subtype: '00',
            isIntegral: false,
            daneDeptCode: String(input.daneDeptCode || '11').padStart(2, '0').slice(0, 2),
            daneCityCode: String(input.daneCityCode || '001').padStart(3, '0').slice(0, 3),
            ...nameParts,
            flags,
            afpCode: '',
            epsCode: String(input.epsCode || '').trim(),
            arlCode: cotizanteType === '19' ? String(input.arlCode || '').trim() : '',
            ccfCode: '',
            daysPension: 0,
            daysHealth: days,
            daysArl: cotizanteType === '19' ? days : 0,
            daysCcf: 0,
            salaryMonth: Math.round(smlv * (isLectiva ? 0.5 : 1)),
            ibcPension: 0,
            ibcHealth: senaIbc,
            ibcArl: cotizanteType === '19' ? senaIbc : 0,
            ibcCcf: 0,
            pensionRatePct: 0,
            pensionCop: 0,
            fspSolidaridadCop: 0,
            fspSubsistenciaCop: 0,
            fspCop: 0,
            saludRatePct: 12.5,
            saludCop,
            arlRatePct: cotizanteType === '19' ? arlPct : 0,
            arlCop,
            ccfRatePct: 0,
            ccfCop: 0,
            senaRatePct: 0,
            senaCop: 0,
            icbfRatePct: 0,
            icbfCop: 0,
            totalCop: saludCop + arlCop,
            exoneratedLey1607: false,
        };
    }

    const baseIbc = Math.max(0, Math.round(input.ibcBase || 0));
    const vacComp = Math.max(0, Math.round(input.vacationCompensatedAmount || 0));
    const ibcPension = baseIbc;
    const ibcHealth = baseIbc;
    const ibcArl = baseIbc;
    const ibcCcf = baseIbc + vacComp;

    const exoneratedLey1607 =
        input.ley1607Exonerated !== false && salaryMonth < 10 * smlv && !isIntegral;

    const pensionRatePct = 16;
    const pensionCop = roundPila100(ibcPension * 0.16);
    const annualizedIbc = days > 0 ? (ibcPension * 30) / days : 0;
    const fspPct = computeFspPct(annualizedIbc, smlv);
    const fspSolPct = fspPct >= 1 ? 0.5 : 0;
    const fspSubPct = Math.max(0, Number((fspPct - fspSolPct).toFixed(2)));
    const fspSolidaridadCop = roundPila100(ibcPension * (fspSolPct / 100));
    const fspSubsistenciaCop = roundPila100(ibcPension * (fspSubPct / 100));
    const fspCop = fspSolidaridadCop + fspSubsistenciaCop;

    const saludRatePct = exoneratedLey1607 ? 4 : 12.5;
    const saludCop = roundPila100(ibcHealth * (saludRatePct / 100));
    const arlCop = roundPila100(ibcArl * (arlPct / 100));
    const ccfCop = roundPila100(ibcCcf * 0.04);
    const senaRatePct = exoneratedLey1607 ? 0 : 2;
    const icbfRatePct = exoneratedLey1607 ? 0 : 3;
    // Alineado con payrollEngine.ts: SENA 2% e ICBF 3% sobre baseIbc (sin vacaciones compensadas)
    const senaCop = exoneratedLey1607 ? 0 : roundPila100(baseIbc * 0.02);
    const icbfCop = exoneratedLey1607 ? 0 : roundPila100(baseIbc * 0.03);

    return {
        collaboratorId: input.collaboratorId,
        documentType: input.documentType || 'CC',
        documentId: String(input.documentId || '').replace(/\D/g, ''),
        cotizanteType,
        subtype: '00',
        isIntegral,
        daneDeptCode: String(input.daneDeptCode || '11').padStart(2, '0').slice(0, 2),
        daneCityCode: String(input.daneCityCode || '001').padStart(3, '0').slice(0, 3),
        ...nameParts,
        flags,
        afpCode: String(input.afpCode || '').trim(),
        epsCode: String(input.epsCode || '').trim(),
        arlCode: String(input.arlCode || '').trim(),
        ccfCode: String(input.ccfCode || '').trim(),
        daysPension: days,
        daysHealth: days,
        daysArl: days,
        daysCcf: days,
        salaryMonth,
        ibcPension,
        ibcHealth,
        ibcArl,
        ibcCcf,
        pensionRatePct,
        pensionCop,
        fspSolidaridadCop,
        fspSubsistenciaCop,
        fspCop,
        saludRatePct,
        saludCop,
        arlRatePct: arlPct,
        arlCop,
        ccfRatePct: 4,
        ccfCop,
        senaRatePct,
        senaCop,
        icbfRatePct,
        icbfCop,
        totalCop: pensionCop + fspCop + saludCop + arlCop + ccfCop + senaCop + icbfCop,
        exoneratedLey1607,
    };
}

/**
 * Guardas pre-exportación PILA (422 si faltan claves del aportante o códigos MinSalud/Res. 2388).
 */
export function validatePilaReadiness(
    rows: PilaContributorRow[],
    aportante: PilaAportanteConfig
): string[] {
    const errors: string[] = [];
    if (!aportante.companyNit.replace(/\D/g, '')) errors.push('Falta NIT aportante (hr_payroll_company_nit).');
    if (!String(aportante.companyName || '').trim()) errors.push('Falta razón social aportante (hr_payroll_company_name).');
    if (!String(aportante.pilaEmail || '').trim()) errors.push('Falta correo aportante PILA (hr_payroll_pila_email).');
    if (!String(aportante.arlCode || '').trim()) errors.push('Falta código ARL aportante PILA (hr_payroll_pila_arl_code).');
    if (!/^\d{2}$/.test(String(aportante.daneDept || ''))) errors.push('Código DANE departamento inválido (hr_payroll_pila_dane_dept).');
    if (!/^\d{3}$/.test(String(aportante.daneCity || ''))) errors.push('Código DANE municipio inválido (hr_payroll_pila_dane_city).');
    if (!String(aportante.aportanteClass || '').trim()) errors.push('Falta clase aportante PILA (hr_payroll_pila_aportante_class).');
    if (!String(aportante.legalNature || '').trim()) errors.push('Falta naturaleza jurídica PILA (hr_payroll_pila_legal_nature).');

    for (const r of rows) {
        const label = `${r.firstName} ${r.firstSurname}`.trim() || r.documentId || r.collaboratorId;
        if (!r.documentId || !/^\d{5,15}$/.test(r.documentId)) {
            errors.push(`${label}: falta document_id numérico válido.`);
        }
        if (!r.firstName.trim() || !r.firstSurname.trim()) {
            errors.push(`${label}: faltan nombres/apellidos para PILA.`);
        }
        if (!r.epsCode) errors.push(`${label}: falta pila_code de EPS.`);
        if (r.cotizanteType === '01') {
            if (!r.afpCode) errors.push(`${label}: falta pila_code de AFP.`);
            if (!r.arlCode) errors.push(`${label}: falta pila_code de ARL.`);
            if (!r.ccfCode) errors.push(`${label}: falta pila_code de CCF.`);
        } else if (r.cotizanteType === '19') {
            if (!r.arlCode) errors.push(`${label}: falta pila_code de ARL para aprendiz práctica.`);
        }
    }
    return errors;
}

function fmtRate7(pct: number): string {
    // Res. 2388/2016: tarifa en razón decimal con 5 decimales implícitos (ej. 16% -> 0.16000 -> 0016000, 2.436% -> 0.02436 -> 0002436)
    const scaled = Math.round(((Number(pct) || 0) / 100) * 100000);
    return padDigits(scaled, 7);
}

/**
 * Emite archivo plano PILA Resolución 2388/2016:
 * - Tipo 1: 359 chars fijos
 * - Tipo 2: 696 chars fijos por cotizante
 */
export function generatePilaFlatTxt(
    aportante: PilaAportanteConfig,
    rows: PilaContributorRow[],
    month: string
): { filename: string; contentType: string; data: string; totalCop: number; count: number } {
    const payDate = aportante.paymentDate || getBogotaDateString();
    const { nit, dv } = splitNitAndDv(aportante.companyNit);
    const totalPayroll = rows.reduce((a, r) => a + r.ibcPension + (r.cotizanteType !== '01' ? r.ibcHealth : 0), 0);
    const totalCop = rows.reduce((a, r) => a + r.totalCop, 0);

    // Registro Tipo 1 — exactamente 359 caracteres
    const type1 =
        '01' +                                              // 2   (1-2)   Tipo registro
        '1' +                                               // 1   (3)     Modalidad planilla
        '0001' +                                            // 4   (4-7)   Secuencia
        padRight(aportante.companyName, 200) +              // 200 (8-207) Razón social
        'NI' +                                              // 2   (208-209) Tipo doc aportante
        padRight(nit, 16) +                                 // 16  (210-225) NIT
        padDigits(dv, 1) +                                  // 1   (226)   DV
        'E' +                                               // 1   (227)   Tipo planilla E
        padRight('', 10) +                                  // 10  (228-237) Planilla asociada
        padRight('', 10) +                                  // 10  (238-247) Fecha planilla asociada
        'U' +                                               // 1   (248)   Forma presentación única
        padRight(aportante.branchCode || '', 10) +          // 10  (249-258) Código sucursal
        padRight(aportante.branchCode || '', 10) +          // 10  (259-268) Nombre sucursal
        padRight(aportante.arlCode, 6) +                    // 6   (269-274) Código ARL
        month.slice(0, 7) +                                 // 7   (275-281) Periodo pensión YYYY-MM
        month.slice(0, 7) +                                 // 7   (282-288) Periodo salud YYYY-MM
        padDigits(0, 9) +                                   // 9   (289-297) Número radicación
        payDate.slice(0, 10) +                              // 10  (298-307) Fecha pago YYYY-MM-DD
        padDigits(rows.length, 5) +                         // 5   (308-312) Total empleados
        padDigits(totalPayroll, 12) +                       // 12  (313-324) Valor total nómina
        padRight(aportante.aportanteClass || 'A', 1) +      // 1   (325)   Clase aportante
        padRight(aportante.legalNature || '2', 1) +         // 1   (326)   Naturaleza jurídica
        padRight(aportante.daneDept, 2) +                   // 2   (327-328) DANE Depto
        padRight(aportante.daneCity, 3) +                   // 3   (329-331) DANE Municipio
        padEmailRight(aportante.pilaEmail, 28);             // 28  (332-359) Correo aportante (preserva @)

    if (type1.length !== 359) {
        throw new Error(`PILA Tipo 1 longitud inválida: ${type1.length} !== 359`);
    }

    const lines: string[] = [type1];

    rows.forEach((r, idx) => {
        const docType2 = r.documentType === 'CE' ? 'CE' : r.documentType === 'PPT' ? 'PT' : 'CC';
        const f = (b: boolean) => (b ? 'X' : ' ');
        // Registro Tipo 2 — exactamente 696 caracteres
        const type2 =
            '02' +                                          // 2   Tipo registro
            padDigits(idx + 1, 5) +                         // 5   Secuencia
            docType2 +                                      // 2   Tipo doc
            padRight(r.documentId, 16) +                    // 16  Nro documento
            r.cotizanteType +                               // 2   Tipo cotizante (01/12/19)
            r.subtype +                                     // 2   Subtipo (00)
            ' ' +                                           // 1   Extranjero no obligado
            ' ' +                                           // 1   Colombiano exterior
            padDigits(r.daneDeptCode, 2) +                  // 2   DANE Depto
            padDigits(r.daneCityCode, 3) +                  // 3   DANE Ciudad
            padRight(r.firstSurname, 20) +                  // 20  1er apellido
            padRight(r.secondSurname, 30) +                 // 30  2do apellido
            padRight(r.firstName, 20) +                     // 20  1er nombre
            padRight(r.secondName, 30) +                    // 30  2do nombre
            f(r.flags.ing) +                                // 1   ING
            f(r.flags.ret) +                                // 1   RET
            ' ' +                                           // 1   TDE
            ' ' +                                           // 1   TAE
            ' ' +                                           // 1   TDP
            ' ' +                                           // 1   TAP
            f(r.flags.vsp) +                                // 1   VSP
            ' ' +                                           // 1   Correcciones
            f(r.flags.vst) +                                // 1   VST
            f(r.flags.sln) +                                // 1   SLN
            f(r.flags.ige) +                                // 1   IGE
            f(r.flags.lma) +                                // 1   LMA
            f(r.flags.vac) +                                // 1   VAC
            ' ' +                                           // 1   AVP
            ' ' +                                           // 1   VCT
            f(r.flags.irl) +                                // 1   IRL
            padRight(r.afpCode, 6) +                        // 6   AFP actual
            padRight('', 6) +                               // 6   AFP destino
            padRight(r.epsCode, 6) +                        // 6   EPS actual
            padRight('', 6) +                               // 6   EPS destino
            padRight(r.ccfCode, 6) +                        // 6   CCF actual
            padDigits(r.daysPension, 2) +                   // 2   Días pensión
            padDigits(r.daysHealth, 2) +                    // 2   Días salud
            padDigits(r.daysArl, 2) +                       // 2   Días ARL
            padDigits(r.daysCcf, 2) +                       // 2   Días CCF
            padDigits(r.salaryMonth, 9) +                   // 9   Salario básico
            (r.isIntegral ? 'X' : ' ') +                    // 1   Salario integral (X/ )
            padDigits(r.ibcPension, 9) +                    // 9   IBC Pensión
            padDigits(r.ibcHealth, 9) +                     // 9   IBC Salud
            padDigits(r.ibcArl, 9) +                        // 9   IBC ARL
            padDigits(r.ibcCcf, 9) +                        // 9   IBC CCF
            fmtRate7(r.pensionRatePct) +                    // 7   Tarifa pensión
            padDigits(r.pensionCop, 9) +                    // 9   Cotización pensión
            padDigits(0, 9) +                               // 9   Aporte vol. afiliado
            padDigits(0, 9) +                               // 9   Aporte vol. aportante
            padDigits(r.pensionCop, 9) +                    // 9   Total pensión
            padDigits(r.fspSolidaridadCop, 9) +             // 9   FSP solidaridad
            padDigits(r.fspSubsistenciaCop, 9) +            // 9   FSP subsistencia
            fmtRate7(r.saludRatePct) +                      // 7   Tarifa salud
            padDigits(r.saludCop, 9) +                      // 9   Cotización salud
            padDigits(0, 9) +                               // 9   UPC adicional
            fmtRate7(r.arlRatePct) +                        // 7   Tarifa ARL
            padRight(r.arlCode, 9) +                        // 9   Código ARL
            padDigits(r.arlCop, 9) +                        // 9   Cotización ARL
            fmtRate7(r.ccfRatePct) +                        // 7   Tarifa CCF
            padDigits(r.ccfCop, 9) +                        // 9   Aporte CCF
            fmtRate7(r.senaRatePct) +                       // 7   Tarifa SENA
            padDigits(r.senaCop, 9) +                       // 9   Aporte SENA
            fmtRate7(r.icbfRatePct) +                       // 7   Tarifa ICBF
            padDigits(r.icbfCop, 9) +                       // 9   Aporte ICBF
            (r.exoneratedLey1607 ? 'S' : 'N') +             // 1   Exonerado Ley 1607
            padRight('', 300);                              // 300 Relleno normativo Res. 2388 (total 696 chars)

        if (type2.length !== 696) {
            throw new Error(`PILA Tipo 2 longitud inválida para ${r.documentId}: ${type2.length} !== 696`);
        }
        lines.push(type2);
    });

    return {
        filename: `PILA_E_${month.replace('-', '')}_${aportante.pilaOperator || 'soi'}.txt`,
        contentType: 'text/plain; charset=ascii',
        data: lines.join('\r\n') + '\r\n',
        totalCop,
        count: rows.length,
    };
}

/**
 * Emite libro Excel (.xlsx) Planilla Control PILA con detalle por cotizante y resumen por administradora.
 */
export function generatePilaWorkbookBuffer(
    aportante: PilaAportanteConfig,
    rows: PilaContributorRow[],
    month: string
): Buffer {
    const wb = XLSX.utils.book_new();
    const detail = rows.map((r) => ({
        Tipo_Doc: r.documentType,
        Documento: r.documentId,
        Tipo_Cotizante: r.cotizanteType,
        Apellidos: `${r.firstSurname} ${r.secondSurname}`.trim(),
        Nombres: `${r.firstName} ${r.secondName}`.trim(),
        Novedades: Object.entries(r.flags).filter(([, v]) => v).map(([k]) => k.toUpperCase()).join(','),
        EPS_Cod: r.epsCode,
        AFP_Cod: r.afpCode,
        ARL_Cod: r.arlCode,
        CCF_Cod: r.ccfCode,
        Dias: r.daysHealth,
        Salario_Base: r.salaryMonth,
        IBC_Pension: r.ibcPension,
        IBC_Salud: r.ibcHealth,
        IBC_ARL: r.ibcArl,
        IBC_CCF: r.ibcCcf,
        Pension_16: r.pensionCop,
        FSP: r.fspCop,
        Salud: r.saludCop,
        ARL: r.arlCop,
        CCF_4: r.ccfCop,
        SENA_2: r.senaCop,
        ICBF_3: r.icbfCop,
        Exonerado_1607: r.exoneratedLey1607 ? 'SI' : 'NO',
        Total_Aportes: r.totalCop,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Detalle_Cotizantes');

    const adminMap = new Map<string, { Subsistema: string; Codigo: string; Cotizantes: number; Total_COP: number }>();
    const acc = (sub: string, code: string, val: number) => {
        if (!code || val <= 0) return;
        const k = `${sub}::${code}`;
        const cur = adminMap.get(k) || { Subsistema: sub, Codigo: code, Cotizantes: 0, Total_COP: 0 };
        cur.Cotizantes += 1;
        cur.Total_COP += val;
        adminMap.set(k, cur);
    };
    for (const r of rows) {
        acc('EPS', r.epsCode, r.saludCop);
        acc('AFP', r.afpCode, r.pensionCop + r.fspCop);
        acc('ARL', r.arlCode, r.arlCop);
        acc('CCF', r.ccfCode, r.ccfCop);
        if (r.senaCop > 0) acc('SENA', 'SENA', r.senaCop);
        if (r.icbfCop > 0) acc('ICBF', 'ICBF', r.icbfCop);
    }
    const summaryRows = [
        { Subsistema: 'META', Codigo: `${aportante.companyName} (${month})`, Cotizantes: rows.length, Total_COP: rows.reduce((a, b) => a + b.totalCop, 0) },
        ...Array.from(adminMap.values()),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Resumen_Administradoras');

    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
