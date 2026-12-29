import { addBogotaDays, getBogotaDateString, parseBogotaDate } from '@/lib/dateUtils';

export interface BankAchEntry {
    code: string;
    name: string;
    defaultAccountType: 'ahorros' | 'corriente' | 'billetera';
}

export const BANK_ACH_CATALOG: BankAchEntry[] = [
    { code: '1007', name: 'Bancolombia', defaultAccountType: 'ahorros' },
    { code: '1051', name: 'Davivienda', defaultAccountType: 'ahorros' },
    { code: '1001', name: 'Banco de Bogotá', defaultAccountType: 'ahorros' },
    { code: '1013', name: 'BBVA', defaultAccountType: 'ahorros' },
    { code: '1023', name: 'Banco de Occidente', defaultAccountType: 'ahorros' },
    { code: '1002', name: 'Banco Popular', defaultAccountType: 'ahorros' },
    { code: '1052', name: 'AV Villas', defaultAccountType: 'ahorros' },
    { code: '1032', name: 'Banco Caja Social', defaultAccountType: 'ahorros' },
    { code: '1019', name: 'Scotiabank Colpatria', defaultAccountType: 'ahorros' },
    { code: '1006', name: 'Itaú', defaultAccountType: 'ahorros' },
    { code: '1040', name: 'Banco Agrario', defaultAccountType: 'ahorros' },
    { code: '1507', name: 'Nequi', defaultAccountType: 'billetera' },
    { code: '1551', name: 'Daviplata', defaultAccountType: 'billetera' },
    { code: '1070', name: 'Lulo Bank', defaultAccountType: 'ahorros' },
    { code: '1809', name: 'Nu Colombia', defaultAccountType: 'ahorros' },
];

export type HrDocumentType =
    | 'medical_exam'
    | 'uniform_delivery'
    | 'driver_license'
    | 'invima_food_handler'
    | 'background_check'
    | 'apprenticeship_stage_cert'
    | 'resume_cv'
    | 'national_id'
    | 'signed_contract'
    | 'biometric_consent_1581'
    | 'loan_signed_receipt'
    | 'termination_clearance'
    | 'vacation_notice'
    | 'final_settlement'
    | 'bank_certificate'
    | 'eps_certificate'
    | 'afp_certificate'
    | 'cesantias_certificate'
    | 'arl_affiliation'
    | 'ccf_affiliation'
    | 'child_birth_certificate'
    | 'diploma_cert';

export interface HrDocumentTypeMeta {
    type: HrDocumentType;
    label: string;
    category: 'legal' | 'sst' | 'afiliaciones' | 'soportes';
    hasExpiration: boolean;
    isMultiRecord: boolean;
}

export const HR_DOCUMENT_TYPES: HrDocumentTypeMeta[] = [
    { type: 'resume_cv', label: 'Hoja de Vida', category: 'legal', hasExpiration: false, isMultiRecord: false },
    { type: 'national_id', label: 'Cédula / Documento de Identidad', category: 'legal', hasExpiration: false, isMultiRecord: false },
    { type: 'signed_contract', label: 'Contrato Laboral Firmado', category: 'legal', hasExpiration: false, isMultiRecord: false },
    { type: 'biometric_consent_1581', label: 'Consentimiento Biometría Ley 1581', category: 'legal', hasExpiration: false, isMultiRecord: false },
    { type: 'apprenticeship_stage_cert', label: 'Certificado Etapa SENA', category: 'legal', hasExpiration: true, isMultiRecord: false },
    { type: 'medical_exam', label: 'Examen Médico Ocupacional', category: 'sst', hasExpiration: true, isMultiRecord: false },
    { type: 'uniform_delivery', label: 'Acta Entrega Dotación / EPP', category: 'sst', hasExpiration: true, isMultiRecord: false },
    { type: 'driver_license', label: 'Licencia de Conducción', category: 'sst', hasExpiration: true, isMultiRecord: false },
    { type: 'invima_food_handler', label: 'Curso Manipulación Alimentos INVIMA', category: 'sst', hasExpiration: true, isMultiRecord: false },
    { type: 'background_check', label: 'Antecedentes Judiciales / Disciplinarios', category: 'sst', hasExpiration: true, isMultiRecord: true },
    { type: 'eps_certificate', label: 'Certificado Afiliación EPS', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'afp_certificate', label: 'Certificado Fondo Pensiones (AFP)', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'cesantias_certificate', label: 'Certificado Fondo Cesantías', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'arl_affiliation', label: 'Afiliación ARL', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'ccf_affiliation', label: 'Afiliación Caja Compensación (CCF)', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'bank_certificate', label: 'Certificación Bancaria', category: 'afiliaciones', hasExpiration: false, isMultiRecord: false },
    { type: 'child_birth_certificate', label: 'Registro Civil Hijos', category: 'soportes', hasExpiration: false, isMultiRecord: true },
    { type: 'diploma_cert', label: 'Diplomas y Certificados Académicos', category: 'soportes', hasExpiration: false, isMultiRecord: true },
    { type: 'loan_signed_receipt', label: 'Recibo Préstamo Art. 149 CST', category: 'soportes', hasExpiration: false, isMultiRecord: true },
    { type: 'vacation_notice', label: 'Resolución / Constancia Vacaciones', category: 'soportes', hasExpiration: false, isMultiRecord: true },
    { type: 'termination_clearance', label: 'Paz y Salvo / Acta de Retiro', category: 'soportes', hasExpiration: false, isMultiRecord: false },
    { type: 'final_settlement', label: 'Liquidación Definitiva de Contrato', category: 'soportes', hasExpiration: false, isMultiRecord: true },
];

export const MULTI_RECORD_DOC_TYPES = new Set<HrDocumentType>(
    HR_DOCUMENT_TYPES.filter((d) => d.isMultiRecord).map((d) => d.type)
);

export function resolveBankAchCode(bankName?: string | null): BankAchEntry | null {
    const clean = String(bankName || '').trim().toLowerCase();
    if (!clean) return null;
    return (
        BANK_ACH_CATALOG.find(
            (b) => b.name.toLowerCase() === clean || b.code === clean
        ) || null
    );
}

/**
 * Criterio exacto `Listo para Nómina` (SPEC.md §3 Bloque 2):
 * Exige document_id, hire_date, contract_type, base_salary > 0, eps_name, bank_name, bank_account;
 * y si contract_type === 'termino_indefinido', además afp_name, arl_name, arl_risk_class, ccf_name y cesantias_fund.
 */
export function isCollaboratorPayrollReady(c: {
    document_id?: string | null;
    hire_date?: string | null;
    contract_type?: string | null;
    base_salary?: number | string | null;
    eps_name?: string | null;
    bank_name?: string | null;
    bank_account?: string | null;
    afp_name?: string | null;
    arl_name?: string | null;
    arl_risk_class?: number | string | null;
    ccf_name?: string | null;
    cesantias_fund?: string | null;
}): { ready: boolean; missingFields: string[] } {
    const missing: string[] = [];
    if (!String(c.document_id || '').trim()) missing.push('document_id');
    if (!String(c.hire_date || '').trim()) missing.push('hire_date');
    const cType = String(c.contract_type || 'termino_indefinido').trim();
    if (!cType) missing.push('contract_type');
    if (!(Number(c.base_salary) > 0)) missing.push('base_salary');
    if (!String(c.eps_name || '').trim()) missing.push('eps_name');
    if (!String(c.bank_name || '').trim()) missing.push('bank_name');
    if (!String(c.bank_account || '').trim()) missing.push('bank_account');

    if (cType === 'termino_indefinido') {
        if (!String(c.afp_name || '').trim()) missing.push('afp_name');
        if (!String(c.arl_name || '').trim()) missing.push('arl_name');
        const risk = Number(c.arl_risk_class);
        if (!Number.isInteger(risk) || risk < 1 || risk > 5) missing.push('arl_risk_class');
        if (!String(c.ccf_name || '').trim()) missing.push('ccf_name');
        if (!String(c.cesantias_fund || '').trim()) missing.push('cesantias_fund');
    }

    return { ready: missing.length === 0, missingFields: missing };
}

export type DocumentExpiryStatus = 'valid' | 'expiring_soon' | 'expired';

export function getDocumentExpiryStatus(
    expiresAt?: string | null,
    todayBogota: string = getBogotaDateString()
): DocumentExpiryStatus {
    const clean = String(expiresAt || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'valid';
    if (clean < todayBogota) return 'expired';
    const soonLimit = addBogotaDays(todayBogota, 30);
    if (clean <= soonLimit) return 'expiring_soon';
    return 'valid';
}

export function isBirthdayWithinDays(
    birthDate?: string | null,
    todayBogota: string = getBogotaDateString(),
    windowDays: number = 7
): boolean {
    const clean = String(birthDate || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
    const [, mm, dd] = clean.split('-');
    for (let i = 0; i <= windowDays; i++) {
        const d = addBogotaDays(todayBogota, i);
        if (d.slice(5) === `${mm}-${dd}`) return true;
    }
    return false;
}

/**
 * Normaliza fechas desde Excel (YYYY-MM-DD, DD/MM/YYYY o serial numérico Excel) en America/Bogota.
 */
export function parseExcelDateToBogotaIso(raw: unknown): string | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
        const utcMs = Math.round((raw - 25569) * 86400 * 1000);
        const d = new Date(utcMs);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    }
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        return parseBogotaDate(s) ? s : null;
    }
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
        const dd = dmy[1].padStart(2, '0');
        const mm = dmy[2].padStart(2, '0');
        const yyyy = dmy[3];
        const iso = `${yyyy}-${mm}-${dd}`;
        return parseBogotaDate(iso) ? iso : null;
    }
    return null;
}
