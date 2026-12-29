/**
 * Motor Único Golden Print para Talento Humano y Nómina (SPEC.md §7 Bloque 6).
 * Reglas estrictas:
 * - @page { size: letter portrait; margin: 1.1cm 1.3cm 1.3cm 1.3cm; }
 * - print-color-adjust: exact
 * - Cero minHeight: '100vh' y cero Google Fonts (<link>/<@import>)
 * - escapeHtml() estricto anti-XSS
 */

export interface CompanyLetterhead {
    name: string;
    nit: string;
    phone: string;
    address?: string;
    logoUrl?: string;
}

export function escapeHtml(raw: unknown): string {
    return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fmtCop(v: unknown): string {
    const n = Math.round(Number(v) || 0);
    return `$${n.toLocaleString('es-CO')}`;
}

function buildLetterheadHtml(company: CompanyLetterhead, docTitle: string, subtitle: string): string {
    const logoTag = company.logoUrl
        ? `<img src="${escapeHtml(company.logoUrl)}" alt="Logo" style="height:44px;object-fit:contain;margin-right:12px;" />`
        : '';
    return `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0D7A57;padding-bottom:10px;margin-bottom:14px;">
            <div style="display:flex;align-items:center;">
                ${logoTag}
                <div>
                    <div style="font-size:15px;font-weight:900;color:#0F172A;letter-spacing:0.02em;">${escapeHtml(company.name)}</div>
                    <div style="font-size:11px;color:#475569;">NIT: ${escapeHtml(company.nit)} • Tel: ${escapeHtml(company.phone)}${company.address ? ` • ${escapeHtml(company.address)}` : ''}</div>
                </div>
            </div>
            <div style="text-align:right;">
                <div style="font-size:13px;font-weight:900;color:#0D7A57;">${escapeHtml(docTitle)}</div>
                <div style="font-size:10px;color:#475569;">${escapeHtml(subtitle)}</div>
            </div>
        </div>
    `;
}

export function buildGoldenPrintShell(title: string, bodyHtml: string, origin = ''): string {
    const baseTag = origin ? `<base href="${escapeHtml(origin)}/">` : '';
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
${baseTag}
<title>${escapeHtml(title)}</title>
<style>
@page { size: letter portrait; margin: 1.1cm 1.3cm 1.3cm 1.3cm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0F172A; margin: 0; font-size: 11px; line-height: 1.35; }
.page-break { page-break-after: always; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { border: 1px solid #CBD5E1; padding: 5px 8px; text-align: left; }
th { background: #F1F5F9; font-weight: 800; font-size: 10px; text-transform: uppercase; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 34px; }
.sign-box { border-top: 1px solid #334155; padding-top: 5px; font-size: 10px; color: #334155; text-align: center; }
</style>
</head>
<body>
${bodyHtml}
<script>
(function(){
  var printed = false;
  function doPrint(){ if(!printed){ printed = true; window.focus(); window.print(); } }
  if (document.readyState === 'complete') { setTimeout(doPrint, 120); }
  else { window.addEventListener('load', doPrint); setTimeout(doPrint, 400); }
})();
</script>
</body>
</html>`;
}

export function openGoldenPrintWindow(html: string): void {
    if (typeof window === 'undefined') return;
    const win = window.open('', '_blank', 'width=900,height=720');
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
}

/**
 * 1. Desprendible Individual / Lote
 */
export function buildPayslipPrintHtml(
    company: CompanyLetterhead,
    periodLabel: string,
    slips: any[],
    origin = ''
): string {
    const pages = slips.map((s, idx) => {
        const cls = idx < slips.length - 1 ? 'page-break' : '';
        return `<div class="${cls}">
            ${buildLetterheadHtml(company, 'COMPROBANTE DE NÓMINA', periodLabel)}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:8px;margin-bottom:10px;">
                <div><strong>Colaborador:</strong> ${escapeHtml(s.collaborator_name)}</div>
                <div><strong>Documento:</strong> ${escapeHtml(s.document_id || 'N/A')}</div>
                <div><strong>Salario Base Mes:</strong> ${fmtCop(s.salary_month)}</div>
                <div><strong>Días Liquidados:</strong> ${escapeHtml(s.days_worked)} / 15 • <strong>IBC:</strong> ${fmtCop(s.ibc_base)}</div>
            </div>
            <table>
                <thead><tr><th>Devengados</th><th class="num">Valor</th><th>Deducciones</th><th class="num">Valor</th></tr></thead>
                <tbody>
                    <tr><td>Salario Quincena</td><td class="num">${fmtCop(s.salary_period)}</td><td>Salud Empleado</td><td class="num">${fmtCop(s.health_deduction)}</td></tr>
                    <tr><td>Auxilio Transporte</td><td class="num">${fmtCop(s.transport_allowance_amount)}</td><td>Pensión Empleado</td><td class="num">${fmtCop(s.pension_deduction)}</td></tr>
                    <tr><td>Horas Extras</td><td class="num">${fmtCop(s.overtime_ordinary_amount)}</td><td>FSP Solidaridad</td><td class="num">${fmtCop(s.fsp_deduction)}</td></tr>
                    <tr><td>Recargos Noct/Dom</td><td class="num">${fmtCop(s.surcharges_amount)}</td><td>Tienda Web (Col. N)</td><td class="num">${fmtCop(s.web_store_deduction_amount)}</td></tr>
                    <tr><td>Incapacidades / Lic.</td><td class="num">${fmtCop(s.incapacity_amount)}</td><td>Tienda Segundas</td><td class="num">${fmtCop(s.segundas_deduction_amount)}</td></tr>
                    <tr><td>Bono Movilidad</td><td class="num">${fmtCop(s.mobility_allowance_amount)}</td><td>Cobros RNC / PQRS</td><td class="num">${fmtCop(s.rnc_deduction_amount)}</td></tr>
                    <tr><td>Bono Exceso &gt;24h</td><td class="num">${fmtCop(s.overtime_excess_bonus_amount)}</td><td>Préstamos Cuotas</td><td class="num">${fmtCop(s.loan_deductions_amount)}</td></tr>
                    <tr><td>Bonos Salariales / No Sal.</td><td class="num">${fmtCop(Number(s.salary_bonuses_amount || 0) + Number(s.non_salaried_bonuses_amount || 0))}</td><td>Otros / Canastillas / Adel.</td><td class="num">${fmtCop(Number(s.ordinary_deductions_amount || 0) + Number(s.crates_deduction_amount || 0) + Number(s.payroll_advances_amount || 0))}</td></tr>
                    <tr style="background:#ECFDF5;font-weight:900;"><td>TOTAL DEVENGADO</td><td class="num">${fmtCop(s.total_earnings)}</td><td>TOTAL DEDUCIDO</td><td class="num">${fmtCop(s.total_deductions)}</td></tr>
                </tbody>
            </table>
            <div style="margin-top:10px;padding:10px;background:#0F172A;color:#FFFFFF;border-radius:6px;display:flex;justify-content:space-between;font-size:13px;font-weight:900;">
                <span>NETO A PAGAR</span><span>${fmtCop(s.net_pay)}</span>
            </div>
            <div class="sign-grid">
                <div class="sign-box">Firma Empleador • ${escapeHtml(company.name)}</div>
                <div class="sign-box">Recibí Conforme • ${escapeHtml(s.collaborator_name)} (${escapeHtml(s.document_id || '')})</div>
            </div>
        </div>`;
    }).join('');
    return buildGoldenPrintShell(`Desprendibles ${periodLabel}`, pages, origin);
}

/**
 * 2. Planilla Consolidada de Nómina
 */
export function buildConsolidatedPayrollPrintHtml(
    company: CompanyLetterhead,
    periodLabel: string,
    slips: any[],
    origin = ''
): string {
    const sum = (k: string) => slips.reduce((acc, s) => acc + (Number(s[k]) || 0), 0);
    const rows = slips.map((s) => `<tr>
        <td>${escapeHtml(s.collaborator_name)}</td>
        <td>${escapeHtml(s.document_id || '')}</td>
        <td class="num">${escapeHtml(s.days_worked)}</td>
        <td class="num">${fmtCop(s.total_earnings)}</td>
        <td class="num">${fmtCop(s.total_deductions)}</td>
        <td class="num"><strong>${fmtCop(s.net_pay)}</strong></td>
    </tr>`).join('');
    const body = `
        ${buildLetterheadHtml(company, 'PLANILLA CONSOLIDADA DE NÓMINA', periodLabel)}
        <table>
            <thead><tr><th>Colaborador</th><th>Documento</th><th class="num">Días</th><th class="num">Devengado</th><th class="num">Deducido</th><th class="num">Neto</th></tr></thead>
            <tbody>${rows}
            <tr style="background:#ECFDF5;font-weight:900;"><td colspan="3">TOTALES (${slips.length} colaboradores)</td><td class="num">${fmtCop(sum('total_earnings'))}</td><td class="num">${fmtCop(sum('total_deductions'))}</td><td class="num">${fmtCop(sum('net_pay'))}</td></tr>
            </tbody>
        </table>
        <div style="margin-top:12px;font-size:10px;color:#334155;">
            <strong>Aportes Patronales:</strong> Salud ${fmtCop(sum('employer_health_cop'))} • Pensión ${fmtCop(sum('employer_pension_cop'))} • ARL ${fmtCop(sum('employer_arl_cop'))} • CCF ${fmtCop(sum('employer_ccf_cop'))} • SENA ${fmtCop(sum('employer_sena_cop'))} • ICBF ${fmtCop(sum('employer_icbf_cop'))}<br/>
            <strong>Provisiones:</strong> Prima ${fmtCop(sum('provision_prima_cop'))} • Cesantías ${fmtCop(sum('provision_cesantias_cop'))} • Int. Cesantías ${fmtCop(sum('provision_int_cesantias_cop'))} • Vacaciones ${fmtCop(sum('provision_vacations_cop'))}
        </div>
    `;
    return buildGoldenPrintShell(`Planilla Consolidada ${periodLabel}`, body, origin);
}

/**
 * 3. Recibo Préstamo + Autorización Art. 149 CST
 */
export function buildLoanReceiptPrintHtml(
    company: CompanyLetterhead,
    loan: any,
    collaborator: { contact_name: string; document_id?: string | null },
    installments: any[],
    origin = ''
): string {
    const rows = installments.map((i) => `<tr>
        <td>Cuota ${escapeHtml(i.installment_number)}</td>
        <td>${escapeHtml(i.scheduled_period_start)}</td>
        <td class="num">${fmtCop(i.principal_part_cop)}</td>
        <td class="num">${fmtCop(i.interest_part_cop)}</td>
        <td class="num"><strong>${fmtCop(i.total_installment_cop)}</strong></td>
    </tr>`).join('');
    const body = `
        ${buildLetterheadHtml(company, 'RECIBO DE PRÉSTAMO Y AUTORIZACIÓN ART. 149 CST', `Fecha: ${escapeHtml(loan.disbursement_date)}`)}
        <p>Yo, <strong>${escapeHtml(collaborator.contact_name)}</strong>, identificado(a) con documento <strong>${escapeHtml(collaborator.document_id || 'N/A')}</strong>, declaro haber recibido de <strong>${escapeHtml(company.name)}</strong> la suma de <strong>${fmtCop(loan.principal_cop)}</strong> por concepto de préstamo de nómina (Total con financiación: <strong>${fmtCop(loan.total_payable_cop)}</strong> en <strong>${escapeHtml(loan.installments_count)}</strong> cuotas) y autorizo expresamente su descuento quincenal conforme al Art. 149 del CST, así como el cruce contra mi liquidación definitiva en caso de retiro.</p>
        <table>
            <thead><tr><th>Cuota</th><th>Quincena</th><th class="num">Capital</th><th class="num">Interés</th><th class="num">Total Cuota</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>
        <div class="sign-grid">
            <div class="sign-box">Autoriza Empleador</div>
            <div class="sign-box">Firma y Huella Colaborador • CC ${escapeHtml(collaborator.document_id || '')}</div>
        </div>
    `;
    return buildGoldenPrintShell(`Recibo Préstamo ${collaborator.contact_name}`, body, origin);
}

/**
 * 4. Consentimiento Informado Biometría Ley 1581/2012
 */
export function buildBiometricConsent1581PrintHtml(
    company: CompanyLetterhead,
    collaborator: { contact_name: string; document_id?: string | null; document_type?: string | null },
    dateStr: string,
    origin = ''
): string {
    const body = `
        ${buildLetterheadHtml(company, 'AUTORIZACIÓN BIOMÉTRICA LEY 1581 DE 2012', `Fecha: ${escapeHtml(dateStr)}`)}
        <p>Yo, <strong>${escapeHtml(collaborator.contact_name)}</strong> (${escapeHtml(collaborator.document_type || 'CC')} <strong>${escapeHtml(collaborator.document_id || 'N/A')}</strong>), en calidad de titular de datos personales sensibles (Art. 5 y 6 Ley 1581 de 2012), autorizo de manera previa, expresa e informada a <strong>${escapeHtml(company.name)}</strong> (NIT ${escapeHtml(company.nit)}) para recolectar, almacenar y tratar mi plantilla biométrica facial y fotografía de respaldo exclusivamente para el control de asistencia y turnos laborales.</p>
        <p>Declaro conocer que por tratarse de datos sensibles la autorización es facultativa, y que puedo ejercer mis derechos de acceso, actualización, rectificación y supresión ante Talento Humano.</p>
        <div class="sign-grid">
            <div class="sign-box">Talento Humano • ${escapeHtml(company.name)}</div>
            <div class="sign-box">Firma Titular • ${escapeHtml(collaborator.contact_name)}</div>
        </div>
    `;
    return buildGoldenPrintShell(`Consentimiento 1581 ${collaborator.contact_name}`, body, origin);
}

/**
 * 5. Paz y Salvo / Acta de Retiro Fase 2
 */
export function buildTerminationClearancePrintHtml(
    company: CompanyLetterhead,
    collaborator: { contact_name: string; document_id?: string | null; termination_date?: string | null; termination_reason?: string | null },
    balances: { loans: number; store: number; rnc: number },
    origin = ''
): string {
    const body = `
        ${buildLetterheadHtml(company, 'PAZ Y SALVO / ACTA DE RETIRO', `Fecha Retiro: ${escapeHtml(collaborator.termination_date || '')}`)}
        <p>Se deja constancia de verificación de paz y salvo para <strong>${escapeHtml(collaborator.contact_name)}</strong> (Doc. <strong>${escapeHtml(collaborator.document_id || 'N/A')}</strong>). Motivo: ${escapeHtml(collaborator.termination_reason || 'Retiro definitivo')}.</p>
        <table>
            <thead><tr><th>Concepto Verificado</th><th class="num">Saldo Pendiente</th></tr></thead>
            <tbody>
                <tr><td>Créditos y Adelantos de Nómina</td><td class="num">${fmtCop(balances.loans)}</td></tr>
                <tr><td>Tienda Web &amp; Segundas</td><td class="num">${fmtCop(balances.store)}</td></tr>
                <tr><td>Cobros RNC / PQRS</td><td class="num">${fmtCop(balances.rnc)}</td></tr>
            </tbody>
        </table>
        <div class="sign-grid">
            <div class="sign-box">Jefe de Talento Humano</div>
            <div class="sign-box">Colaborador Retirado • ${escapeHtml(collaborator.contact_name)}</div>
        </div>
    `;
    return buildGoldenPrintShell(`Paz y Salvo ${collaborator.contact_name}`, body, origin);
}

/**
 * 6. Carnet QR de Colaborador
 */
export function buildCollaboratorBadgePrintHtml(
    company: CompanyLetterhead,
    collaborator: { contact_name: string; document_id?: string | null; role?: string | null; qr_token?: string | null },
    qrSvgMarkup: string,
    origin = ''
): string {
    const body = `
        <div style="max-width:340px;margin:20px auto;border:2px solid #0D7A57;border-radius:14px;padding:18px;text-align:center;">
            <div style="font-size:12px;font-weight:900;color:#0D7A57;margin-bottom:4px;">${escapeHtml(company.name)}</div>
            <div style="font-size:10px;color:#475569;margin-bottom:12px;">CARNET DE IDENTIFICACIÓN PLANTA</div>
            <div style="display:inline-block;padding:10px;border:1px solid #E2E8F0;border-radius:10px;background:#FFFFFF;">${qrSvgMarkup}</div>
            <div style="font-size:14px;font-weight:900;color:#0F172A;margin-top:10px;">${escapeHtml(collaborator.contact_name)}</div>
            <div style="font-size:11px;font-weight:700;color:#0D7A57;">${escapeHtml(collaborator.role || 'COLABORADOR')}</div>
            <div style="font-size:10px;color:#475569;margin-top:4px;">Doc: ${escapeHtml(collaborator.document_id || 'N/A')} • Token: ${escapeHtml(collaborator.qr_token || '')}</div>
        </div>
    `;
    return buildGoldenPrintShell(`Carnet ${collaborator.contact_name}`, body, origin);
}
