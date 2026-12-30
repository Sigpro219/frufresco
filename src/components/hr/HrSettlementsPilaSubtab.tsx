'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FileSpreadsheet, Download, Lock, Printer, Plus, RefreshCw, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getMonthLastDay } from '@/lib/hr/settlementEngine';
import {
    buildFinalSettlementPrintHtml,
    openGoldenPrintWindow,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';
import { formatPeriodStatusLabel, formatSettlementTypeLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const fmtCop = (n: unknown) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;

export default function HrSettlementsPilaSubtab({ hrRole, onNotify }: Props) {
    const isManager = hrRole === 'admin' || hrRole === 'manager';
    const today = getBogotaDateString();
    const ymNow = today.slice(0, 7);

    const [mode, setMode] = useState<'settlements' | 'pila'>('settlements');
    const [settlements, setSettlements] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [migrationPending, setMigrationPending] = useState(false);
    const [company, setCompany] = useState<CompanyLetterhead>({
        name: 'INVESTMENTS CORTES SAS',
        nit: '901393217-5',
        phone: '313 398 9069',
    });

    const [stType, setStType] = useState<'final_termination' | 'prima_s1' | 'prima_s2' | 'cesantias_annual' | 'cesantias_interest'>('final_termination');
    const [selCollab, setSelCollab] = useState('');
    const [periodStart, setPeriodStart] = useState(`${today.slice(0, 4)}-01-01`);
    const [periodEnd, setPeriodEnd] = useState(today);
    const [cause, setCause] = useState<'renuncia' | 'justa_causa' | 'sin_justa_causa' | 'mutuo_acuerdo' | 'fin_aprendizaje'>('sin_justa_causa');
    const [voidTarget, setVoidTarget] = useState<string | null>(null);
    const [voidReason, setVoidReason] = useState('');

    const [pilaMonth, setPilaMonth] = useState(ymNow);
    const [pilaPreview, setPilaPreview] = useState<any | null>(null);
    const [pilaErrors, setPilaErrors] = useState<string[]>([]);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [stRes, cRes, setRes] = await Promise.all([
                fetch('/api/hr/settlements', { headers }),
                fetch('/api/hr/collaborators?includeRetired=true', { headers }),
                fetch('/api/hr/settings', { headers }),
            ]);
            const [stJson, cJson, sJson] = await Promise.all([stRes.json(), cRes.json(), setRes.json()]);
            if (stJson?.success) {
                setSettlements(stJson.settlements || []);
                setMigrationPending(Boolean(stJson.migrationPending));
            }
            if (cJson?.success) setCollabs(cJson.collaborators || []);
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

    const stSort = useTriStateSort(settlements, {
        name: (r) => r.collaborators?.contact_name || r.collaborator_id,
        type: (r) => r.settlement_type,
        period: (r) => r.period_end,
        gross: (r) => Number(r.gross_total_cop || 0),
        deductions: (r) => Number(r.deductions_total_cop || 0),
        net: (r) => Number(r.net_payable_cop || 0),
        status: (r) => r.status,
    });

    const pilaSort = useTriStateSort<any>(pilaPreview?.contributors || [], {
        name: (r) => `${r.firstSurname} ${r.firstName}`,
        doc: (r) => r.documentId,
        type: (r) => r.cotizanteType,
        ibc: (r) => Number(r.ibcPension || r.ibcHealth || 0),
        total: (r) => Number(r.totalCop || 0),
    });

    const handleDownload = async (url: string, fallbackName: string) => {
        setBusy(true);
        try {
            const token = await getToken();
            const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                const det = Array.isArray(err?.details) ? ` (${err.details.slice(0, 3).join(' | ')})` : '';
                onNotify(`${err.error || 'Error descargando archivo.'}${det}`, 'error');
                return;
            }
            const blob = await res.blob();
            const m = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
            const filename = m?.[1] || fallbackName;
            const a = document.createElement('a');
            const objUrl = URL.createObjectURL(blob);
            a.href = objUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
            onNotify(`Archivo ${filename} descargado.`, 'success');
        } finally {
            setBusy(false);
        }
    };

    const handleGenerateDraft = async (batch: boolean) => {
        if (!batch && !selCollab) {
            onNotify('Selecciona un colaborador para liquidación individual.', 'warning');
            return;
        }
        setBusy(true);
        try {
            const token = await getToken();
            const payload = batch
                ? { action: 'generate_batch_draft', settlement_type: stType, period_start: periodStart, period_end: periodEnd }
                : {
                    action: 'generate_draft',
                    collaborator_id: selCollab,
                    settlement_type: stType,
                    period_start: periodStart,
                    period_end: periodEnd,
                    termination_cause: stType === 'final_termination' ? cause : null,
                };
            const res = await fetch('/api/hr/settlements', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify(data.error || 'Error generando borrador.', 'error');
                return;
            }
            onNotify(batch ? `Borradores generados: ${data.count}.` : 'Borrador de liquidación calculado.', 'success');
            void loadAll();
        } finally {
            setBusy(false);
        }
    };

    const handlePatchSettlement = async (payload: Record<string, any>, okMsg: string) => {
        setBusy(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/settlements', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                const det = Array.isArray(data?.details) ? ` (${data.details.slice(0, 3).join(' | ')})` : '';
                onNotify(`${data.error || 'Error ejecutando acción.'}${det}`, 'error');
                return;
            }
            onNotify(
                data?.sharedBatchPreserved
                    ? `${okMsg} (El lote contable WO compartido se conservó para las demás liquidaciones activas.)`
                    : okMsg,
                data?.sharedBatchPreserved ? 'warning' : 'success'
            );
            setVoidTarget(null);
            setVoidReason('');
            void loadAll();
        } finally {
            setBusy(false);
        }
    };

    const handlePreviewPila = async () => {
        setBusy(true);
        setPilaErrors([]);
        try {
            const token = await getToken();
            const res = await fetch(`/api/hr/pila-export?month=${encodeURIComponent(pilaMonth)}&format=preview`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const data = await res.json();
            if (!res.ok) {
                setPilaPreview(null);
                setPilaErrors(Array.isArray(data?.details) ? data.details : [data.error || 'Error previsualizando PILA.']);
                return;
            }
            setPilaPreview(data);
            setPilaErrors(data.readinessErrors || []);
        } finally {
            setBusy(false);
        }
    };

    const handleTypeChange = (nextType: typeof stType) => {
        setStType(nextType);
        const yr = today.slice(0, 4);
        if (nextType === 'prima_s1') {
            setPeriodStart(`${yr}-01-01`);
            setPeriodEnd(`${yr}-06-30`);
        } else if (nextType === 'prima_s2') {
            setPeriodStart(`${yr}-07-01`);
            setPeriodEnd(`${yr}-12-31`);
        } else if (nextType === 'cesantias_annual' || nextType === 'cesantias_interest') {
            setPeriodStart(`${yr}-01-01`);
            setPeriodEnd(getMonthLastDay(`${yr}-12`));
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {migrationPending && (
                <div style={{ backgroundColor: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: '10px', padding: '0.75rem 1rem', fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={16} /> Migración SQL Ola 5 pendiente en Supabase (hr_settlements).
                </div>
            )}

            <div style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap', backgroundColor: '#F1F5F9', padding: '4px', borderRadius: '10px', alignSelf: 'flex-start' }}>
                <button type="button" onClick={() => setMode('settlements')} style={{ padding: '7px 14px', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer', border: 'none', backgroundColor: mode === 'settlements' ? '#FFFFFF' : 'transparent', color: mode === 'settlements' ? '#065F46' : '#475569', boxShadow: mode === 'settlements' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                    Liquidaciones & Prestaciones
                </button>
                <button type="button" onClick={() => setMode('pila')} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 14px', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer', border: 'none', backgroundColor: mode === 'pila' ? '#FFFFFF' : 'transparent', color: mode === 'pila' ? '#065F46' : '#475569', boxShadow: mode === 'pila' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                    <FileSpreadsheet size={14} /> Planilla PILA
                </button>
            </div>

            {mode === 'settlements' ? (
                <>
                    {isManager && (
                        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px', alignItems: 'end' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Tipo Liquidación</label>
                                <select value={stType} onChange={(e) => handleTypeChange(e.target.value as any)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.79rem', fontWeight: 700 }}>
                                    <option value="final_termination">Definitiva Contrato</option>
                                    <option value="prima_s1">Prima Semestre 1</option>
                                    <option value="prima_s2">Prima Semestre 2</option>
                                    <option value="cesantias_annual">Cesantías Anuales</option>
                                    <option value="cesantias_interest">Intereses Cesantías 12%</option>
                                </select>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Colaborador (Individual)</label>
                                <select
                                    value={selCollab}
                                    onChange={(e) => {
                                        const cid = e.target.value;
                                        setSelCollab(cid);
                                        if (stType === 'final_termination' && cid) {
                                            const found = collabs.find((c) => c.id === cid);
                                            if (found?.hire_date) setPeriodStart(String(found.hire_date).slice(0, 10));
                                        }
                                    }}
                                    style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.79rem' }}
                                >
                                    <option value="">Seleccionar...</option>
                                    {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                                </select>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Inicio</label>
                                <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.79rem', boxSizing: 'border-box' }} />
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Corte</label>
                                <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.79rem', boxSizing: 'border-box' }} />
                            </div>
                            {stType === 'final_termination' && (
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Causa</label>
                                    <select value={cause} onChange={(e) => setCause(e.target.value as any)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.79rem' }}>
                                        <option value="sin_justa_causa">Sin Justa Causa (Art. 64)</option>
                                        <option value="renuncia">Renuncia</option>
                                        <option value="justa_causa">Justa Causa</option>
                                        <option value="mutuo_acuerdo">Mutuo Acuerdo</option>
                                        <option value="fin_aprendizaje">Fin Aprendizaje SENA</option>
                                    </select>
                                </div>
                            )}
                            <div style={{ display: 'flex', gap: '6px' }}>
                                <button type="button" disabled={busy} onClick={() => void handleGenerateDraft(false)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '0.76rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                    <Plus size={13} /> Calcular
                                </button>
                                {stType !== 'final_termination' && (
                                    <button type="button" disabled={busy} onClick={() => void handleGenerateDraft(true)} style={{ backgroundColor: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '0.76rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                        Lote Masivo
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.78rem' }}>
                            <thead>
                                <tr>
                                    <HrSortableTh label="Colaborador" sortKey="name" sort={stSort.sort} onToggle={stSort.toggleSort} />
                                    <HrSortableTh label="Tipo" sortKey="type" sort={stSort.sort} onToggle={stSort.toggleSort} />
                                    <HrSortableTh label="Periodo" sortKey="period" sort={stSort.sort} onToggle={stSort.toggleSort} />
                                    <HrSortableTh label="Bruto" sortKey="gross" sort={stSort.sort} onToggle={stSort.toggleSort} align="right" />
                                    <HrSortableTh label="Deducciones" sortKey="deductions" sort={stSort.sort} onToggle={stSort.toggleSort} align="right" />
                                    <HrSortableTh label="Neto" sortKey="net" sort={stSort.sort} onToggle={stSort.toggleSort} align="right" />
                                    <HrSortableTh label="Estado" sortKey="status" sort={stSort.sort} onToggle={stSort.toggleSort} />
                                    <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr><td colSpan={8} style={{ padding: '1.25rem', textAlign: 'center', color: '#64748B' }}>Cargando liquidaciones...</td></tr>
                                ) : stSort.sortedRows.length === 0 ? (
                                    <tr><td colSpan={8} style={{ padding: '1.25rem', textAlign: 'center', color: '#64748B' }}>Sin liquidaciones registradas.</td></tr>
                                ) : stSort.sortedRows.map((st) => {
                                    const col = st.collaborators || {};
                                    const woBatch = st.hr_payroll_wo_batches;
                                    return (
                                        <tr key={st.id}>
                                            <td style={{ padding: '7px 12px', fontWeight: 700, color: '#0F172A' }}>{col.contact_name || st.collaborator_id}</td>
                                            <td style={{ padding: '7px 12px' }}>{formatSettlementTypeLabel(st.settlement_type)}</td>
                                            <td style={{ padding: '7px 12px', fontVariantNumeric: 'tabular-nums' }}>{st.period_start} → {st.period_end}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(st.gross_total_cop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(st.deductions_total_cop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 900, color: '#065F46' }}>{fmtCop(st.net_payable_cop)}</td>
                                            <td style={{ padding: '7px 12px' }}>
                                                <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: st.status === 'closed' ? '#ECFDF5' : st.status === 'voided' ? '#FEE2E2' : '#FEF3C7', color: st.status === 'closed' ? '#065F46' : st.status === 'voided' ? '#991B1B' : '#92400E' }}>
                                                    {formatPeriodStatusLabel(st.status)}
                                                </span>
                                            </td>
                                            <td style={{ padding: '7px 12px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                {isManager && st.status === 'draft' && (
                                                    <button type="button" disabled={busy} onClick={() => void handlePatchSettlement({ action: 'close', settlement_id: st.id }, 'Liquidación cerrada y lote WO creado.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.7rem', fontWeight: 700, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                                        <Lock size={11} /> Cerrar
                                                    </button>
                                                )}
                                                <button type="button" onClick={() => openGoldenPrintWindow(buildFinalSettlementPrintHtml(company, { contact_name: col.contact_name || 'Colaborador', document_id: col.document_id, document_type: col.document_type, contract_type: col.contract_type, hire_date: col.hire_date, cost_center: col.cost_center }, st, window.location.origin))} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 7px', fontSize: '0.7rem', fontWeight: 700, cursor: 'pointer' }}>
                                                    <Printer size={11} /> PDF
                                                </button>
                                                {st.status === 'closed' && (
                                                    <>
                                                        <button type="button" disabled={busy} onClick={() => void handleDownload(`/api/hr/bank-export?settlementId=${st.id}&bank=excel`, `liquidacion_${st.id.slice(0, 6)}.xlsx`)} style={{ backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 7px', fontSize: '0.68rem', fontWeight: 700, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                                            Banco
                                                        </button>
                                                        {st.settlement_type === 'cesantias_annual' && (
                                                            <button type="button" disabled={busy} onClick={() => void handleDownload(`/api/hr/bank-export?settlementId=${st.id}&bank=cesantias_funds`, 'cesantias_fondos.xlsx')} style={{ backgroundColor: '#1D4ED8', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 7px', fontSize: '0.68rem', fontWeight: 700, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                                                Fondos
                                                            </button>
                                                        )}
                                                        {woBatch?.settlement_batch_key && woBatch?.status !== 'superseded' && (
                                                            <button type="button" disabled={busy} onClick={() => void handleDownload(`/api/hr/payroll-wo-export?settlementBatchKey=${encodeURIComponent(woBatch.settlement_batch_key)}`, 'WO_liquidacion.xlsx')} style={{ backgroundColor: '#7C3AED', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 7px', fontSize: '0.68rem', fontWeight: 700, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                                                Contabilidad
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                                {isManager && st.status !== 'voided' && voidTarget !== st.id && (
                                                    <button type="button" onClick={() => setVoidTarget(st.id)} style={{ backgroundColor: '#FFFFFF', color: '#DC2626', border: '1px solid #FECACA', borderRadius: '6px', padding: '4px 7px', fontSize: '0.68rem', fontWeight: 700, cursor: 'pointer' }}>
                                                        Anular
                                                    </button>
                                                )}
                                                {voidTarget === st.id && (
                                                    <span style={{ display: 'inline-flex', gap: '3px', alignItems: 'center' }}>
                                                        <input type="text" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Motivo..." style={{ width: '95px', padding: '3px 5px', fontSize: '0.68rem', borderRadius: '5px', border: '1px solid #DC2626' }} />
                                                        <button type="button" disabled={busy} onClick={() => void handlePatchSettlement({ action: 'void', settlement_id: st.id, void_reason: voidReason }, 'Liquidación anulada y reversiones ejecutadas.')} style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '5px', padding: '4px 6px', fontSize: '0.68rem', fontWeight: 700, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>OK</button>
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.9rem 1rem', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <label style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A' }}>Mes PILA:</label>
                            <input type="month" value={pilaMonth} onChange={(e) => setPilaMonth(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 700 }} />
                            <button type="button" disabled={busy} onClick={() => void handlePreviewPila()} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                <RefreshCw size={13} /> Previsualizar
                            </button>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button type="button" disabled={busy} onClick={() => void handleDownload(`/api/hr/pila-export?month=${encodeURIComponent(pilaMonth)}&format=xlsx`, `PILA_Control_${pilaMonth}.xlsx`)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                <FileSpreadsheet size={13} /> Excel Control
                            </button>
                            <button type="button" disabled={busy} onClick={() => void handleDownload(`/api/hr/pila-export?month=${encodeURIComponent(pilaMonth)}&format=txt`, `PILA_E_${pilaMonth}.txt`)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#1D4ED8', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.45 : 1 }}>
                                <Download size={13} /> Archivo plano PILA (.txt)
                            </button>
                        </div>
                    </div>

                    {pilaErrors.length > 0 && (
                        <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #DC2626', borderRadius: '10px', padding: '0.75rem 1rem', color: '#991B1B', fontSize: '0.78rem' }}>
                            <strong>Validaciones pendientes para PILA:</strong>
                            <ul style={{ margin: '4px 0 0 0', paddingLeft: '1.2rem' }}>
                                {pilaErrors.slice(0, 12).map((er, i) => <li key={i}>{er}</li>)}
                            </ul>
                        </div>
                    )}

                    {!pilaPreview && (
                        <div style={{ backgroundColor: '#FFFFFF', border: '1px dashed #CBD5E1', borderRadius: '12px', padding: '3rem 1.5rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                            <FileSpreadsheet size={32} color="#64748B" />
                            <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0F172A' }}>Previsualiza y valida la planilla de seguridad social (PILA)</div>
                            <div style={{ fontSize: '0.82rem', color: '#475569', maxWidth: '460px' }}>
                                Selecciona el mes arriba y pulsa Previsualizar para revisar cotizantes, aportes y novedades antes de descargar el archivo plano.
                            </div>
                            <button type="button" disabled={busy} onClick={() => void handlePreviewPila()} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '42px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 18px', fontSize: '0.82rem', fontWeight: 800, cursor: 'pointer', marginTop: '4px' }}>
                                <RefreshCw size={14} /> Previsualizar mes seleccionado
                            </button>
                        </div>
                    )}

                    {pilaPreview?.totals && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.65rem' }}>
                            {[
                                ['Cotizantes', pilaPreview.totals.count],
                                ['Pensión + FSP', fmtCop(pilaPreview.totals.pensionCop)],
                                ['Salud', fmtCop(pilaPreview.totals.saludCop)],
                                ['ARL', fmtCop(pilaPreview.totals.arlCop)],
                                ['CCF', fmtCop(pilaPreview.totals.ccfCop)],
                                ['SENA / ICBF', `${fmtCop(pilaPreview.totals.senaCop)} / ${fmtCop(pilaPreview.totals.icbfCop)}`],
                                ['Total PILA', fmtCop(pilaPreview.totals.totalCop)],
                            ].map(([lbl, val]) => (
                                <div key={String(lbl)} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '0.7rem 0.9rem' }}>
                                    <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B' }}>{lbl}</div>
                                    <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A' }}>{val}</div>
                                </div>
                            ))}
                        </div>
                    )}

                    {pilaPreview && (
                        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.78rem' }}>
                                <thead>
                                    <tr>
                                        <HrSortableTh label="Cotizante" sortKey="name" sort={pilaSort.sort} onToggle={pilaSort.toggleSort} />
                                        <HrSortableTh label="Documento" sortKey="doc" sort={pilaSort.sort} onToggle={pilaSort.toggleSort} />
                                        <HrSortableTh label="Tipo" sortKey="type" sort={pilaSort.sort} onToggle={pilaSort.toggleSort} />
                                        <HrSortableTh label="IBC" sortKey="ibc" sort={pilaSort.sort} onToggle={pilaSort.toggleSort} align="right" />
                                        <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'right', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Pensión</th>
                                        <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'right', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Salud</th>
                                        <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'right', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>ARL</th>
                                        <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'right', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>CCF</th>
                                        <HrSortableTh label="Total" sortKey="total" sort={pilaSort.sort} onToggle={pilaSort.toggleSort} align="right" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {pilaSort.sortedRows.map((r: any) => (
                                        <tr key={r.collaboratorId}>
                                            <td style={{ padding: '7px 12px', fontWeight: 700, color: '#0F172A' }}>{[r.firstSurname, r.secondSurname, r.firstName, r.secondName].filter(Boolean).join(' ')}</td>
                                            <td style={{ padding: '7px 12px', fontVariantNumeric: 'tabular-nums' }}>{r.documentType} {r.documentId}</td>
                                            <td style={{ padding: '7px 12px', fontVariantNumeric: 'tabular-nums' }}>{r.cotizanteType}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(r.ibcPension || r.ibcHealth)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(r.pensionCop + r.fspCop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(r.saludCop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(r.arlCop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{fmtCop(r.ccfCop)}</td>
                                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 900, color: '#065F46' }}>{fmtCop(r.totalCop)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
