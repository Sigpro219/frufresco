'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Palmtree, Plus, CheckCircle2, XCircle, Printer, AlertTriangle, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    buildVacationNoticePrintHtml,
    openGoldenPrintWindow,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';
import { formatApprovalStatusLabel, formatContractTypeLabel, formatVacationEntryLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify?: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const fmtCop = (n: unknown) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;

export default function HrVacationsSubtab({ hrRole, onNotify }: Props) {
    const canRequestTaken = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const isManager = hrRole === 'admin' || hrRole === 'manager';

    const [balances, setBalances] = useState<any[]>([]);
    const [entries, setEntries] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [migrationPending, setMigrationPending] = useState(false);
    const [company, setCompany] = useState<CompanyLetterhead>({
        name: 'INVESTMENTS CORTES SAS',
        nit: '901393217-5',
        phone: '313 398 9069',
    });

    const [actionType, setActionType] = useState<'request_taken' | 'request_compensated' | 'adjust'>('request_taken');
    const [selCollab, setSelCollab] = useState('');
    const [startDate, setStartDate] = useState(getBogotaDateString());
    const [endDate, setEndDate] = useState(getBogotaDateString());
    const [daysStr, setDaysStr] = useState('1');
    const [adjDir, setAdjDir] = useState<'credit' | 'debit'>('credit');
    const [notes, setNotes] = useState('');
    const [voidTargetId, setVoidTargetId] = useState<string | null>(null);
    const [voidReason, setVoidReason] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [patchingId, setPatchingId] = useState<string | null>(null);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [vRes, sRes] = await Promise.all([
                fetch('/api/hr/vacations', { headers }),
                fetch('/api/hr/settings', { headers }),
            ]);
            const [vJson, sJson] = await Promise.all([vRes.json(), sRes.json()]);
            if (vJson?.success) {
                setBalances(vJson.balances || []);
                setEntries(vJson.entries || []);
                setMigrationPending(Boolean(vJson.migrationPending));
            }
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

    const balanceMap = useMemo(() => {
        const m = new Map<string, any>();
        balances.forEach((b) => m.set(b.collaborator_id, b));
        return m;
    }, [balances]);

    const balSort = useTriStateSort(balances, {
        name: (r) => r.contact_name,
        contract: (r) => r.contract_type,
        accrued: (r) => Number(r.accruedSinceAnchor || 0),
        consolidated: (r) => Number(r.consolidatedBalanceDays || 0),
        available: (r) => Number(r.availableForRequestDays || 0),
        maxComp: (r) => Number(r.maxCompensableDays || 0),
    });

    const entrySort = useTriStateSort(entries, {
        name: (r) => r.collaborator_name,
        type: (r) => r.entry_type,
        start: (r) => r.start_date || r.created_at,
        days: (r) => Number(r.business_days || 0),
        amount: (r) => Number(r.amount_cop || 0),
        status: (r) => r.status,
    });

    const alertCount = balances.filter((b) => b.overdueAlert).length;
    const pendingCount = entries.filter((e) => e.status === 'pending').length;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return;
        if (!selCollab) {
            onNotify?.('Selecciona un colaborador.', 'warning');
            return;
        }
        setSubmitting(true);
        try {
            const token = await getToken();
            const daysNum = parseFloat(daysStr.replace(',', '.')) || 0;
            const payload: Record<string, any> =
                actionType === 'request_taken'
                    ? {
                        action: 'request_taken',
                        collaborator_id: selCollab,
                        start_date: startDate,
                        end_date: endDate,
                        notes: notes.trim() || undefined,
                    }
                    : actionType === 'request_compensated'
                        ? {
                            action: 'request_compensated',
                            collaborator_id: selCollab,
                            business_days: daysNum,
                            notes: notes.trim() || undefined,
                        }
                        : {
                            action: 'adjust',
                            collaborator_id: selCollab,
                            direction: adjDir,
                            business_days: daysNum,
                            notes: notes.trim(),
                        };

            const res = await fetch('/api/hr/vacations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error radicando movimiento de vacaciones.', 'error');
                return;
            }
            onNotify?.('Movimiento de vacaciones registrado correctamente.', 'success');
            setNotes('');
            void loadAll();
        } finally {
            setSubmitting(false);
        }
    };

    const handlePatch = async (payload: Record<string, any>, okMsg: string) => {
        if (patchingId) return;
        const targetId = String(payload.ledger_id || 'patch');
        setPatchingId(targetId);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/vacations', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error actualizando registro.', 'error');
                return;
            }
            onNotify?.(okMsg, 'success');
            setVoidTargetId(null);
            setVoidReason('');
            void loadAll();
        } finally {
            setPatchingId(null);
        }
    };

    const selectedBalance = selCollab ? balanceMap.get(selCollab) : null;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {migrationPending && (
                <div style={{ backgroundColor: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: '10px', padding: '0.75rem 1rem', fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={16} /> Migración SQL Ola 5 pendiente en Supabase (hr_vacation_ledger).
                </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>COLABORADORES</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#0F172A' }}>{balances.length}</div>
                </div>
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>SOLICITUDES PENDIENTES</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#B45309' }}>{pendingCount}</div>
                </div>
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>ALERTA &gt;= 15 DÍAS</div>
                    <div style={{ fontSize: '1.35rem', fontWeight: 900, color: alertCount > 0 ? '#DC2626' : '#0D7A57' }}>{alertCount}</div>
                </div>
            </div>

            {canRequestTaken && (
                <form onSubmit={handleSubmit} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                        <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Palmtree size={16} color="#0D7A57" /> Control de Vacaciones
                        </div>
                        <button type="button" onClick={() => void loadAll()} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '5px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' }}>
                            <RefreshCw size={12} /> Actualizar
                        </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '8px', alignItems: 'end' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Acción</label>
                            <select value={actionType} onChange={(e) => setActionType(e.target.value as any)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', fontWeight: 700 }}>
                                <option value="request_taken">Disfrute de Vacaciones</option>
                                {isManager && <option value="request_compensated">Compensación Dinero (Art. 189)</option>}
                                {isManager && <option value="adjust">Ajuste Manual Saldo</option>}
                            </select>
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Colaborador</label>
                            <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                <option value="">Seleccionar...</option>
                                {balances.map((b) => (
                                    <option key={b.collaborator_id} value={b.collaborator_id}>
                                        {b.contact_name} ({b.availableForRequestDays} d)
                                    </option>
                                ))}
                            </select>
                        </div>
                        {actionType === 'request_taken' ? (
                            <>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Inicio</label>
                                    <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Fin</label>
                                    <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                                </div>
                            </>
                        ) : (
                            <>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Días Hábiles</label>
                                    <input type="text" inputMode="decimal" value={daysStr} onChange={(e) => setDaysStr(e.target.value.replace(/[^0-9.,]/g, ''))} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', fontWeight: 700, boxSizing: 'border-box' }} />
                                </div>
                                {actionType === 'adjust' && (
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Dirección</label>
                                        <select value={adjDir} onChange={(e) => setAdjDir(e.target.value as 'credit' | 'debit')} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                            <option value="credit">Sumar días</option>
                                            <option value="debit">Descontar días</option>
                                        </select>
                                    </div>
                                )}
                            </>
                        )}
                        <div>
                            <label style={{ display: 'block', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Nota / Soporte</label>
                            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Observación..." style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                        </div>
                        <button type="submit" disabled={submitting} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', backgroundColor: submitting ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: submitting ? 'not-allowed' : 'pointer' }}>
                            <Plus size={14} /> {submitting ? 'Registrando...' : 'Registrar'}
                        </button>
                    </div>
                    {selectedBalance && (
                        <div style={{ fontSize: '0.75rem', color: '#334155', backgroundColor: '#F8FAFC', padding: '6px 10px', borderRadius: '7px' }}>
                            Consolidado: <strong>{selectedBalance.consolidatedBalanceDays} d</strong> • Disponible: <strong>{selectedBalance.availableForRequestDays} d</strong> • Máx. compensable (50% Art. 189): <strong>{selectedBalance.maxCompensableDays} d</strong>
                        </div>
                    )}
                </form>
            )}

            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0F172A', marginTop: '0.25rem' }}>Saldos actuales por colaborador</div>
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.79rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={balSort.sort} onToggle={balSort.toggleSort} />
                            <HrSortableTh label="Contrato" sortKey="contract" sort={balSort.sort} onToggle={balSort.toggleSort} />
                            <HrSortableTh label="Días causados" sortKey="accrued" sort={balSort.sort} onToggle={balSort.toggleSort} align="right" />
                            <HrSortableTh label="Consolidado" sortKey="consolidated" sort={balSort.sort} onToggle={balSort.toggleSort} align="right" />
                            <HrSortableTh label="Disponible" sortKey="available" sort={balSort.sort} onToggle={balSort.toggleSort} align="right" />
                            <HrSortableTh label="Máx. Comp." sortKey="maxComp" sort={balSort.sort} onToggle={balSort.toggleSort} align="right" />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Alerta</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={7} style={{ padding: '1.25rem', textAlign: 'center', color: '#64748B' }}>Cargando saldos...</td></tr>
                        ) : balSort.sortedRows.map((b) => (
                            <tr key={b.collaborator_id}>
                                <td style={{ padding: '7px 12px', fontWeight: 700, color: '#0F172A' }}>{b.contact_name}</td>
                                <td style={{ padding: '7px 12px' }}>{formatContractTypeLabel(b.contract_type)}</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{b.accruedSinceAnchor} d</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800 }}>{b.consolidatedBalanceDays} d</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{b.availableForRequestDays} d</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{b.maxCompensableDays} d</td>
                                <td style={{ padding: '7px 12px' }}>
                                    {b.overdueAlert ? (
                                        <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                                            {b.overduePeriods} periodos acumulados
                                        </span>
                                    ) : (
                                        <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: '#ECFDF5', color: '#065F46' }}>Al día</span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#0F172A', marginTop: '0.5rem' }}>Historial de solicitudes y movimientos</div>
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.79rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={entrySort.sort} onToggle={entrySort.toggleSort} />
                            <HrSortableTh label="Tipo" sortKey="type" sort={entrySort.sort} onToggle={entrySort.toggleSort} />
                            <HrSortableTh label="Periodo" sortKey="start" sort={entrySort.sort} onToggle={entrySort.toggleSort} />
                            <HrSortableTh label="Días Háb." sortKey="days" sort={entrySort.sort} onToggle={entrySort.toggleSort} align="right" />
                            <HrSortableTh label="Valor COP" sortKey="amount" sort={entrySort.sort} onToggle={entrySort.toggleSort} align="right" />
                            <HrSortableTh label="Estado" sortKey="status" sort={entrySort.sort} onToggle={entrySort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        {entrySort.sortedRows.length === 0 ? (
                            <tr><td colSpan={7} style={{ padding: '1.25rem', textAlign: 'center', color: '#64748B' }}>Sin movimientos registrados.</td></tr>
                        ) : entrySort.sortedRows.map((e) => (
                            <tr key={e.id}>
                                <td style={{ padding: '7px 12px', fontWeight: 700, color: '#0F172A' }}>{e.collaborator_name}</td>
                                <td style={{ padding: '7px 12px' }}>{formatVacationEntryLabel(e.entry_type, e.direction)}</td>
                                <td style={{ padding: '7px 12px', fontVariantNumeric: 'tabular-nums' }}>{e.start_date && e.end_date ? `${e.start_date} → ${e.end_date}` : 'N/A'}</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{e.business_days}</td>
                                <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{fmtCop(e.amount_cop)}</td>
                                <td style={{ padding: '7px 12px' }}>
                                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: e.status === 'approved' || e.status === 'applied' ? '#ECFDF5' : e.status === 'rejected' || e.status === 'voided' ? '#FEE2E2' : '#FEF3C7', color: e.status === 'approved' || e.status === 'applied' ? '#065F46' : e.status === 'rejected' || e.status === 'voided' ? '#991B1B' : '#92400E' }}>
                                        {formatApprovalStatusLabel(e.status)}
                                    </span>
                                </td>
                                <td style={{ padding: '7px 12px', display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                                    {isManager && e.status === 'pending' && (
                                        <>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'approve', ledger_id: e.id }, 'Solicitud aprobada.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.7rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                <CheckCircle2 size={12} /> Aprobar
                                            </button>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'reject', ledger_id: e.id }, 'Solicitud rechazada.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.7rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                <XCircle size={12} /> Rechazar
                                            </button>
                                        </>
                                    )}
                                    {isManager && (e.status === 'pending' || e.status === 'approved') && voidTargetId !== e.id && (
                                        <button type="button" onClick={() => setVoidTargetId(e.id)} style={{ backgroundColor: '#FFFFFF', color: '#DC2626', border: '1px solid #FECACA', borderRadius: '6px', padding: '4px 7px', fontSize: '0.7rem', fontWeight: 700, cursor: 'pointer' }}>
                                            Anular
                                        </button>
                                    )}
                                    {voidTargetId === e.id && (
                                        <span style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                                            <input type="text" value={voidReason} onChange={(ev) => setVoidReason(ev.target.value)} placeholder="Motivo..." style={{ width: '110px', padding: '3px 6px', fontSize: '0.7rem', borderRadius: '5px', border: '1px solid #DC2626' }} />
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'void', ledger_id: e.id, reason: voidReason }, 'Movimiento anulado.')} style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '5px', padding: '4px 7px', fontSize: '0.68rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>OK</button>
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => openGoldenPrintWindow(buildVacationNoticePrintHtml(
                                            company,
                                            { contact_name: e.collaborator_name, document_id: e.document_id, document_type: e.document_type, base_salary: e.base_salary },
                                            e,
                                            balanceMap.get(e.collaborator_id)?.consolidatedBalanceDays || 0,
                                            window.location.origin
                                        ))}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#FFFFFF', color: '#0F172A', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '4px 7px', fontSize: '0.7rem', fontWeight: 700, cursor: 'pointer' }}
                                    >
                                        <Printer size={12} /> Constancia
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
