'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Banknote, CheckCircle2, Plus, Printer } from 'lucide-react';
import { buildLoanReceiptPrintHtml, openGoldenPrintWindow, type CompanyLetterhead } from '@/lib/hr/hrGoldenPrint';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildLoanSchedule, type LoanInterestBasis } from '@/lib/hr/loanCalculator';
import { formatLoanBasisLabel, formatLoanStatusLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrLoansSubtab({ hrRole, onNotify }: Props) {
    const canCreate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const canManage = hrRole === 'admin' || hrRole === 'manager';

    const [loans, setLoans] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<Array<{ id: string; contact_name: string }>>([]);
    const [company, setCompany] = useState<CompanyLetterhead>({
        name: 'INVESTMENTS CORTES SAS',
        nit: '901393217-5',
        phone: '313 398 9069',
    });
    const [loading, setLoading] = useState(true);

    const [selCollab, setSelCollab] = useState('');
    const [principalStr, setPrincipalStr] = useState('1000000');
    const [rateStr, setRateStr] = useState('0');
    const [basis, setBasis] = useState<LoanInterestBasis>('monthly_flat');
    const [countStr, setCountStr] = useState('12');
    const [firstPeriod, setFirstPeriod] = useState(() => `${getBogotaDateString().slice(0, 7)}-01`);
    const [method, setMethod] = useState<'cash_box' | 'bank_transfer' | 'digital_wallet'>('bank_transfer');
    const [submitting, setSubmitting] = useState(false);
    const [approvingId, setApprovingId] = useState<string | null>(null);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [lRes, cRes, sRes] = await Promise.all([
                fetch('/api/hr/loans', { headers }),
                fetch('/api/hr/collaborators?includeRetired=false', { headers }),
                fetch('/api/hr/settings', { headers }),
            ]);
            const [lJson, cJson, sJson] = await Promise.all([lRes.json(), cRes.json(), sRes.json()]);
            if (lJson.success) setLoans(lJson.loans || []);
            if (cJson.success) setCollabs(cJson.collaborators || []);
            if (sJson?.success && Array.isArray(sJson.settings)) {
                const m = new Map<string, string>(sJson.settings.map((r: any) => [r.key, String(r.value || '')]));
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
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const loanSort = useTriStateSort(loans, {
        name: (r) => r.collaborators?.contact_name || r.collaborator_id,
        principal: (r) => Number(r.principal_cop || 0),
        total: (r) => Number(r.total_payable_cop || 0),
        balance: (r) => Number(r.remaining_balance_cop || 0),
        count: (r) => Number(r.installments_count || 0),
        status: (r) => r.status,
    });

    const preview = useMemo(() => buildLoanSchedule({
        principalCop: parseFloat(principalStr.replace(',', '.')) || 0,
        interestRatePct: parseFloat(rateStr.replace(',', '.')) || 0,
        interestBasis: basis,
        installmentsCount: Math.max(1, Math.min(60, Math.round(parseFloat(countStr) || 1))),
        firstPeriodStart: firstPeriod,
    }), [principalStr, rateStr, basis, countStr, firstPeriod]);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return;
        if (!selCollab || preview.principalCop <= 0) {
            onNotify('Selecciona colaborador y monto válido.', 'warning');
            return;
        }
        setSubmitting(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/loans', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    collaborator_id: selCollab,
                    principal_cop: preview.principalCop,
                    interest_rate_pct: parseFloat(rateStr.replace(',', '.')) || 0,
                    interest_basis: basis,
                    installments_count: preview.installments.length,
                    disbursement_date: getBogotaDateString(),
                    disbursement_method: method,
                    first_period_start: firstPeriod,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify(data.error || 'Error creando préstamo.', 'error');
                return;
            }
            onNotify('Préstamo radicado (pendiente aprobación Jefe TH).', 'success');
            void loadAll();
        } finally {
            setSubmitting(false);
        }
    };

    const handleApprove = async (loanId: string) => {
        if (approvingId) return;
        setApprovingId(loanId);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/loans', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'approve_disburse', loan_id: loanId }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                onNotify(data.error || 'Error aprobando préstamo.', 'error');
                return;
            }
            onNotify('Préstamo aprobado y activado para descuento en nómina.', 'success');
            void loadAll();
        } finally {
            setApprovingId(null);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {canCreate && (
                <form onSubmit={handleCreate} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Banknote size={16} color="#0D7A57" /> Radicar Crédito / Adelanto de Nómina (1 a 60 cuotas)
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Colaborador</label>
                            <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                <option value="">Colaborador...</option>
                                {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                            </select>
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Capital (COP)</label>
                            <input type="text" inputMode="decimal" value={principalStr} onChange={(e) => setPrincipalStr(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="Ej. 1000000" style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Tasa de interés (%)</label>
                            <input type="text" inputMode="decimal" value={rateStr} onChange={(e) => setRateStr(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="Ej. 0" style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Modalidad de interés</label>
                            <select value={basis} onChange={(e) => setBasis(e.target.value as LoanInterestBasis)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                <option value="monthly_flat">Interés mensual fijo</option>
                                <option value="fortnightly_flat">Interés quincenal fijo</option>
                                <option value="total_flat">Interés único fijo</option>
                                <option value="none">Sin interés (0%)</option>
                            </select>
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Cuotas (1 a 60)</label>
                            <input type="text" inputMode="decimal" value={countStr} onChange={(e) => setCountStr(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Ej. 12" style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Inicio primer descuento</label>
                            <input type="date" value={firstPeriod} onChange={(e) => setFirstPeriod(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Medio de entrega</label>
                            <select value={method} onChange={(e) => setMethod(e.target.value as any)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                <option value="bank_transfer">Transferencia</option>
                                <option value="cash_box">Caja Menor</option>
                                <option value="digital_wallet">Billetera</option>
                            </select>
                        </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', backgroundColor: '#F8FAFC', padding: '8px 12px', borderRadius: '8px', fontSize: '0.78rem' }}>
                        <span>
                            Total a pagar: <strong>${preview.totalPayableCop.toLocaleString('es-CO')}</strong> • Interés: <strong>${preview.totalInterestCop.toLocaleString('es-CO')}</strong> • Cuota aprox: <strong>${(preview.installments[0]?.totalInstallmentCop || 0).toLocaleString('es-CO')}</strong>
                        </span>
                        <button type="submit" disabled={submitting} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: submitting ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: submitting ? 'not-allowed' : 'pointer' }}>
                            <Plus size={14} /> {submitting ? 'Radicando...' : 'Radicar Préstamo'}
                        </button>
                    </div>
                </form>
            )}

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <HrSortableTh label="Capital" sortKey="principal" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Total Pagar" sortKey="total" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Saldo Vivo" sortKey="balance" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Cuotas" sortKey="count" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <HrSortableTh label="Estado" sortKey="status" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acción</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando préstamos...</td></tr>
                        ) : loanSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin créditos registrados.</td></tr>
                        ) : loanSort.sortedRows.map((l) => (
                            <tr key={l.id}>
                                <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>{l.collaborators?.contact_name || l.collaborator_id}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${Number(l.principal_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>${Number(l.total_payable_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: '#0F172A' }}>${Number(l.remaining_balance_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px' }}>{l.installments_count} ({l.interest_rate_pct}% {formatLoanBasisLabel(l.interest_basis)})</td>
                                <td style={{ padding: '8px 12px' }}>
                                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 800, backgroundColor: l.status === 'active' || l.status === 'paid' ? '#ECFDF5' : '#FEF3C7', color: l.status === 'active' || l.status === 'paid' ? '#065F46' : '#92400E' }}>
                                        {formatLoanStatusLabel(l.status)}
                                    </span>
                                </td>
                                <td style={{ padding: '8px 12px', display: 'flex', gap: '6px' }}>
                                    {canManage && l.status === 'pending_approval' && (
                                        <button type="button" disabled={approvingId === l.id} onClick={() => void handleApprove(l.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: approvingId === l.id ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 10px', fontSize: '0.72rem', fontWeight: 700, cursor: approvingId === l.id ? 'not-allowed' : 'pointer' }}>
                                            <CheckCircle2 size={12} /> {approvingId === l.id ? 'Aprobando...' : 'Aprobar'}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => openGoldenPrintWindow(buildLoanReceiptPrintHtml(
                                            company,
                                            l,
                                            { contact_name: l.collaborators?.contact_name || 'Colaborador', document_id: l.collaborators?.document_id },
                                            (l.hr_loan_installments || []).sort((a: any, b: any) => Number(a.installment_number) - Number(b.installment_number)),
                                            window.location.origin
                                        ))}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}
                                    >
                                        <Printer size={12} /> Recibo de préstamo
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
