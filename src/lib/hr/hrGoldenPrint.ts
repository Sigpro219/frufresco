/**
 * Motor Único Golden Print para Talento Humano y Nómina (SPEC.md §7 Bloque 6).
 * Reglas estrictas:
 * - @page { size: letter portrait; margin: 1.1cm 1.3cm 1.3cm 1.3cm; }
 * - print-color-adjust: exact
 * - Cero minHeight: '100vh' y cero Google Fonts (<link>/<@import>)
 * - escapeHtml() estricto anti-XSS
 */

import {
    formatContractTypeLabel,
    formatHrStatusLabel,
    formatTerminationCauseLabel,
} from '@/lib/hr/hrUiLabels';

export interface CompanyLetterhead {
    name: string;
    nit: string;
    phone: string;
    address?: string;
    logoUrl?: string;
}

export function isSafePrintUrl(raw: unknown): boolean {
    const val = String(raw || '').trim();
    if (!val) return false;
    if (val.startsWith('/') && !val.startsWith('//')) return true;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val)) return true;
    try {
        const u = new URL(val);
        if (u.protocol === 'https:') return true;
        if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
        return false;
    } catch {
        return false;
    }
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
    const safeLogo = isSafePrintUrl(company.logoUrl) ? company.logoUrl : '/logo.png';
    const logoTag = `<img src="${escapeHtml(safeLogo)}" alt="Logo" style="height:44px;object-fit:contain;margin-right:12px;" />`;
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

export function buildGoldenPrintShell(
    title: string,
    bodyHtml: string,
    origin = '',
    pageCss = 'size: letter portrait; margin: 1.1cm 1.3cm 1.3cm 1.3cm;'
): string {
    const baseTag = origin ? `<base href="${escapeHtml(origin)}/">` : '';
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
${baseTag}
<title>${escapeHtml(title)}</title>
<style>
@page { ${pageCss} }
* { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0F172A; margin: 0; font-size: 11px; line-height: 1.35; }
.page-break { page-break-after: always; }
.cr80-qr-box svg { width: 100%; height: 100%; display: block; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
thead { display: table-header-group; }
tr, tfoot { break-inside: avoid; page-break-inside: avoid; }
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
  function waitImagesAndPrint(){
    var imgs = Array.prototype.slice.call(document.images || []);
    if (!imgs.length) { setTimeout(doPrint, 120); return; }
    var promises = imgs.map(function(img){
      if (img.complete) {
        return typeof img.decode === 'function' ? img.decode().catch(function(){}) : Promise.resolve();
      }
      return new Promise(function(res){
        img.addEventListener('load', function(){
          if (typeof img.decode === 'function') { img.decode().catch(function(){}).then(res); } else { res(); }
        }, { once: true });
        img.addEventListener('error', function(){ res(); }, { once: true });
      });
    });
    Promise.all(promises).then(function(){ setTimeout(doPrint, 80); });
    setTimeout(doPrint, 2500);
  }
  if (document.readyState === 'complete') { waitImagesAndPrint(); }
  else { window.addEventListener('load', waitImagesAndPrint, { once: true }); setTimeout(doPrint, 2500); }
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
                <div><strong>Documento:</strong> ${escapeHtml(s.document_id || '—')}</div>
                <div><strong>Salario Base Mes:</strong> ${fmtCop(s.salary_month)}</div>
                <div><strong>Días Liquidados:</strong> ${escapeHtml(s.days_worked)} / 15 • <strong>IBC:</strong> ${fmtCop(s.ibc_base)}</div>
            </div>
            <table>
                <thead><tr><th>Devengados</th><th class="num">Valor</th><th>Deducciones</th><th class="num">Valor</th></tr></thead>
                <tbody>
                    <tr><td>Salario Quincena</td><td class="num">${fmtCop(s.salary_period)}</td><td>Salud Empleado</td><td class="num">${fmtCop(s.health_deduction)}</td></tr>
                    <tr><td>Auxilio Transporte</td><td class="num">${fmtCop(s.transport_allowance_amount)}</td><td>Pensión Empleado</td><td class="num">${fmtCop(s.pension_deduction)}</td></tr>
                    <tr><td>Horas Extras</td><td class="num">${fmtCop(s.overtime_ordinary_amount)}</td><td>FSP Solidaridad</td><td class="num">${fmtCop(s.fsp_deduction)}</td></tr>
                    <tr><td>Recargos Noct/Dom</td><td class="num">${fmtCop(s.surcharges_amount)}</td><td>Mercado Primera (Tienda)</td><td class="num">${fmtCop(s.web_store_deduction_amount)}</td></tr>
                    <tr><td>Incapacidades / Lic.</td><td class="num">${fmtCop(s.incapacity_amount)}</td><td>Mercado Segundas</td><td class="num">${fmtCop(s.segundas_deduction_amount)}</td></tr>
                    <tr><td>Vacaciones Disfrutadas / Comp.</td><td class="num">${fmtCop(Number(s.vacation_enjoyed_amount || 0) + Number(s.vacation_compensated_amount || 0))}</td><td>Préstamos (Cuotas)</td><td class="num">${fmtCop(s.loan_deductions_amount)}</td></tr>
                    <tr><td>Bono Movilidad</td><td class="num">${fmtCop(s.mobility_allowance_amount)}</td><td>Adelantos de Nómina</td><td class="num">${fmtCop(s.payroll_advances_amount)}</td></tr>
                    <tr><td>Bono Exceso &gt;24h / Otros Dev.</td><td class="num">${fmtCop(Number(s.overtime_excess_bonus_amount || 0) + Number(s.other_earnings_amount || 0))}</td><td>Faltantes de Inventario</td><td class="num">${fmtCop(s.inventory_shortage_deduction_amount)}</td></tr>
                    <tr><td>Bonos Salariales / No Sal.</td><td class="num">${fmtCop(Number(s.salary_bonuses_amount || 0) + Number(s.non_salaried_bonuses_amount || 0))}</td><td>Faltantes en Ruta</td><td class="num">${fmtCop(s.route_shortage_deduction_amount)}</td></tr>
                    <tr><td></td><td class="num"></td><td>Cobros RNC / PQRS</td><td class="num">${fmtCop(s.rnc_deduction_amount)}</td></tr>
                    <tr><td></td><td class="num"></td><td>Otros Descuentos / Canastillas</td><td class="num">${fmtCop(Number(s.ordinary_deductions_amount || 0) + Number(s.crates_deduction_amount || 0))}</td></tr>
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
        <p>Yo, <strong>${escapeHtml(collaborator.contact_name)}</strong>, identificado(a) con documento <strong>${escapeHtml(collaborator.document_id || 'Sin registrar')}</strong>, declaro haber recibido de <strong>${escapeHtml(company.name)}</strong> la suma de <strong>${fmtCop(loan.principal_cop)}</strong> por concepto de préstamo de nómina (Total con financiación: <strong>${fmtCop(loan.total_payable_cop)}</strong> en <strong>${escapeHtml(loan.installments_count)}</strong> cuotas) y autorizo expresamente su descuento quincenal conforme al Art. 149 del CST, así como el cruce contra mi liquidación definitiva en caso de retiro.</p>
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
 * 4. Consentimiento Informado Biometría Ley 1581/2012 (2 Niveles)
 */
export function buildBiometricConsent1581PrintHtml(
    company: CompanyLetterhead,
    collaborator: { contact_name: string; document_id?: string | null; document_type?: string | null },
    dateStr: string,
    origin = ''
): string {
    const body = `
        ${buildLetterheadHtml(company, 'AUTORIZACIÓN BIOMÉTRICA LEY 1581 DE 2012', `Fecha: ${escapeHtml(dateStr)}`)}
        <p>Yo, <strong>${escapeHtml(collaborator.contact_name)}</strong> (${escapeHtml(collaborator.document_type || 'CC')} <strong>${escapeHtml(collaborator.document_id || 'Sin registrar')}</strong>), en calidad de titular de datos personales sensibles (Art. 5 y 6 Ley 1581 de 2012), otorgo autorización previa, expresa e informada a <strong>${escapeHtml(company.name)}</strong> (NIT ${escapeHtml(company.nit)}) conforme a los siguientes dos niveles:</p>
        <div style="border:1px solid #CBD5E1;border-radius:8px;padding:10px 12px;margin:10px 0;background:#F8FAFC;">
            <div style="font-weight:800;color:#0F172A;margin-bottom:4px;">NIVEL 1 — USO LABORAL INTERNO (Asistencia, Expediente TH y Carnet Corporativo)</div>
            <p style="margin:0;">Autorizo recolectar, almacenar y tratar mi plantilla biométrica facial y fotografía de enrolamiento exclusivamente para control de asistencia, gestión de turnos, expediente privado en Talento Humano y emisión de mi carnet físico de identificación.</p>
        </div>
        <div style="border:1px solid #CBD5E1;border-radius:8px;padding:10px 12px;margin:10px 0;background:#FFFFFF;">
            <div style="font-weight:800;color:#0F172A;margin-bottom:4px;">NIVEL 2 — PANTALLAS COMPARTIDAS (Opcional)</div>
            <p style="margin:0 0 8px 0;">¿Autoriza mostrar su fotografía en pantallas compartidas de planta, kiosco de marcación o carteleras de cumpleaños? (Si marca NO, se mostrará únicamente su avatar ilustrado FruFresco).</p>
            <div style="display:flex;gap:24px;font-weight:800;color:#0F172A;">
                <span>[ &nbsp; ] SÍ autorizo uso en pantallas compartidas</span>
                <span>[ &nbsp; ] NO autorizo (usar avatar ilustrado)</span>
            </div>
        </div>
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
        <p>Se deja constancia de verificación de paz y salvo para <strong>${escapeHtml(collaborator.contact_name)}</strong> (Doc. <strong>${escapeHtml(collaborator.document_id || '—')}</strong>). Motivo: ${escapeHtml(collaborator.termination_reason ? formatTerminationCauseLabel(collaborator.termination_reason) : 'Retiro definitivo')}.</p>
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

export interface CollaboratorBadgePrintData {
    contact_name: string;
    document_type?: string | null;
    document_id?: string | null;
    role?: string | null;
    site?: string | null;
    blood_type?: string | null;
    eps_name?: string | null;
    arl_name?: string | null;
    emergency_contact_name?: string | null;
    emergency_contact_phone?: string | null;
    qr_token?: string | null;
    portrait_url?: string | null;
    has_real_photo?: boolean;
}

export interface BadgeQrSvgPair {
    qrSvgFront: string;
    qrSvgBack: string;
}

const ALLOWED_SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'polygon']);
const ALLOWED_SVG_ATTRS = new Set([
    'xmlns', 'viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width',
    'd', 'x', 'y', 'rx', 'ry', 'cx', 'cy', 'r', 'points', 'transform',
    'opacity', 'shape-rendering', 'role', 'aria-label', 'class',
]);

export function sanitizeBadgeSvgMarkup(svg: string): string {
    const trimmed = String(svg || '').trim();
    if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) return '';
    if (/<(script|foreignObject|iframe|object|embed|use|animate|set)\b/i.test(trimmed) || /\son[a-z]+\s*=/i.test(trimmed) || /javascript:|data:text\/html/i.test(trimmed)) {
        return '';
    }
    const openTags = trimmed.match(/<([a-zA-Z0-9:-]+)([^>]*)>/g) || [];
    for (const tag of openTags) {
        const m = tag.match(/^<([a-zA-Z0-9:-]+)([^>]*)>$/);
        if (!m) return '';
        const name = m[1].toLowerCase();
        if (!ALLOWED_SVG_TAGS.has(name)) return '';
        const attrText = m[2].replace(/\/$/, '').trim();
        if (!attrText) continue;
        const cleaned = attrText.replace(/([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*(?:"[^"]*"|'[^']*')/g, (_full, attrName: string) => {
            return ALLOWED_SVG_ATTRS.has(attrName.toLowerCase()) ? '' : '__INVALID__';
        }).trim();
        if (cleaned.length > 0) return '';
    }
    const closeTags = trimmed.match(/<\/([a-zA-Z0-9:-]+)\s*>/g) || [];
    for (const ctag of closeTags) {
        const name = ctag.replace(/^<\/|>$/g, '').trim().toLowerCase();
        if (!ALLOWED_SVG_TAGS.has(name)) return '';
    }
    return trimmed;
}

function buildCr80CardMarkup(
    company: CompanyLetterhead,
    collaborator: CollaboratorBadgePrintData,
    qrSvgs: BadgeQrSvgPair,
    isBatch: boolean
): string {
    const frontQr = sanitizeBadgeSvgMarkup(qrSvgs.qrSvgFront);
    const backQr = sanitizeBadgeSvgMarkup(qrSvgs.qrSvgBack);
    const safePortraitUrl = isSafePrintUrl(collaborator.portrait_url) ? collaborator.portrait_url : null;
    const safeLogoUrl = isSafePrintUrl(company.logoUrl) ? company.logoUrl : '/logo.png';
    const hasRealPhoto = collaborator.has_real_photo !== undefined
        ? collaborator.has_real_photo && Boolean(safePortraitUrl)
        : Boolean(safePortraitUrl && !safePortraitUrl.startsWith('/avatars/'));
    const portraitBoxHtml = hasRealPhoto && safePortraitUrl
        ? `<img src="${escapeHtml(safePortraitUrl)}" alt="${escapeHtml(collaborator.contact_name)}" style="width:100%;height:100%;object-fit:cover;" />`
        : `<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:2mm;background:#F8FAFC;color:#64748B;font-size:6pt;font-weight:800;line-height:1.25;">FOTO<br/>PENDIENTE</div>`;
    const docLabel = `${collaborator.document_type || 'CC'} ${collaborator.document_id || '—'}`;
    const rhLabel = collaborator.blood_type || 'Sin registrar';
    const siteLabel = collaborator.site || 'Planta Principal';
    const epsLabel = collaborator.eps_name || 'No registrada';
    const arlLabel = collaborator.arl_name || 'No registrada';
    const hasEmerg = Boolean(collaborator.emergency_contact_name || collaborator.emergency_contact_phone);
    const emergName = hasEmerg ? (collaborator.emergency_contact_name || 'Familiar registrado') : 'No registrado';
    const emergPhone = hasEmerg ? (collaborator.emergency_contact_phone || '') : '';
    const cardBorder = isBatch ? 'border:0.35mm dashed #94A3B8;' : 'border:none;';
    const cardBreak = isBatch ? '' : 'page-break-after:always;';

    const frontFace = `
        <div style="width:54mm;height:85.6mm;${cardBorder}${cardBreak}position:relative;overflow:hidden;background:#FFFFFF;display:flex;flex-direction:column;border-radius:2.5mm;">
            <div style="height:27.5mm;background:#FFFFFF;border-top:0.8mm solid #022C22;display:flex;align-items:flex-start;justify-content:center;padding-top:2mm;">
                <img src="${escapeHtml(safeLogoUrl)}" alt="FruFresco" style="height:12.5mm;width:auto;object-fit:contain;" />
            </div>
            <div style="flex:1;background:#022C22;border-top:0.45mm solid #C9A962;padding:0 3mm 2.8mm;display:flex;flex-direction:column;justify-content:space-between;">
                <div style="display:flex;flex-direction:column;align-items:center;">
                    <div style="margin-top:-11.5mm;width:22mm;height:25.5mm;border-radius:2.8mm;padding:0.7mm;background:#FFFFFF;border:0.35mm solid #C9A962;box-shadow:0 2mm 4mm rgba(2,44,34,0.35);">
                        <div style="width:100%;height:100%;border-radius:2mm;overflow:hidden;background:#F8FAFC;">${portraitBoxHtml}</div>
                    </div>
                    <div style="font-size:8.8pt;font-weight:800;color:#FFFFFF;text-align:center;line-height:1.15;margin-top:2mm;max-height:7.5mm;overflow:hidden;">${escapeHtml(collaborator.contact_name)}</div>
                    <div style="margin-top:1mm;color:#E2C882;font-size:5.8pt;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;text-align:center;">${escapeHtml(collaborator.role || 'COLABORADOR')}</div>
                    <div style="width:6mm;height:0.25mm;background:#C9A962;opacity:0.6;margin-top:1.2mm;"></div>
                </div>
                <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:2mm;border-top:0.25mm solid rgba(201,169,98,0.3);padding-top:1.8mm;">
                    <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:0.9mm;">
                        <div style="font-size:4.6pt;font-weight:700;letter-spacing:0.1em;color:#86EFAC;">DOCUMENTO</div>
                        <div style="font-size:6.6pt;font-weight:800;color:#FFFFFF;font-variant-numeric:tabular-nums;">${escapeHtml(docLabel)}</div>
                        <div style="display:inline-flex;align-items:center;gap:1mm;font-size:6.4pt;font-weight:800;color:#FFFFFF;">
                            <span style="width:1.4mm;height:1.4mm;border-radius:999px;background:#F87171;display:inline-block;"></span>
                            <span>RH ${escapeHtml(rhLabel)}</span>
                        </div>
                        <div style="font-size:5.5pt;font-weight:600;color:#CBD5E1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(siteLabel)}</div>
                    </div>
                    <div style="width:21.5mm;height:21.5mm;padding:1.75mm;background:#FFFFFF;border:0.25mm solid rgba(201,169,98,0.55);border-radius:1.6mm;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                        <div class="cr80-qr-box" style="width:18mm;height:18mm;display:flex;align-items:center;justify-content:center;">${frontQr}</div>
                    </div>
                </div>
            </div>
        </div>
    `;

    const backFace = `
        <div style="width:54mm;height:85.6mm;${cardBorder}position:relative;overflow:hidden;background:#FFFFFF;display:flex;flex-direction:column;justify-content:space-between;border-radius:2.5mm;">
            <div style="background:#022C22;border-bottom:0.45mm solid #C9A962;padding:2.4mm 3mm;text-align:center;font-size:6pt;font-weight:800;letter-spacing:0.14em;color:#FFFFFF;">SEGURIDAD INDUSTRIAL</div>
            <div style="flex:1;padding:2.2mm 3mm;display:flex;flex-direction:column;justify-content:space-between;">
                <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:0.25mm solid #E2E8F0;padding-bottom:1.5mm;">
                    <div>
                        <div style="font-size:4.8pt;font-weight:700;letter-spacing:0.08em;color:#64748B;">GRUPO SANGUÍNEO</div>
                        <div style="font-size:11.5pt;font-weight:900;color:#B91C1C;line-height:1.05;">${escapeHtml(rhLabel)}</div>
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:4.8pt;font-weight:700;letter-spacing:0.08em;color:#64748B;">DOCUMENTO</div>
                        <div style="font-size:6.4pt;font-weight:800;color:#0F172A;">${escapeHtml(docLabel)}</div>
                    </div>
                </div>
                <div style="display:flex;flex-direction:column;gap:1mm;font-size:6pt;color:#0F172A;">
                    <div><span style="font-size:5pt;font-weight:700;color:#64748B;">EPS · </span><strong>${escapeHtml(epsLabel)}</strong></div>
                    <div><span style="font-size:5pt;font-weight:700;color:#64748B;">ARL · </span><strong>${escapeHtml(arlLabel)}</strong></div>
                    <div style="border-top:0.25mm solid #E2E8F0;padding-top:1mm;">
                        <div style="font-size:4.8pt;font-weight:800;letter-spacing:0.08em;color:#64748B;">CONTACTO DE EMERGENCIA</div>
                        <div style="font-weight:800;color:${hasEmerg ? '#0F172A' : '#64748B'};">${escapeHtml(emergName)}</div>
                        ${emergPhone ? `<div style="font-weight:800;color:#065F46;">${escapeHtml(emergPhone)}</div>` : ''}
                    </div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:center;gap:1mm;">
                    <div style="width:27mm;height:27mm;padding:1.5mm;background:#FFFFFF;border:0.25mm solid #CBD5E1;border-radius:1.6mm;display:flex;align-items:center;justify-content:center;">
                        <div class="cr80-qr-box" style="width:24mm;height:24mm;display:flex;align-items:center;justify-content:center;">${backQr}</div>
                    </div>
                    <div style="font-size:4.6pt;font-weight:700;letter-spacing:0.12em;color:#64748B;">ESCANEAR PARA VALIDACIÓN</div>
                </div>
            </div>
            <div style="background:#022C22;border-top:0.35mm solid #C9A962;padding:1.8mm 2.5mm;text-align:center;line-height:1.25;">
                <div style="font-size:4.8pt;color:#E2E8F0;">Documento personal e intransferible · ${escapeHtml(company.name)}</div>
                <div style="font-size:5pt;font-weight:700;color:#E2C882;">Devolver a Talento Humano (${escapeHtml(company.phone)})</div>
            </div>
        </div>
    `;

    if (isBatch) {
        return `<div style="display:inline-flex;gap:4mm;align-items:flex-start;margin:2mm;break-inside:avoid;">${frontFace}${backFace}</div>`;
    }
    return `${frontFace}${backFace}`;
}

/**
 * 6. Carnet Vertical CR80 (54mm × 85.6mm) Doble Cara con Doble QR
 */
export function buildCollaboratorBadgePrintHtml(
    company: CompanyLetterhead,
    collaborator: CollaboratorBadgePrintData,
    qrSvgs: BadgeQrSvgPair,
    origin = ''
): string {
    const body = buildCr80CardMarkup(company, collaborator, qrSvgs, false);
    return buildGoldenPrintShell(
        `Carnet ${collaborator.contact_name}`,
        body,
        origin,
        'size: 54mm 85.6mm; margin: 0;'
    );
}

/**
 * 6b. Impresión por Lote de Carnets Verticales CR80 en Hoja Carta
 */
export function buildCollaboratorBadgesBatchPrintHtml(
    company: CompanyLetterhead,
    items: Array<{ collaborator: CollaboratorBadgePrintData; qrSvgs: BadgeQrSvgPair }>,
    origin = ''
): string {
    const cards = items
        .map((item) => buildCr80CardMarkup(company, item.collaborator, item.qrSvgs, true))
        .join('');
    const body = `<div style="display:flex;flex-wrap:wrap;justify-content:flex-start;gap:2mm;">${cards}</div>`;
    return buildGoldenPrintShell(
        `Carnets Planta (${items.length})`,
        body,
        origin,
        'size: letter portrait; margin: 8mm;'
    );
}

/**
 * 7. Constancia / Resolución de Vacaciones (hr_documents.doc_type = 'vacation_notice')
 */
export function buildVacationNoticePrintHtml(
    company: CompanyLetterhead,
    collaborator: { contact_name: string; document_id?: string | null; document_type?: string | null; base_salary?: number | null },
    entry: {
        entry_type: string;
        start_date?: string | null;
        end_date?: string | null;
        business_days: number;
        calendar_days?: number | null;
        amount_cop: number;
        status: string;
        notes?: string | null;
    },
    balanceAfterDays: number,
    origin = ''
): string {
    const isComp = entry.entry_type === 'compensated';
    const typeLabel = isComp
        ? 'COMPENSACIÓN EN DINERO (ART. 189 CST)'
        : entry.entry_type === 'taken'
            ? 'DISFRUTE DE VACACIONES (ART. 186-192 CST)'
            : entry.entry_type === 'termination_payout'
                ? 'PAGO EN LIQUIDACIÓN DEFINITIVA'
                : 'MOVIMIENTO DE SALDO DE VACACIONES';

    const body = `
        ${buildLetterheadHtml(company, 'CONSTANCIA / RESOLUCIÓN DE VACACIONES', typeLabel)}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:10px;margin-bottom:12px;">
            <div><strong>Colaborador:</strong> ${escapeHtml(collaborator.contact_name)}</div>
            <div><strong>Documento:</strong> ${escapeHtml(collaborator.document_type || 'CC')} ${escapeHtml(collaborator.document_id || '—')}</div>
            <div><strong>Salario Base Mensual:</strong> ${fmtCop(collaborator.base_salary || 0)}</div>
            <div><strong>Estado:</strong> ${escapeHtml(formatHrStatusLabel(entry.status))}</div>
        </div>
        <table>
            <thead>
                <tr>
                    <th>Concepto</th>
                    <th>Periodo</th>
                    <th class="num">Días Hábiles</th>
                    <th class="num">Días Calendario</th>
                    <th class="num">Valor Liquidado</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>${escapeHtml(typeLabel)}</td>
                    <td>${entry.start_date && entry.end_date ? `${escapeHtml(entry.start_date)} al ${escapeHtml(entry.end_date)}` : 'Compensación / Ajuste'}</td>
                    <td class="num">${escapeHtml(entry.business_days)}</td>
                    <td class="num">${entry.calendar_days !== null && entry.calendar_days !== undefined ? escapeHtml(entry.calendar_days) : '—'}</td>
                    <td class="num"><strong>${fmtCop(entry.amount_cop)}</strong></td>
                </tr>
            </tbody>
        </table>
        <div style="margin-top:10px;padding:9px 12px;background:#ECFDF5;border:1px solid #A7F3D0;border-radius:6px;font-size:11px;display:flex;justify-content:space-between;">
            <span><strong>Saldo Resultante en Libro de Vacaciones:</strong></span>
            <span><strong>${escapeHtml(Number(balanceAfterDays || 0).toFixed(2))} días hábiles</strong></span>
        </div>
        ${entry.notes ? `<p style="margin-top:10px;color:#334155;"><strong>Observaciones:</strong> ${escapeHtml(entry.notes)}</p>` : ''}
        <p style="margin-top:10px;font-size:10px;color:#475569;">Nota Legal: Las vacaciones se liquidan sobre salario básico ordinario sin auxilio de transporte conforme al Art. 192 del Código Sustantivo del Trabajo.</p>
        <div class="sign-grid">
            <div class="sign-box">Jefe de Talento Humano • ${escapeHtml(company.name)}</div>
            <div class="sign-box">Recibí Conforme • ${escapeHtml(collaborator.contact_name)} (${escapeHtml(collaborator.document_id || '')})</div>
        </div>
    `;
    return buildGoldenPrintShell(`Constancia Vacaciones ${collaborator.contact_name}`, body, origin);
}

/**
 * 8. Liquidación Definitiva de Contrato & Desprendible de Prima/Cesantías (doc_type = 'final_settlement')
 */
export function buildFinalSettlementPrintHtml(
    company: CompanyLetterhead,
    collaborator: {
        contact_name: string;
        document_id?: string | null;
        document_type?: string | null;
        contract_type?: string | null;
        hire_date?: string | null;
        cost_center?: string | null;
    },
    settlement: {
        settlement_type: string;
        period_start: string;
        period_end: string;
        worked_days: number;
        base_salary_cop: number;
        variable_avg_cop: number;
        transport_allowance_cop: number;
        prestacional_base_cop: number;
        pending_salary_cop: number;
        cesantias_cop: number;
        cesantias_interest_cop: number;
        prima_cop: number;
        vacation_cop: number;
        vacation_days_settled: number;
        indemnity_cop: number;
        termination_cause?: string | null;
        gross_total_cop: number;
        deductions_loans_cop: number;
        deductions_store_web_cop: number;
        deductions_segundas_cop: number;
        deductions_rnc_cop: number;
        deductions_crates_cop: number;
        deductions_statutory_cop: number;
        deductions_other_cop: number;
        deductions_total_cop: number;
        net_payable_cop: number;
        status: string;
        void_reason?: string | null;
    },
    origin = ''
): string {
    const titleMap: Record<string, string> = {
        final_termination: 'LIQUIDACIÓN DEFINITIVA DE CONTRATO',
        prima_s1: 'DESPRENDIBLE PRIMA DE SERVICIOS (SEMESTRE 1)',
        prima_s2: 'DESPRENDIBLE PRIMA DE SERVICIOS (SEMESTRE 2)',
        cesantias_annual: 'CONSOLIDADO ANUAL DE CESANTÍAS',
        cesantias_interest: 'PAGO DE INTERESES SOBRE CESANTÍAS (12%)',
    };
    const docTitle = titleMap[settlement.settlement_type] || 'LIQUIDACIÓN DE PRESTACIONES SOCIALES';

    const body = `
        ${buildLetterheadHtml(company, docTitle, `${settlement.period_start} al ${settlement.period_end} • Estado: ${formatHrStatusLabel(settlement.status)}`)}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:10px;margin-bottom:10px;">
            <div><strong>Colaborador:</strong> ${escapeHtml(collaborator.contact_name)}</div>
            <div><strong>Documento:</strong> ${escapeHtml(collaborator.document_type || 'CC')} ${escapeHtml(collaborator.document_id || '—')}</div>
            <div><strong>Contrato:</strong> ${escapeHtml(formatContractTypeLabel(collaborator.contract_type))}</div>
            <div><strong>Centro de Costo:</strong> ${escapeHtml(collaborator.cost_center || 'OPERACIONES')}</div>
            <div><strong>Días Base Liquidados:</strong> ${escapeHtml(settlement.worked_days)}</div>
            <div><strong>Causa Terminación:</strong> ${escapeHtml(formatTerminationCauseLabel(settlement.termination_cause))}</div>
            <div><strong>Salario Base:</strong> ${fmtCop(settlement.base_salary_cop)} • <strong>Var. Prom.:</strong> ${fmtCop(settlement.variable_avg_cop)}</div>
            <div><strong>Aux. Transp.:</strong> ${fmtCop(settlement.transport_allowance_cop)} • <strong>Base Prestacional:</strong> ${fmtCop(settlement.prestacional_base_cop)}</div>
        </div>
        <table>
            <thead>
                <tr><th>Concepto Devengado / Prestación</th><th>Fórmula CST</th><th class="num">Valor COP</th></tr>
            </thead>
            <tbody>
                <tr><td>Salario / Apoyo Pendiente</td><td>Proporcional días pendientes</td><td class="num">${fmtCop(settlement.pending_salary_cop)}</td></tr>
                <tr><td>Cesantías</td><td>(Base Prestacional × Días) / 360</td><td class="num">${fmtCop(settlement.cesantias_cop)}</td></tr>
                <tr><td>Intereses sobre Cesantías (12%)</td><td>(Cesantías × Días × 0.12) / 360</td><td class="num">${fmtCop(settlement.cesantias_interest_cop)}</td></tr>
                <tr><td>Prima de Servicios</td><td>(Base Prestacional × Días Sem.) / 360</td><td class="num">${fmtCop(settlement.prima_cop)}</td></tr>
                <tr><td>Vacaciones (${escapeHtml(settlement.vacation_days_settled)} días)</td><td>(Salario Base × Días) / 30 (Art. 192 CST)</td><td class="num">${fmtCop(settlement.vacation_cop)}</td></tr>
                <tr><td>Indemnización Art. 64 CST</td><td>Según salario (&lt;/&ge; 10 SMLV) y antigüedad</td><td class="num">${fmtCop(settlement.indemnity_cop)}</td></tr>
                <tr style="background:#ECFDF5;font-weight:900;"><td colspan="2">TOTAL DEVENGADO BRUTO</td><td class="num">${fmtCop(settlement.gross_total_cop)}</td></tr>
            </tbody>
        </table>
        <table>
            <thead>
                <tr><th>Cruce de Deducciones y Obligaciones</th><th class="num">Valor COP</th></tr>
            </thead>
            <tbody>
                <tr><td>Préstamos de Nómina</td><td class="num">${fmtCop(settlement.deductions_loans_cop)}</td></tr>
                <tr><td>Tienda Colaboradores</td><td class="num">${fmtCop(settlement.deductions_store_web_cop)}</td></tr>
                <tr><td>Tienda Interna Segundas</td><td class="num">${fmtCop(settlement.deductions_segundas_cop)}</td></tr>
                <tr><td>Cobros RNC / PQRS</td><td class="num">${fmtCop(settlement.deductions_rnc_cop)}</td></tr>
                <tr><td>Canastillas / Otros Activos</td><td class="num">${fmtCop(settlement.deductions_crates_cop)}</td></tr>
                <tr><td>Retenciones Legales (Salud/Pensión/FSP)</td><td class="num">${fmtCop(settlement.deductions_statutory_cop)}</td></tr>
                <tr><td>Adelantos, Faltantes y Otros Descuentos Autorizados</td><td class="num">${fmtCop(settlement.deductions_other_cop)}</td></tr>
                <tr style="background:#FEF2F2;font-weight:900;"><td>TOTAL DEDUCCIONES</td><td class="num">${fmtCop(settlement.deductions_total_cop)}</td></tr>
            </tbody>
        </table>
        <div style="margin-top:10px;padding:10px 14px;background:#0F172A;color:#FFFFFF;border-radius:6px;display:flex;justify-content:space-between;font-size:13px;font-weight:900;">
            <span>NETO A PAGAR</span><span>${fmtCop(settlement.net_payable_cop)}</span>
        </div>
        ${settlement.void_reason ? `<p style="margin-top:8px;color:#DC2626;font-weight:700;">DOCUMENTO ANULADO: ${escapeHtml(settlement.void_reason)}</p>` : ''}
        <div class="sign-grid">
            <div class="sign-box">Firma Empleador • ${escapeHtml(company.name)}</div>
            <div class="sign-box">Recibí Conforme • ${escapeHtml(collaborator.contact_name)} (${escapeHtml(collaborator.document_id || '')})</div>
        </div>
    `;
    return buildGoldenPrintShell(`${docTitle} - ${collaborator.contact_name}`, body, origin);
}
