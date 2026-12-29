'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FileText, Printer, Lock, RefreshCw, Plus, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';

interface PayslipRow {
    id: string;
    period_id: string;
    collaborator_id: string;
    collaborator_name: string;
    document_id: string | null;
    salary_month: number;
    days_worked: number;
    salary_period: number;
    incapacity_amount: number;
    overtime_ordinary_amount: number;
    transport_allowance_amount: number;
    salary_bonuses_amount: number;
    other_earnings_amount: number;
    total_earnings: number;
    ibc_base: number;
    health_deduction: number;
    pension_deduction: number;
    ordinary_deductions_amount: number;
    crates_deduction_amount: number;
    payroll_advances_amount: number;
    loan_deductions_amount: number;
    total_deductions: number;
    net_pay: number;
    status: 'draft' | 'closed' | 'reopened' | 'voided';
}

interface PeriodRow {
    id: string;
    period_start: string;
    period_end: string;
    half_label: '1Q' | '2Q';
    status: 'draft' | 'closed' | 'reopened' | 'voided';
}

interface Props {
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString('es-CO');

const fmtDash = (n: number) => (Math.round(Number(n) || 0) === 0 ? '-' : fmt(n));

const formatDateDMY = (iso: string) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const [y, m, d] = iso.split('-');
    return `${d}-${m}-${y}`;
};

export default function HrPayslipsTab({ onNotify }: Props) {
    const today = getBogotaDateString();
    const ym = today.slice(0, 7);
    const dayNum = Number(today.slice(8, 10));
    const defaultHalf: '1Q' | '2Q' = dayNum <= 15 ? '1Q' : '2Q';
    const [yearMonth, setYearMonth] = useState(ym);
    const [halfLabel, setHalfLabel] = useState<'1Q' | '2Q'>(defaultHalf);
    const [periods, setPeriods] = useState<PeriodRow[]>([]);
    const [activePeriodId, setActivePeriodId] = useState<string | null>(null);
    const [payslips, setPayslips] = useState<PayslipRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [generating, setGenerating] = useState(false);
    const [printTarget, setPrintTarget] = useState<PayslipRow[] | null>(null);

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
    }, []);

    const loadPayslips = useCallback(async (periodId?: string | null) => {
        setLoading(true);
        try {
            const headers = await getAuthHeaders();
            const qs = periodId ? `?periodId=${encodeURIComponent(periodId)}` : '';
            const res = await fetch(`/api/hr/payslips${qs}`, { headers, cache: 'no-store' });
            const json = await res.json();
            if (json.success) {
                setPeriods(json.periods || []);
                setPayslips(json.payslips || []);
                setActivePeriodId(json.activePeriodId || null);
            }
        } catch (err: any) {
            onNotify(err?.message || 'Error cargando desprendibles', 'error');
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders, onNotify]);

    useEffect(() => {
        loadPayslips();
    }, [loadPayslips]);

    const handleGenerateOrSync = async () => {
        setGenerating(true);
        try {
            const [yStr, mStr] = yearMonth.split('-');
            const y = Number(yStr);
            const m = Number(mStr);
            const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
            const periodStart = halfLabel === '1Q' ? `${yearMonth}-01` : `${yearMonth}-16`;
            const periodEnd = halfLabel === '1Q' ? `${yearMonth}-15` : `${yearMonth}-${String(lastDay).padStart(2, '0')}`;

            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/payslips', {
                method: 'POST',
                headers,
                body: JSON.stringify({ periodStart, periodEnd, halfLabel }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                onNotify(json.error || 'No se pudo generar la quincena.', 'error');
                return;
            }
            setActivePeriodId(json.period.id);
            setPayslips(json.payslips || []);
            loadPayslips(json.period.id);
            onNotify('Quincena generada y cruzada con compras de nómina (Col N) y fletes.', 'success');
        } catch (err: any) {
            onNotify(err?.message || 'Error generando quincena.', 'error');
        } finally {
            setGenerating(false);
        }
    };

    const handleFieldChange = async (payslipId: string, field: string, value: number) => {
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/payslips', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ payslipId, [field]: value }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                onNotify(json.error || 'Error actualizando desprendible.', 'error');
                return;
            }
            setPayslips((prev) => prev.map((p) => (p.id === payslipId ? json.payslip : p)));
        } catch (err: any) {
            onNotify(err?.message || 'Error actualizando rubro.', 'error');
        }
    };

    const handleClosePeriod = async () => {
        if (!activePeriodId) return;
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/payslips', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ action: 'close_period', periodId: activePeriodId }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                onNotify(json.error || 'No se pudo cerrar el periodo.', 'error');
                return;
            }
            onNotify('Periodo quincenal cerrado e inmutable.', 'success');
            loadPayslips(activePeriodId);
        } catch (err: any) {
            onNotify(err?.message || 'Error cerrando periodo.', 'error');
        }
    };

    const activePeriod = periods.find((p) => p.id === activePeriodId) || null;

    const triggerPrint = (rows: PayslipRow[]) => {
        setPrintTarget(rows);
        setTimeout(() => {
            window.print();
        }, 180);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Controles superiores */}
            <div className="no-print" style={{
                backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                    <input
                        type="month"
                        value={yearMonth}
                        onChange={(e) => setYearMonth(e.target.value)}
                        style={{ padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '700' }}
                    />
                    <select
                        value={halfLabel}
                        onChange={(e) => setHalfLabel(e.target.value === '2Q' ? '2Q' : '1Q')}
                        style={{ padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '700' }}
                    >
                        <option value="1Q">1ra Quincena (1 - 15)</option>
                        <option value="2Q">2da Quincena (16 - Fin)</option>
                    </select>
                    <button
                        type="button"
                        disabled={generating}
                        onClick={handleGenerateOrSync}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.5rem 0.9rem',
                            borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF',
                            fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer'
                        }}
                    >
                        {generating ? <RefreshCw size={14} /> : <Plus size={14} />}
                        <span>{generating ? 'Calculando...' : 'Generar / Sincronizar Quincena'}</span>
                    </button>

                    {periods.length > 0 && (
                        <select
                            value={activePeriodId || ''}
                            onChange={(e) => loadPayslips(e.target.value)}
                            style={{ padding: '0.45rem 0.7rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}
                        >
                            {periods.map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.half_label} · {formatDateDMY(p.period_start)} al {formatDateDMY(p.period_end)} ({p.status === 'closed' ? 'Cerrada' : 'Borrador'})
                                </option>
                            ))}
                        </select>
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                    {activePeriod && activePeriod.status === 'draft' && (
                        <button
                            type="button"
                            onClick={handleClosePeriod}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.48rem 0.85rem',
                                borderRadius: '8px', border: '1px solid #F59E0B', backgroundColor: '#FFFBEB', color: '#92400E',
                                fontWeight: '800', fontSize: '0.78rem', cursor: 'pointer'
                            }}
                        >
                            <Lock size={14} /> Cerrar Quincena
                        </button>
                    )}
                    {activePeriod && activePeriod.status === 'closed' && (
                        <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '0.4rem 0.75rem',
                            borderRadius: '999px', backgroundColor: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0',
                            fontWeight: '800', fontSize: '0.74rem'
                        }}>
                            <CheckCircle2 size={13} /> Quincena Cerrada
                        </span>
                    )}
                    {payslips.length > 0 && (
                        <button
                            type="button"
                            onClick={() => triggerPrint(payslips)}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.5rem 0.9rem',
                                borderRadius: '8px', border: 'none', backgroundColor: '#1E3A8A', color: '#FFFFFF',
                                fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer'
                            }}
                        >
                            <Printer size={14} /> Imprimir Lote Golden Print ({payslips.length})
                        </button>
                    )}
                </div>
            </div>

            {/* Tabla editable en borrador */}
            <div className="no-print" style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', overflowX: 'auto' }}>
                {loading ? (
                    <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>Cargando desprendibles...</div>
                ) : payslips.length === 0 ? (
                    <div style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                        <FileText size={28} style={{ margin: '0 auto 8px', display: 'block', color: '#94A3B8' }} />
                        Selecciona el mes y quincena y presiona <strong>Generar / Sincronizar Quincena</strong>.
                    </div>
                ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#F1F5F9', color: '#0F172A', borderBottom: '2px solid #CBD5E1' }}>
                                <th style={{ padding: '0.6rem', textAlign: 'left' }}>Colaborador</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Salario Mes</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Días</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>H. Ext</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Otros Dev.</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Devengado</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Salud+Pen</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Desc. Ord.</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Canast.</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Prést.</th>
                                <th style={{ padding: '0.6rem', textAlign: 'right' }}>Neto Pagar</th>
                                <th style={{ padding: '0.6rem', textAlign: 'center' }}>PDF</th>
                            </tr>
                        </thead>
                        <tbody>
                            {payslips.map((s) => {
                                const editable = s.status === 'draft';
                                const numInput = (field: keyof PayslipRow, val: number, w = 74) => (
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        defaultValue={val}
                                        disabled={!editable}
                                        onBlur={(e) => {
                                            const next = parseFloat(e.target.value.replace(',', '.')) || 0;
                                            if (next !== Number(val)) handleFieldChange(s.id, field, next);
                                        }}
                                        style={{
                                            width: `${w}px`, textAlign: 'right', padding: '0.25rem 0.35rem',
                                            borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.75rem',
                                            backgroundColor: editable ? '#FFFFFF' : '#F8FAFC'
                                        }}
                                    />
                                );
                                return (
                                    <tr key={s.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                        <td style={{ padding: '0.55rem 0.6rem' }}>
                                            <div style={{ fontWeight: '700', color: '#0F172A' }}>{s.collaborator_name}</div>
                                            <div style={{ fontSize: '0.68rem', color: '#64748B' }}>CC {s.document_id || 'S/N'}</div>
                                        </td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>${fmt(s.salary_month)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>{numInput('days_worked', s.days_worked, 46)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>{numInput('overtime_ordinary_amount', s.overtime_ordinary_amount)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>{numInput('other_earnings_amount', s.other_earnings_amount)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right', fontWeight: '700' }}>${fmt(s.total_earnings)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right', color: '#475569' }}>${fmt(s.health_deduction + s.pension_deduction)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right', color: '#B45309', fontWeight: '700' }}>${fmt(s.ordinary_deductions_amount)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>{numInput('crates_deduction_amount', s.crates_deduction_amount, 64)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right' }}>{numInput('loan_deductions_amount', s.loan_deductions_amount, 68)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'right', fontWeight: '900', color: '#0D7A57' }}>${fmt(s.net_pay)}</td>
                                        <td style={{ padding: '0.55rem 0.6rem', textAlign: 'center' }}>
                                            <button
                                                type="button"
                                                onClick={() => triggerPrint([s])}
                                                style={{
                                                    padding: '0.3rem 0.55rem', borderRadius: '6px', border: '1px solid #CBD5E1',
                                                    backgroundColor: '#F8FAFC', color: '#1E3A8A', cursor: 'pointer', fontWeight: '700', fontSize: '0.72rem'
                                                }}
                                            >
                                                <Printer size={13} />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Golden Print Oficial INVESTMENTS CORTES SAS */}
            {printTarget && activePeriod && (
                <div className="print-only-payslips">
                    <style>{`
                        @media screen { .print-only-payslips { display: none; } }
                        @media print {
                            .no-print { display: none !important; }
                            .print-only-payslips { display: block !important; }
                            .payslip-sheet { page-break-after: always; padding: 16px; font-family: Arial, sans-serif; color: #0F172A; }
                            .payslip-sheet:last-child { page-break-after: auto; }
                        }
                    `}</style>
                    {printTarget.map((s) => {
                        const rows: Array<[string, string, boolean?]> = [
                            ['NOMBRE', s.collaborator_name],
                            ['CEDULA', s.document_id || 'S/N'],
                            ['SALARIO MES', fmt(s.salary_month)],
                            ['DIAS LAB', String(s.days_worked)],
                            ['SALARIO QUIN', fmt(s.salary_period)],
                            ['INCAPACIDADES', fmtDash(s.incapacity_amount)],
                            ['VR. H. EXT ORDINARIA', fmtDash(s.overtime_ordinary_amount)],
                            ['AUX. TRANSP.', fmtDash(s.transport_allowance_amount)],
                            ['BONIFICACIONES SALARIALES', fmtDash(s.salary_bonuses_amount)],
                            ['OTROS DEVENGOS', fmtDash(s.other_earnings_amount)],
                            ['TOTAL DEVENGADO', fmt(s.total_earnings), true],
                            ['SALUD', fmt(s.health_deduction)],
                            ['PENSION', fmt(s.pension_deduction)],
                            ['DESCUENTOS ORDINARIOS', fmtDash(s.ordinary_deductions_amount)],
                            ['CANASTILLAS', fmtDash(s.crates_deduction_amount)],
                            ['ADELANTOS DE NOMINA', fmtDash(s.payroll_advances_amount)],
                            ['DESCUENTOS PRESTAMOS', fmtDash(s.loan_deductions_amount)],
                            ['TOTAL DEDUCCION', fmt(s.total_deductions), true],
                            ['VALOR A PAGAR', fmt(s.net_pay), true],
                        ];
                        return (
                            <div key={s.id} className="payslip-sheet" style={{ maxWidth: '640px', margin: '0 auto' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                    <div style={{ fontWeight: '900', fontSize: '14px' }}>INVESTMENTS CORTES SAS</div>
                                    <div style={{ fontWeight: '700', fontSize: '11px', color: '#475569' }}>INVESTMENTS CORTES SAS</div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: '700', marginBottom: '6px' }}>
                                    <span>NIT 901393217-5</span>
                                    <span>CEL: 313 398 9069</span>
                                </div>
                                <div style={{ fontStyle: 'italic', fontWeight: '700', color: '#1E3A8A', fontSize: '13px', marginBottom: '8px' }}>
                                    Nómina correspondiente al periodo del {formatDateDMY(activePeriod.period_start)} al {formatDateDMY(activePeriod.period_end)}
                                </div>
                                <table style={{ width: '100%', borderCollapse: 'collapse', border: '1.5px solid #0F172A', fontSize: '12px' }}>
                                    <tbody>
                                        {rows.map(([label, val, bold]) => (
                                            <tr key={label}>
                                                <td style={{
                                                    width: '48%', backgroundColor: '#1B4975', color: '#FFFFFF',
                                                    fontWeight: '700', padding: '4px 8px', border: '1px solid #0F172A', textAlign: 'center'
                                                }}>
                                                    {label}
                                                </td>
                                                <td style={{
                                                    padding: '4px 10px', border: '1px solid #0F172A',
                                                    textAlign: (label === 'NOMBRE') ? 'left' : 'right',
                                                    fontWeight: bold ? '900' : '500'
                                                }}>
                                                    {val}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
