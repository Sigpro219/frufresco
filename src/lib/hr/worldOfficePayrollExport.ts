import * as XLSX from 'xlsx';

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
}

function resolveAccountRule(
    map: WoAccountMapRow[],
    conceptCode: string,
    costCenter: string
): WoAccountMapRow | null {
    const scope = costCenter.toUpperCase();
    return (
        map.find((m) => m.concept_code === conceptCode && m.cost_center_scope === scope) ||
        map.find((m) => m.concept_code === conceptCode && m.cost_center_scope === 'ALL') ||
        null
    );
}

function resolveThirdParty(
    mode: WoAccountMapRow['third_party_mode'],
    collab: { document_id?: string | null; contact_name: string; eps_name?: string | null; afp_name?: string | null; arl_name?: string | null; ccf_name?: string | null; cesantias_fund?: string | null },
    company: { nit: string; name: string },
    ssEntities: SsEntityNitLookup[]
): { doc: string; name: string } {
    if (mode === 'company') return { doc: company.nit.replace(/\D/g, ''), name: company.name };
    if (mode === 'collaborator') return { doc: String(collab.document_id || '0').replace(/\D/g, '') || '0', name: collab.contact_name };

    const typeMap: Record<string, { type: string; name: string | null | undefined }> = {
        entity_eps: { type: 'eps', name: collab.eps_name },
        entity_afp: { type: 'afp', name: collab.afp_name },
        entity_arl: { type: 'arl', name: collab.arl_name },
        entity_ccf: { type: 'ccf', name: collab.ccf_name },
        entity_cesantias: { type: 'cesantias', name: collab.cesantias_fund },
    };
    const ref = typeMap[mode];
    const found = ref?.name
        ? ssEntities.find((e) => e.entity_type === ref.type && e.name.toLowerCase() === ref.name!.toLowerCase())
        : null;
    if (found) return { doc: found.nit.replace(/\D/g, ''), name: found.name };
    return { doc: company.nit.replace(/\D/g, ''), name: ref?.name || company.name };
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
    let lineNum = 1;

    const pushConcept = (conceptCode: string, amount: number, collab: any, cc: string) => {
        const val = Math.round(Number(amount) || 0);
        if (val <= 0) return;
        const rule = resolveAccountRule(accountMap, conceptCode, cc);
        if (!rule) return;
        const tp = resolveThirdParty(rule.third_party_mode, collab, company, ssEntities);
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
        pushConcept('INCAPACIDADES', Number(s.incapacity_amount || 0) + Number(s.other_earnings_amount || 0), collab, cc);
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

    const totalDebit = entries.reduce((acc, e) => acc + e.debit_cop, 0);
    const totalCredit = entries.reduce((acc, e) => acc + e.credit_cop, 0);
    if (totalDebit !== totalCredit) {
        throw new Error(`Lote World Office descuadrado: Débito=${totalDebit} !== Crédito=${totalCredit}`);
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
