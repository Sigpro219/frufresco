'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Banknote, CheckCircle2, Plus, Printer } from 'lucide-react';
import { buildLoanReceiptPrintHtml, openGoldenPrintWindow, type CompanyLetterhead } from '@/lib/hr/hrGoldenPrint';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { buildLoanSchedule, type LoanInterestBasis } from '@/lib/hr/loanCalculator';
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
        if (!selCollab || preview.principalCop <= 0) {
            onNotify('Selecciona colaborador y monto válido.', 'warning');
            return;
        }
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
    };

    const handleApprove = async (loanId: string) => {
        const token = await getToken();
        const res = await fetch('/api/hr/loans', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'approve_disburse', loan_id: loanId }),
        });
        if (res.ok) {
            onNotify('Préstamo aprobado y activado para descuento en nómina.', 'success');
            void loadAll();
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {canCreate && (
                <form onSubmit={handleCreate} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Banknote size={16} color="#0D7A57" /> Radicar Crédito / Adelanto de Nómina (1 a 60 cuotas)
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px' }}>
                        <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="">Colaborador...</option>
                            {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                        </select>
                        <input type="text" inputMode="decimal" value={principalStr} onChange={(e) => setPrincipalStr(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="Capital COP" style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700 }} />
                        <input type="text" inputMode="decimal" value={rateStr} onChange={(e) => setRateStr(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="Tasa %" style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700 }} />
                        <select value={basis} onChange={(e) => setBasis(e.target.value as LoanInterestBasis)} style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="monthly_flat">Mensual Flat</option>
                            <option value="fortnightly_flat">Quincenal Flat</option>
                            <option value="total_flat">Total Flat</option>
                            <option value="none">Sin Interés (0%)</option>
                        </select>
                        <input type="text" inputMode="decimal" value={countStr} onChange={(e) => setCountStr(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Cuotas (1-60)" style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700 }} />
                        <input type="date" value={firstPeriod} onChange={(e) => setFirstPeriod(e.target.value)} style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }} />
                        <select value={method} onChange={(e) => setMethod(e.target.value as any)} style={{ padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="bank_transfer">Transferencia</option>
                            <option value="cash_box">Caja Menor</option>
                            <option value="digital_wallet">Billetera</option>
                        </select>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', backgroundColor: '#F8FAFC', padding: '8px 12px', borderRadius: '8px', fontSize: '0.78rem' }}>
                        <span>
                            Total a pagar: <strong>${preview.totalPayableCop.toLocaleString('es-CO')}</strong> • Interés: <strong>${preview.totalInterestCop.toLocaleString('es-CO')}</strong> • Cuota aprox: <strong>${(preview.installments[0]?.totalInstallmentCop || 0).toLocaleString('es-CO')}</strong>
                        </span>
                        <button type="submit" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}>
                            <Plus size={14} /> Radicar Préstamo
                        </button>
                    </div>
                </form>
            )}

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <HrSortableTh label="Capital" sortKey="principal" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Total Pagar" sortKey="total" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Saldo Vivo" sortKey="balance" sort={loanSort.sort} onToggle={loanSort.toggleSort} align="right" />
                            <HrSortableTh label="Cuotas" sortKey="count" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <HrSortableTh label="Estado" sortKey="status" sort={loanSort.sort} onToggle={loanSort.toggleSort} />
                            <th style={{ backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acción</th>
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
                                <td style={{ padding: '8px 12px', textAlign: 'right' }}>${Number(l.principal_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right' }}>${Number(l.total_payable_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 800, color: '#0F172A' }}>${Number(l.remaining_balance_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px' }}>{l.installments_count} ({l.interest_rate_pct}% {l.interest_basis})</td>
                                <td style={{ padding: '8px 12px' }}>
                                    <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 800, backgroundColor: l.status === 'active' || l.status === 'paid' ? '#ECFDF5' : '#FEF3C7', color: l.status === 'active' || l.status === 'paid' ? '#065F46' : '#92400E' }}>
                                        {l.status}
                                    </span>
                                </td>
                                <td style={{ padding: '8px 12px', display: 'flex', gap: '6px' }}>
                                    {canManage && l.status === 'pending_approval' && (
                                        <button type="button" onClick={() => void handleApprove(l.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 10px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}>
                                            <CheckCircle2 size={12} /> Aprobar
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
                                        <Printer size={12} /> Art. 149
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
