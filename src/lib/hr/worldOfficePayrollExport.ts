import * as XLSX from 'xlsx';
import { normalizeWorldOfficeCostCenter } from '@/lib/governance/sitesCatalog';

export interface WoAccountMapRow {
    concept_code: string;
    cost_center_scope: 'ALL' | 'OPERACIONES' | 'ADMIN' | 'COMERCIAL' | string;
    puc_account: string;
    entry_type: 'debit' | 'credit';
    third_party_mode: 'collaborator' | 'company' | 'entity_eps' | 'entity_afp' | 'entity_arl' | 'entity_ccf' | 'entity_cesantias';
}

export interface WoEntryLine {
    line_number: number;
    puc_account: string;
    third_party_document: string;
    third_party_name: string;
    cost_center: string;
    concept_code: string;
    note: string;
    debit_cop: number;
    credit_cop: number;
}

export interface SsEntityNitLookup {
    entity_type: string;
    name: string;
    nit: string;
    pila_code?: string | null;
}

/**
 * Error 422 emitido antes de persistir/exportar lotes World Office cuando falta mapeo PUC para un concepto.
 */
export class WorldOfficeMissingAccountMapError extends Error {
    public readonly status = 422;
    public readonly missingConcepts: string[];
    constructor(missingConcepts: string[]) {
        super(`Faltan cuentas PUC en hr_wo_account_map para conceptos: ${missingConcepts.join(', ')}`);
        this.name = 'WorldOfficeMissingAccountMapError';
        this.missingConcepts = missingConcepts;
    }
}

/**
 * Error 422 emitido antes de persistir/exportar lotes World Office cuando falta NIT de entidad SS.
 */
export class WorldOfficeMissingNitError extends Error {
    public readonly status = 422;
    public readonly missingEntities: string[];

    constructor(missingEntities: string[]) {
        super(`Falta NIT de entidad(es) de Seguridad Social para World Office: ${missingEntities.join(', ')}`);
        this.name = 'WorldOfficeMissingNitError';
        this.missingEntities = missingEntities;
    }
}

function resolveAccountRule(
    map: WoAccountMapRow[],
    conceptCode: string,
    costCenter: string
): WoAccountMapRow | null {
    const rawScope = costCenter.trim().toUpperCase();
    const normalizedScope = normalizeWorldOfficeCostCenter(costCenter);
    return (
        map.find((m) => m.concept_code === conceptCode && m.cost_center_scope === normalizedScope) ||
        map.find((m) => m.concept_code === conceptCode && m.cost_center_scope === rawScope) ||
        map.find((m) => m.concept_code === conceptCode && m.cost_center_scope === 'ALL') ||
        null
    );
}

function resolveThirdParty(
    mode: WoAccountMapRow['third_party_mode'],
    collab: { document_id?: string | null; contact_name: string; eps_name?: string | null; afp_name?: string | null; arl_name?: string | null; ccf_name?: string | null; cesantias_fund?: string | null },
    company: { nit: string; name: string },
    ssEntities: SsEntityNitLookup[],
    missingNits: Set<string>
): { doc: string; name: string } {
    if (mode === 'company') return { doc: company.nit.replace(/\D/g, ''), name: company.name };
    if (mode === 'collaborator') return { doc: String(collab.document_id || '0').replace(/\D/g, '') || '0', name: collab.contact_name };

    const typeMap: Record<string, { type: string; label: string; name: string | null | undefined }> = {
        entity_eps: { type: 'eps', label: 'EPS', name: collab.eps_name },
        entity_afp: { type: 'afp', label: 'AFP', name: collab.afp_name },
        entity_arl: { type: 'arl', label: 'ARL', name: collab.arl_name },
        entity_ccf: { type: 'ccf', label: 'CCF', name: collab.ccf_name },
        entity_cesantias: { type: 'cesantias', label: 'Fondo Cesantías', name: collab.cesantias_fund },
    };
    const ref = typeMap[mode];
    const targetName = String(ref?.name || '').trim();
    const found = targetName
        ? ssEntities.find((e) => e.entity_type === ref.type && e.name.toLowerCase() === targetName.toLowerCase())
        : null;
    const foundNitDigits = found ? String(found.nit || '').replace(/\D/g, '') : '';
    if (found && foundNitDigits) {
        return { doc: foundNitDigits, name: found.name };
    }
    missingNits.add(`${collab.contact_name}: ${ref?.label || mode} '${targetName || 'sin asignar'}' sin NIT`);
    return { doc: '', name: targetName || ref?.label || mode };
}

/**
 * Construye el lote contable de partida doble exacta para World Office desde un periodo de nómina.
 */
export function buildWorldOfficePayrollEntries(params: {
    slips: any[];
    collaboratorsById: Map<string, any>;
    accountMap: WoAccountMapRow[];
    ssEntities: SsEntityNitLookup[];
    company: { nit: string; name: string };
    periodLabel: string;
}): { entries: WoEntryLine[]; totalDebit: number; totalCredit: number } {
    const { slips, collaboratorsById, accountMap, ssEntities, company, periodLabel } = params;
    const entries: WoEntryLine[] = [];
    const missingNits = new Set<string>();
    const missingConcepts = new Set<string>();
    let lineNum = 1;

    const pushConcept = (conceptCode: string, amount: number, collab: any, cc: string, fallbackConceptCode?: string) => {
        const val = Math.round(Number(amount) || 0);
        if (val <= 0) return;
        const rule = resolveAccountRule(accountMap, conceptCode, cc)
            || (fallbackConceptCode ? resolveAccountRule(accountMap, fallbackConceptCode, cc) : null);
        if (!rule) {
            if (!fallbackConceptCode) missingConcepts.add(conceptCode);
            return;
        }
        const tp = resolveThirdParty(rule.third_party_mode, collab, company, ssEntities, missingNits);
        entries.push({
            line_number: lineNum++,
            puc_account: rule.puc_account,
            third_party_document: tp.doc,
            third_party_name: tp.name,
            cost_center: cc,
            concept_code: conceptCode,
            note: `${periodLabel} - ${conceptCode}`,
            debit_cop: rule.entry_type === 'debit' ? val : 0,
            credit_cop: rule.entry_type === 'credit' ? val : 0,
        });
    };

    for (const s of slips) {
        const collab = collaboratorsById.get(s.collaborator_id) || {
            contact_name: s.collaborator_name,
            document_id: s.document_id,
            cost_center: s.cost_center,
        };
        const cc = String(s.cost_center || collab.cost_center || 'OPERACIONES').toUpperCase();
        const isApprentice = s.contract_type === 'aprendizaje';

        if (isApprentice) {
            pushConcept('APOYO_SENA', s.salary_period, collab, cc);
        } else {
            pushConcept('SALARIO_BASE', s.salary_period, collab, cc);
        }
        pushConcept('AUX_TRANSPORTE', s.transport_allowance_amount, collab, cc);
        pushConcept('HORAS_EXTRAS', s.overtime_ordinary_amount, collab, cc);
        pushConcept('RECARGOS_NOCT_DOM', s.surcharges_amount, collab, cc);
        pushConcept('INCAPACIDADES', s.incapacity_amount, collab, cc);
        pushConcept('VACACIONES_DISFRUTADAS', s.vacation_enjoyed_amount, collab, cc, 'PROV_VACACIONES');
        pushConcept('OTROS_DEVENGADOS', s.other_earnings_amount, collab, cc, 'BONOS_SALARIALES');
        pushConcept('VACACIONES_COMPENSADAS', s.vacation_compensated_amount, collab, cc);
        pushConcept('BONOS_SALARIALES', s.salary_bonuses_amount, collab, cc);
        pushConcept('BONO_MOVILIDAD', s.mobility_allowance_amount, collab, cc);
        pushConcept('BONO_EXCESO_EXTRAS', s.overtime_excess_bonus_amount, collab, cc);
        pushConcept('BONOS_NO_SALARIALES', s.non_salaried_bonuses_amount, collab, cc);

        pushConcept('RET_SALUD_EMP', s.health_deduction, collab, cc);
        pushConcept('RET_PENSION_EMP', s.pension_deduction, collab, cc);
        pushConcept('RET_FSP_EMP', s.fsp_deduction, collab, cc);
        pushConcept('CXC_TIENDA_WEB', s.web_store_deduction_amount, collab, cc);
        pushConcept('CXC_TIENDA_SEGUNDAS', s.segundas_deduction_amount, collab, cc);
        pushConcept('CXC_RNC', s.rnc_deduction_amount, collab, cc);
        pushConcept('CXC_FALTANTE_INVENTARIO', s.inventory_shortage_deduction_amount, collab, cc);
        pushConcept('CXC_FALTANTE_RUTA', s.route_shortage_deduction_amount, collab, cc);
        pushConcept('CXC_CANASTILLAS', s.crates_deduction_amount, collab, cc);
        pushConcept('CXC_PRESTAMOS', s.loan_deductions_amount, collab, cc);
        pushConcept('CXC_ADELANTOS', s.payroll_advances_amount, collab, cc);
        pushConcept('OTROS_DESCUENTOS', s.ordinary_deductions_amount, collab, cc);
        pushConcept('SALARIOS_POR_PAGAR', s.net_pay, collab, cc);

        // Parafiscales / seguridad social empleador (débito gasto + crédito pasivo)
        pushConcept('APORTE_SALUD_EMP', s.employer_health_cop, collab, cc);
        pushConcept('PASIVO_SALUD_EMP', s.employer_health_cop, collab, cc);
        pushConcept('APORTE_PENSION_EMP', s.employer_pension_cop, collab, cc);
        pushConcept('PASIVO_PENSION_EMP', s.employer_pension_cop, collab, cc);
        pushConcept('APORTE_ARL_EMP', s.employer_arl_cop, collab, cc);
        pushConcept('PASIVO_ARL_EMP', s.employer_arl_cop, collab, cc);
        pushConcept('APORTE_CCF_EMP', s.employer_ccf_cop, collab, cc);
        pushConcept('PASIVO_CCF_EMP', s.employer_ccf_cop, collab, cc);
        pushConcept('APORTE_SENA_EMP', s.employer_sena_cop, collab, cc);
        pushConcept('PASIVO_SENA_EMP', s.employer_sena_cop, collab, cc);
        pushConcept('APORTE_ICBF_EMP', s.employer_icbf_cop, collab, cc);
        pushConcept('PASIVO_ICBF_EMP', s.employer_icbf_cop, collab, cc);

        // Provisiones mensuales/quincenales (débito gasto + crédito pasivo)
        pushConcept('PROV_PRIMA', s.provision_prima_cop, collab, cc);
        pushConcept('PASIVO_PRIMA', s.provision_prima_cop, collab, cc);
        pushConcept('PROV_CESANTIAS', s.provision_cesantias_cop, collab, cc);
        pushConcept('PASIVO_CESANTIAS', s.provision_cesantias_cop, collab, cc);
        pushConcept('PROV_INT_CESANTIAS', s.provision_int_cesantias_cop, collab, cc);
        pushConcept('PASIVO_INT_CESANTIAS', s.provision_int_cesantias_cop, collab, cc);
        pushConcept('PROV_VACACIONES', s.provision_vacations_cop, collab, cc);
        pushConcept('PASIVO_VACACIONES', s.provision_vacations_cop, collab, cc);
    }

    if (missingConcepts.size > 0) {
        throw new WorldOfficeMissingAccountMapError(Array.from(missingConcepts));
    }

    if (missingNits.size > 0) {
        throw new WorldOfficeMissingNitError(Array.from(missingNits));
    }

    const totalDebit = entries.reduce((acc, e) => acc + e.debit_cop, 0);
    const totalCredit = entries.reduce((acc, e) => acc + e.credit_cop, 0);
    if (totalDebit !== totalCredit) {
        throw new Error(`Lote World Office descuadrado: Débito=${totalDebit} !== Crédito=${totalCredit}`);
    }
    return { entries, totalDebit, totalCredit };
}

/**
 * Construye el lote contable de partida doble exacta para World Office desde liquidaciones
 * legales / prestaciones (source_type = 'settlement').
 */
export function buildWorldOfficeSettlementEntries(params: {
    settlements: any[];
    collaboratorsById: Map<string, any>;
    accountMap: WoAccountMapRow[];
    ssEntities: SsEntityNitLookup[];
    company: { nit: string; name: string };
    batchLabel: string;
}): { entries: WoEntryLine[]; totalDebit: number; totalCredit: number } {
    const { settlements, collaboratorsById, accountMap, ssEntities, company, batchLabel } = params;
    const entries: WoEntryLine[] = [];
    const missingNits = new Set<string>();
    let lineNum = 1;

    const pushLine = (
        conceptCode: string,
        amount: number,
        entryType: 'debit' | 'credit',
        collab: any,
        cc: string,
        overrideThirdPartyMode?: WoAccountMapRow['third_party_mode']
    ) => {
        const val = Math.round(Number(amount) || 0);
        if (val <= 0) return;
        const rule = resolveAccountRule(accountMap, conceptCode, cc);
        if (!rule) return;
        const tp = resolveThirdParty(
            overrideThirdPartyMode || rule.third_party_mode,
            collab,
            company,
            ssEntities,
            missingNits
        );
        entries.push({
            line_number: lineNum++,
            puc_account: rule.puc_account,
            third_party_document: tp.doc,
            third_party_name: tp.name,
            cost_center: cc,
            concept_code: conceptCode,
            note: `${batchLabel} - ${conceptCode}`,
            debit_cop: entryType === 'debit' ? val : 0,
            credit_cop: entryType === 'credit' ? val : 0,
        });
    };

    for (const st of settlements) {
        const collab = collaboratorsById.get(st.collaborator_id) || {
            contact_name: st.collaborator_name || 'Colaborador',
            document_id: st.document_id || '0',
            cost_center: st.cost_center || 'OPERACIONES',
        };
        const cc = String(st.cost_center || collab.cost_center || 'OPERACIONES').toUpperCase();
        const isApprentice = (st.contract_type || collab.contract_type) === 'aprendizaje';

        // Débitos: salarios pendientes, pasivos acumulados cancelados y gasto indemnización
        pushLine(isApprentice ? 'APOYO_SENA' : 'SALARIO_BASE', st.pending_salary_cop, 'debit', collab, cc);
        pushLine('PASIVO_CESANTIAS', st.cesantias_cop, 'debit', collab, cc);
        pushLine('PASIVO_INT_CESANTIAS', st.cesantias_interest_cop, 'debit', collab, cc);
        pushLine('PASIVO_PRIMA', st.prima_cop, 'debit', collab, cc);
        pushLine('PASIVO_VACACIONES', st.vacation_cop, 'debit', collab, cc);
        pushLine('GASTO_INDEMNIZACION', st.indemnity_cop, 'debit', collab, cc);

        // Créditos: cruces de cartera, retenciones legales y neto por pagar
        pushLine('CXC_PRESTAMOS', st.deductions_loans_cop, 'credit', collab, cc);
        pushLine('CXC_TIENDA_WEB', st.deductions_store_web_cop, 'credit', collab, cc);
        pushLine('CXC_TIENDA_SEGUNDAS', st.deductions_segundas_cop, 'credit', collab, cc);
        pushLine('CXC_RNC', st.deductions_rnc_cop, 'credit', collab, cc);
        pushLine('CXC_CANASTILLAS', st.deductions_crates_cop, 'credit', collab, cc);

        const statutory = Math.round(Number(st.deductions_statutory_cop) || 0);
        if (statutory > 0) {
            const snapHealth = Math.round(Number(st.params_snapshot?.statutory_health_cop) || 0);
            const snapPension = Math.round(Number(st.params_snapshot?.statutory_pension_cop) || 0);
            if (snapHealth + snapPension === statutory) {
                pushLine('RET_SALUD_EMP', snapHealth, 'credit', collab, cc);
                pushLine('RET_PENSION_EMP', snapPension, 'credit', collab, cc);
            } else {
                const halfHealth = Math.floor(statutory / 2);
                pushLine('RET_SALUD_EMP', halfHealth, 'credit', collab, cc);
                pushLine('RET_PENSION_EMP', statutory - halfHealth, 'credit', collab, cc);
            }
        }

        pushLine('OTROS_DESCUENTOS', st.deductions_other_cop, 'credit', collab, cc);

        const netThirdPartyMode = st.settlement_type === 'cesantias_annual' ? 'entity_cesantias' : 'collaborator';
        pushLine('LIQUIDACIONES_POR_PAGAR', st.net_payable_cop, 'credit', collab, cc, netThirdPartyMode);
    }

    if (missingNits.size > 0) {
        throw new WorldOfficeMissingNitError(Array.from(missingNits));
    }

    const totalDebit = entries.reduce((acc, e) => acc + e.debit_cop, 0);
    const totalCredit = entries.reduce((acc, e) => acc + e.credit_cop, 0);
    if (totalDebit !== totalCredit) {
        throw new Error(`Lote World Office liquidación descuadrado: Débito=${totalDebit} !== Crédito=${totalCredit}`);
    }
    return { entries, totalDebit, totalCredit };
}

export function buildWorldOfficeWorkbookBuffer(params: {
    docType: string;
    prefix: string;
    consecutive: number;
    batchDateDdMmYyyy: string;
    entries: WoEntryLine[];
}): Buffer {
    const wb = XLSX.utils.book_new();
    const rows = params.entries.map((e) => ({
        'Tipo Doc': params.docType,
        Prefijo: params.prefix,
        Consecutivo: params.consecutive,
        Fecha: params.batchDateDdMmYyyy,
        'Cuenta PUC': e.puc_account,
        'Tercero NIT/CC': e.third_party_document,
        'Centro Costo': e.cost_center,
        Nota: e.note,
        'Débito': e.debit_cop,
        'Crédito': e.credit_cop,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Comprobante_Nomina_WO');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
