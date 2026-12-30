'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Zap, CheckCircle2, XCircle, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatApprovalStatusLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify?: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrOvertimeSubtab({ hrRole, onNotify }: Props) {
    const canSuggest = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const [canApproveOvertime, setCanApproveOvertime] = useState(hrRole === 'admin' || hrRole === 'manager');

    const [records, setRecords] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<Array<{ id: string; contact_name: string }>>([]);
    const [loading, setLoading] = useState(true);
    const [selCollab, setSelCollab] = useState('');
    const [workDate, setWorkDate] = useState(getBogotaDateString());
    const [otType, setOtType] = useState<'HED' | 'HEN' | 'HEDF' | 'HENF' | 'RN' | 'RDF' | 'RNF'>('HED');
    const [hoursStr, setHoursStr] = useState('2');
    const [submitting, setSubmitting] = useState(false);
    const [decidingId, setDecidingId] = useState<string | null>(null);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [oRes, cRes] = await Promise.all([
                fetch('/api/hr/overtime', { headers }),
                fetch('/api/hr/collaborators?includeRetired=false', { headers }),
            ]);
            const [oJson, cJson] = await Promise.all([oRes.json(), cRes.json()]);
            if (oJson.success) {
                setRecords(oJson.records || []);
                if (typeof oJson.canApproveOvertime === 'boolean') {
                    setCanApproveOvertime(oJson.canApproveOvertime);
                }
            }
            if (cJson.success) setCollabs(cJson.collaborators || []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return;
        const mins = Math.round((parseFloat(hoursStr.replace(',', '.')) || 0) * 60);
        if (!selCollab || mins <= 0) {
            onNotify?.('Selecciona colaborador y horas válidas.', 'warning');
            return;
        }
        setSubmitting(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/overtime', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    collaborator_id: selCollab,
                    work_date: workDate,
                    overtime_type: otType,
                    minutes: mins,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error registrando hora extra.', 'error');
                return;
            }
            onNotify?.('Registro de hora extra radicado (pendiente aprobación).', 'success');
            void loadAll();
        } finally {
            setSubmitting(false);
        }
    };

    const handleDecision = async (id: string, status: 'approved' | 'rejected') => {
        if (decidingId) return;
        setDecidingId(id);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/overtime', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ id, approval_status: status }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'No autorizado para aprobar horas extras.', 'error');
                return;
            }
            onNotify?.(status === 'approved' ? 'Hora extra aprobada.' : 'Hora extra rechazada.', 'success');
            void loadAll();
        } finally {
            setDecidingId(null);
        }
    };

    const totalApprovedHoursByCollab = records.reduce<Record<string, number>>((acc, r) => {
        if (r.approval_status === 'approved' && ['HED', 'HEN', 'HEDF', 'HENF'].includes(r.overtime_type)) {
            acc[r.collaborator_id] = (acc[r.collaborator_id] || 0) + Number(r.minutes || 0) / 60;
        }
        return acc;
    }, {});

    const otSort = useTriStateSort(records, {
        name: (r) => r.collaborators?.contact_name || r.collaborator_id,
        date: (r) => r.work_date,
        type: (r) => r.overtime_type,
        hours: (r) => Number(r.minutes || 0),
        cap: (r) => totalApprovedHoursByCollab[r.collaborator_id] || 0,
        status: (r) => r.approval_status,
    });

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {canSuggest && (
                <form onSubmit={handleCreate} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
                    <div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                            <Zap size={13} color="#0D7A57" /> Colaborador
                        </label>
                        <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="">Seleccionar colaborador...</option>
                            {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Fecha</label>
                        <input type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Tipo de hora / recargo</label>
                        <select value={otType} onChange={(e) => setOtType(e.target.value as any)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', fontWeight: 700 }}>
                            <option value="HED">HED (Extra Diurna 1.25)</option>
                            <option value="HEN">HEN (Extra Nocturna 1.75)</option>
                            <option value="HEDF">HEDF (Extra Diurna Fest. 2.05)</option>
                            <option value="HENF">HENF (Extra Nocturna Fest. 2.55)</option>
                            <option value="RN">RN (Recargo Nocturno 0.35)</option>
                            <option value="RDF">RDF (Recargo Dom/Fest 0.80)</option>
                            <option value="RNF">RNF (Recargo Noct. Fest 1.15)</option>
                        </select>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>Cantidad (hrs)</label>
                        <input
                            type="text"
                            inputMode="decimal"
                            value={hoursStr}
                            onChange={(e) => setHoursStr(e.target.value.replace(/[^0-9.,]/g, ''))}
                            placeholder="Ej. 2 hrs"
                            style={{ width: '100%', minHeight: '40px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 800, textAlign: 'right', fontVariantNumeric: 'tabular-nums', boxSizing: 'border-box' }}
                        />
                    </div>
                    <button type="submit" disabled={submitting} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', minHeight: '40px', backgroundColor: submitting ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: submitting ? 'not-allowed' : 'pointer' }}>
                        <Plus size={14} /> {submitting ? 'Radicando...' : 'Radicar'}
                    </button>
                </form>
            )}

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={otSort.sort} onToggle={otSort.toggleSort} />
                            <HrSortableTh label="Fecha" sortKey="date" sort={otSort.sort} onToggle={otSort.toggleSort} />
                            <HrSortableTh label="Tipo" sortKey="type" sort={otSort.sort} onToggle={otSort.toggleSort} />
                            <HrSortableTh label="Horas" sortKey="hours" sort={otSort.sort} onToggle={otSort.toggleSort} align="right" />
                            <HrSortableTh label="Tope 24h" sortKey="cap" sort={otSort.sort} onToggle={otSort.toggleSort} />
                            <HrSortableTh label="Estado" sortKey="status" sort={otSort.sort} onToggle={otSort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acción</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando horas extras...</td></tr>
                        ) : otSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin registros de horas extras o recargos.</td></tr>
                        ) : otSort.sortedRows.map((r) => {
                            const accHours = totalApprovedHoursByCollab[r.collaborator_id] || 0;
                            const pct = Math.min(100, Math.round((accHours / 24) * 100));
                            return (
                                <tr key={r.id}>
                                    <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>{r.collaborators?.contact_name || r.collaborator_id}</td>
                                    <td style={{ padding: '8px 12px' }}>{r.work_date}</td>
                                    <td style={{ padding: '8px 12px', fontWeight: 800 }}>{r.overtime_type}</td>
                                    <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{(Number(r.minutes) / 60).toFixed(2)} hrs</td>
                                    <td style={{ padding: '8px 12px' }}>
                                        <div style={{ width: '90px', height: '8px', backgroundColor: '#E2E8F0', borderRadius: '999px', overflow: 'hidden' }}>
                                            <div style={{ width: `${pct}%`, height: '100%', backgroundColor: accHours > 24 ? '#D97706' : '#0D7A57' }} />
                                        </div>
                                        <span style={{ fontSize: '0.68rem', color: accHours > 24 ? '#B45309' : '#475569', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{accHours.toFixed(1)} / 24 hrs</span>
                                    </td>
                                    <td style={{ padding: '8px 12px' }}>
                                        <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 800, backgroundColor: r.approval_status === 'approved' ? '#ECFDF5' : r.approval_status === 'rejected' ? '#FEE2E2' : '#FEF3C7', color: r.approval_status === 'approved' ? '#065F46' : r.approval_status === 'rejected' ? '#991B1B' : '#92400E' }}>
                                            {formatApprovalStatusLabel(r.approval_status)}{r.is_exceptional_delegation ? ' (Delegada)' : ''}
                                        </span>
                                    </td>
                                    <td style={{ padding: '8px 12px', display: 'flex', gap: '6px' }}>
                                        {r.approval_status === 'suggested' && canApproveOvertime && (
                                            <>
                                                <button type="button" disabled={Boolean(decidingId)} onClick={() => void handleDecision(r.id, 'approved')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: decidingId ? 'not-allowed' : 'pointer', opacity: decidingId ? 0.6 : 1 }}>
                                                    <CheckCircle2 size={12} /> Aprobar
                                                </button>
                                                <button type="button" disabled={Boolean(decidingId)} onClick={() => void handleDecision(r.id, 'rejected')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: decidingId ? 'not-allowed' : 'pointer', opacity: decidingId ? 0.6 : 1 }}>
                                                    <XCircle size={12} /> Rechazar
                                                </button>
                                            </>
                                        )}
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
