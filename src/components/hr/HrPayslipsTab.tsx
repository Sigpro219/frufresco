'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FileText, Printer, Lock, RefreshCw, Plus, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildPayslipPrintHtml, openGoldenPrintWindow, type CompanyLetterhead } from '@/lib/hr/hrGoldenPrint';
import { getMonthLastDay } from '@/lib/hr/settlementEngine';
import { formatPeriodStatusLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import HrBankWoPanel from './HrBankWoPanel';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface PeriodRow {
    id: string;
    period_start: string;
    period_end: string;
    half_label: '1Q' | '2Q';
    status: 'draft' | 'closed' | 'reopened' | 'voided';
}

interface Props {
    hrRole?: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString('es-CO');

export default function HrPayslipsTab({ hrRole = 'manager', onNotify }: Props) {
    const canClose = hrRole === 'admin' || hrRole === 'manager';
    const canReadSensitivePayroll = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'auditor';
    const canGenerate = hrRole === 'admin' || hrRole === 'manager';

    const today = getBogotaDateString();
    const ym = today.slice(0, 7);
    const dayNum = Number(today.slice(8, 10));

    const [periods, setPeriods] = useState<PeriodRow[]>([]);
    const [activePeriodId, setActivePeriodId] = useState<string>('');
    const [payslips, setPayslips] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [generating, setGenerating] = useState(false);
    const [closing, setClosing] = useState(false);
    const [blockers, setBlockers] = useState<Array<{ collaborator: string; reason: string }>>([]);
    const [company, setCompany] = useState<CompanyLetterhead>({
        name: 'INVESTMENTS CORTES SAS',
        nit: '901393217-5',
        phone: '313 398 9069',
    });

    const [halfLabel, setHalfLabel] = useState<'1Q' | '2Q'>(dayNum <= 15 ? '1Q' : '2Q');
    const [periodStart, setPeriodStart] = useState(dayNum <= 15 ? `${ym}-01` : `${ym}-16`);
    const [periodEnd, setPeriodEnd] = useState(dayNum <= 15 ? `${ym}-15` : getMonthLastDay(ym));

    const slipSort = useTriStateSort(payslips, {
        name: (s) => s.collaborator_name,
        days: (s) => Number(s.days_worked || 0),
        base: (s) => Number(s.salary_period || 0),
        extras: (s) => Number(s.overtime_ordinary_amount || 0) + Number(s.surcharges_amount || 0),
        ugpp: (s) => Number(s.ugpp_non_salaried_pct || 0),
        net: (s) => Number(s.net_pay || 0),
    });

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadData = useCallback(async (pid?: string) => {
        if (!canReadSensitivePayroll) {
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [res, setRes] = await Promise.all([
                fetch(`/api/hr/payslips${pid ? `?periodId=${pid}` : ''}`, { headers }),
                fetch('/api/hr/settings', { headers }),
            ]);
            const [data, sData] = await Promise.all([res.json(), setRes.json()]);
            if (res.ok && data?.success) {
                setPeriods(data.periods || []);
                setPayslips(data.payslips || []);
                if (data.activePeriodId) setActivePeriodId(data.activePeriodId);
            }
            if (setRes.ok && sData?.success && Array.isArray(sData.settings)) {
                const m = new Map<string, string>(sData.settings.map((r: any) => [r.key, r.value]));
                setCompany({
                    name: m.get('hr_payroll_company_name') || 'INVESTMENTS CORTES SAS',
                    nit: m.get('hr_payroll_company_nit') || '901393217-5',
                    phone: m.get('hr_payroll_company_phone') || '313 398 9069',
                    address: m.get('hr_payroll_company_address') || '',
                    logoUrl: m.get('hr_payroll_company_logo_url') || '',
                });
            }
        } finally {
            setLoading(false);
        }
    }, [canReadSensitivePayroll]);

    useEffect(() => {
        void loadData();
    }, [loadData]);

    const handleGenerate = async () => {
        setGenerating(true);
        setBlockers([]);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/payslips', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ periodStart, periodEnd, halfLabel }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify(data.error || 'Error generando nómina.', 'error');
                return;
            }
            onNotify('Borrador quincenal calculado correctamente.', 'success');
            if (data.period?.id) {
                setActivePeriodId(data.period.id);
                setPayslips(data.payslips || []);
            }
            void loadData(data.period?.id);
        } finally {
            setGenerating(false);
        }
    };

    const handleClosePeriod = async (confirmOddOnlyOrdinary = false) => {
        if (!activePeriodId || closing) return;
        setClosing(true);
        setBlockers([]);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/payslips', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'close_period', periodId: activePeriodId, confirmOddOnlyOrdinary }),
            });
            const data = await res.json();
            if (res.status === 422 && Array.isArray(data?.blockers)) {
                setBlockers(data.blockers);
                onNotify('No se pudo cerrar la nómina: revisa los requisitos pendientes.', 'warning');
                return;
            }
            if (!res.ok) {
                onNotify(data.error || 'Error cerrando quincena.', 'error');
                return;
            }
            onNotify('Quincena cerrada y archivo contable listo para World Office.', 'success');
            void loadData(activePeriodId);
        } finally {
            setClosing(false);
        }
    };

    const handleInlineUpdate = async (payslipId: string, field: string, value: number | boolean) => {
        const token = await getToken();
        const res = await fetch('/api/hr/payslips', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ payslipId, [field]: value }),
        });
        const data = await res.json();
        if (res.ok && data.payslip) {
            setPayslips((prev) => prev.map((p) => (p.id === payslipId ? data.payslip : p)));
        } else {
            onNotify(data.error || 'Error actualizando desprendible.', 'error');
        }
    };

    const activePeriod = periods.find((p) => p.id === activePeriodId) || null;
    const isEditable = activePeriod && (activePeriod.status === 'draft' || activePeriod.status === 'reopened') && canGenerate;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.9rem 1rem', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <FileText size={18} color="#0D7A57" />
                    <select
                        value={activePeriodId}
                        onChange={(e) => { setActivePeriodId(e.target.value); void loadData(e.target.value); }}
                        style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 800 }}
                    >
                        {periods.map((p) => (
                            <option key={p.id} value={p.id}>{p.half_label} ({p.period_start} a {p.period_end}) · {formatPeriodStatusLabel(p.status)}</option>
                        ))}
                    </select>
                    <button type="button" onClick={() => void loadData(activePeriodId)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76rem', fontWeight: 700 }}>
                        <RefreshCw size={13} /> Actualizar
                    </button>
                </div>

                {canGenerate && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <select
                            value={halfLabel}
                            onChange={(e) => {
                                const next = e.target.value as '1Q' | '2Q';
                                setHalfLabel(next);
                                const refYm = /^\d{4}-\d{2}/.test(periodStart) ? periodStart.slice(0, 7) : ym;
                                if (next === '1Q') {
                                    setPeriodStart(`${refYm}-01`);
                                    setPeriodEnd(`${refYm}-15`);
                                } else {
                                    setPeriodStart(`${refYm}-16`);
                                    setPeriodEnd(getMonthLastDay(refYm));
                                }
                            }}
                            style={{ padding: '6px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem', fontWeight: 700 }}
                        >
                            <option value="1Q">1Q</option>
                            <option value="2Q">2Q</option>
                        </select>
                        <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} style={{ padding: '6px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem' }} />
                        <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} style={{ padding: '6px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem' }} />
                        <button type="button" disabled={generating} onClick={() => void handleGenerate()} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}>
                            <Plus size={14} /> {generating ? 'Liquidando...' : 'Calcular Quincena'}
                        </button>
                        {canClose && activePeriod && (activePeriod.status === 'draft' || activePeriod.status === 'reopened') && (
                            <button type="button" disabled={closing} onClick={() => void handleClosePeriod(false)} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: closing ? '#475569' : '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: closing ? 'not-allowed' : 'pointer' }}>
                                <Lock size={14} /> {closing ? 'Cerrando...' : 'Cerrar Nómina'}
                            </button>
                        )}
                    </div>
                )}
            </div>

            {blockers.length > 0 && (
                <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #DC2626', borderRadius: '12px', padding: '0.85rem 1rem', color: '#991B1B', fontSize: '0.8rem' }}>
                    <div style={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', justifyContent: 'space-between' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><AlertTriangle size={16} /> Requisitos pendientes para cerrar la nómina</span>
                        {canClose && blockers.some((b) => b.collaborator === 'Asistencia') && blockers.every((b) => b.collaborator === 'Asistencia') && (
                            <button type="button" onClick={() => void handleClosePeriod(true)} style={{ backgroundColor: '#D97706', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '0.74rem', fontWeight: 800, cursor: 'pointer' }}>
                                Confirmar Cierre Solo-Ordinario
                            </button>
                        )}
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                        {blockers.map((b, i) => <li key={i}><strong>{b.collaborator}:</strong> {b.reason}</li>)}
                    </ul>
                </div>
            )}

            <HrBankWoPanel
                hrRole={hrRole}
                period={activePeriod}
                payslips={payslips}
                company={company}
                onReopened={() => void loadData(activePeriodId)}
                onNotify={onNotify}
            />

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.74rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={slipSort.sort} onToggle={slipSort.toggleSort} />
                            <HrSortableTh label="Días" sortKey="days" sort={slipSort.sort} onToggle={slipSort.toggleSort} align="right" />
                            <HrSortableTh label="Base Quinc." sortKey="base" sort={slipSort.sort} onToggle={slipSort.toggleSort} align="right" />
                            <HrSortableTh label="Extras / Rec." sortKey="extras" sort={slipSort.sort} onToggle={slipSort.toggleSort} align="right" />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.68rem', textAlign: 'right', padding: '8px 7px', borderBottom: '2px solid #CBD5E1', whiteSpace: 'nowrap' }}>Movil. / No Sal.</th>
                            <HrSortableTh label="UGPP 40%" sortKey="ugpp" sort={slipSort.sort} onToggle={slipSort.toggleSort} align="right" />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.68rem', textAlign: 'right', padding: '8px 7px', borderBottom: '2px solid #CBD5E1', whiteSpace: 'nowrap' }}>Salud/Pens/FSP</th>
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.68rem', textAlign: 'right', padding: '8px 7px', borderBottom: '2px solid #CBD5E1', whiteSpace: 'nowrap' }}>Otros descuentos</th>
                            <HrSortableTh label="Neto Pagar" sortKey="net" sort={slipSort.sort} onToggle={slipSort.toggleSort} align="right" />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.68rem', textAlign: 'left', padding: '8px 7px', borderBottom: '2px solid #CBD5E1', whiteSpace: 'nowrap' }}>Imprimir</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={10} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando desprendibles...</td></tr>
                        ) : !canReadSensitivePayroll ? (
                            <tr><td colSpan={10} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Acceso restringido: la lectura de desprendibles y montos de nómina requiere permiso de Jefe TH o Revisor.</td></tr>
                        ) : slipSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={10} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin desprendibles para este periodo.</td></tr>
                        ) : slipSort.sortedRows.map((s) => {
                            const ssEmp = Number(s.health_deduction || 0) + Number(s.pension_deduction || 0) + Number(s.fsp_deduction || 0);
                            const webStoreDed = Number(s.web_store_deduction_amount || 0);
                            const segDed = Number(s.segundas_deduction_amount || 0);
                            const rncDed = Number(s.rnc_deduction_amount || 0);
                            const loanDed = Number(s.loan_deductions_amount || 0);
                            const ordDed = Number(s.ordinary_deductions_amount || 0);
                            const crateDed = Number(s.crates_deduction_amount || 0);
                            const advDed = Number(s.payroll_advances_amount || 0);
                            const invShortDed = Number(s.inventory_shortage_deduction_amount || 0);
                            const routeShortDed = Number(s.route_shortage_deduction_amount || 0);
                            const otherDed = webStoreDed + segDed + rncDed + loanDed + ordDed + crateDed + advDed + invShortDed + routeShortDed;
                            const dedParts = [
                                webStoreDed > 0 ? `Mercado 1ª: $${fmt(webStoreDed)}` : '',
                                segDed > 0 ? `Mercado 2ª: $${fmt(segDed)}` : '',
                                loanDed > 0 ? `Préstamos: $${fmt(loanDed)}` : '',
                                advDed > 0 ? `Adelantos: $${fmt(advDed)}` : '',
                                invShortDed > 0 ? `Falt. Inv.: $${fmt(invShortDed)}` : '',
                                routeShortDed > 0 ? `Falt. Ruta: $${fmt(routeShortDed)}` : '',
                                rncDed > 0 ? `RNC: $${fmt(rncDed)}` : '',
                                crateDed > 0 ? `Canastillas: $${fmt(crateDed)}` : '',
                                ordDed > 0 ? `Otros: $${fmt(ordDed)}` : '',
                            ].filter(Boolean);
                            const ugppPct = Number(s.ugpp_non_salaried_pct || 0);
                            const isNegativeNet = Number(s.net_pay || 0) < 0;
                            return (
                                <tr key={s.id} style={{ backgroundColor: s.net_pay_violation || isNegativeNet ? '#FEF2F2' : '#FFFFFF' }}>
                                    <td style={{ padding: '7px 8px', fontWeight: 700, color: '#0F172A' }}>
                                        {s.collaborator_name}
                                        {isNegativeNet && <span style={{ display: 'block', fontSize: '0.66rem', color: '#991B1B', fontWeight: 800 }}>Descuentos superan el devengo</span>}
                                        {s.net_pay_violation && <span style={{ display: 'block', fontSize: '0.66rem', color: '#DC2626', fontWeight: 800 }}>Mínimo protegido: ${fmt(s.min_net_pay_protected_cop)}</span>}
                                    </td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                        {isEditable ? (
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                defaultValue={String(s.days_worked)}
                                                onBlur={(e) => {
                                                    const n = parseFloat(e.target.value.replace(',', '.'));
                                                    if (Number.isFinite(n) && n !== Number(s.days_worked)) {
                                                        void handleInlineUpdate(s.id, 'days_worked', Math.max(0, Math.min(15, n)));
                                                    }
                                                }}
                                                style={{ width: '48px', padding: '4px', borderRadius: '6px', border: '1px solid #CBD5E1', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                                            />
                                        ) : s.days_worked}
                                    </td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${fmt(s.salary_period)}</td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${fmt(Number(s.overtime_ordinary_amount || 0) + Number(s.surcharges_amount || 0))}</td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${fmt(Number(s.mobility_allowance_amount || 0) + Number(s.overtime_excess_bonus_amount || 0) + Number(s.non_salaried_bonuses_amount || 0))}</td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                        <span style={{ padding: '2px 7px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: ugppPct > 40 ? '#FEF3C7' : '#ECFDF5', color: ugppPct > 40 ? '#92400E' : '#065F46' }}>
                                            {ugppPct.toFixed(1)}%
                                        </span>
                                        {ugppPct > 40 && canClose && isEditable && (
                                            <button
                                                type="button"
                                                onClick={() => void handleInlineUpdate(s.id, 'ugpp_include_excess_in_ibc', !s.ugpp_include_excess_in_ibc)}
                                                style={{ marginLeft: '4px', fontSize: '0.64rem', padding: '1px 5px', borderRadius: '4px', border: '1px solid #D97706', backgroundColor: s.ugpp_include_excess_in_ibc ? '#D97706' : '#FFFFFF', color: s.ugpp_include_excess_in_ibc ? '#FFFFFF' : '#92400E', cursor: 'pointer', fontWeight: 700 }}
                                            >
                                                {s.ugpp_include_excess_in_ibc ? 'Incluido en base' : '¿Incluir en base?'}
                                            </button>
                                        )}
                                    </td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${fmt(ssEmp)}</td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} title={dedParts.join(' · ')}>
                                        ${fmt(otherDed)}
                                        {dedParts.length > 0 && (
                                            <span style={{ display: 'block', fontSize: '0.62rem', color: isNegativeNet ? '#7F1D1D' : '#475569', fontWeight: 600 }}>
                                                {dedParts.join(' · ')}
                                            </span>
                                        )}
                                    </td>
                                    <td style={{ padding: '7px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 900, color: s.net_pay_violation || isNegativeNet ? '#DC2626' : '#065F46' }}>${fmt(s.net_pay)}</td>
                                    <td style={{ padding: '7px 7px' }}>
                                        <button
                                            type="button"
                                            onClick={() => openGoldenPrintWindow(buildPayslipPrintHtml(company, `${activePeriod?.half_label || ''} (${activePeriod?.period_start || ''})`, [s], window.location.origin))}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: 'pointer', fontSize: '0.72rem', fontWeight: 700 }}
                                        >
                                            <Printer size={12} /> PDF
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
