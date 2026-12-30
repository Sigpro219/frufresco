'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Clock, Calendar, AlertTriangle, CheckCircle2, Plus, Eye } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatPunchMethodLabel, formatPunchStatusLabel, formatPunchTypeLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { BiometricPunchType } from '@/lib/hr/biometricsHelpers';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify?: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrAttendanceShiftsSubtab({ hrRole, onNotify }: Props) {
    const canOperate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const [workDate, setWorkDate] = useState(getBogotaDateString());
    const [punches, setPunches] = useState<any[]>([]);
    const [shifts, setShifts] = useState<any[]>([]);
    const [assignments, setAssignments] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<Array<{ id: string; contact_name: string }>>([]);
    const [loading, setLoading] = useState(true);
    const [onlyOdd, setOnlyOdd] = useState(false);

    const [selCollab, setSelCollab] = useState('');
    const [selShift, setSelShift] = useState('');
    const [effFrom, setEffFrom] = useState(getBogotaDateString());
    const [manualPunchType, setManualPunchType] = useState<BiometricPunchType>('clock_out');
    const [manualDate, setManualDate] = useState(getBogotaDateString());
    const [manualTime, setManualTime] = useState('17:00');
    const [manualReason, setManualReason] = useState('');
    const [assigning, setAssigning] = useState(false);
    const [manualSaving, setManualSaving] = useState(false);
    const [approvingId, setApprovingId] = useState<string | null>(null);
    const [showAllAssignments, setShowAllAssignments] = useState(false);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [pRes, sRes, cRes] = await Promise.all([
                fetch(`/api/hr/biometrics/punch?workDate=${workDate}&onlyOdd=${onlyOdd}`, { headers }),
                fetch('/api/hr/shifts', { headers }),
                fetch('/api/hr/collaborators?includeRetired=false', { headers }),
            ]);
            const [pJson, sJson, cJson] = await Promise.all([pRes.json(), sRes.json(), cRes.json()]);
            if (pJson.success) setPunches(pJson.punches || []);
            if (sJson.success) {
                setShifts(sJson.shifts || []);
                setAssignments(sJson.assignments || []);
                if (sJson.shifts?.[0]?.id) {
                    setSelShift((prev) => prev || sJson.shifts[0].id);
                }
            }
            if (cJson.success) setCollabs(cJson.collaborators || []);
        } finally {
            setLoading(false);
        }
    }, [workDate, onlyOdd]);

    useEffect(() => {
        setManualDate(workDate);
    }, [workDate]);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const punchSort = useTriStateSort(punches, {
        name: (p) => p.collaborators?.contact_name || p.collaborator_id,
        type: (p) => formatPunchTypeLabel(p.punch_type),
        method: (p) => formatPunchMethodLabel(p.method),
        time: (p) => p.effective_at,
        status: (p) => formatPunchStatusLabel(p.verification_status, p.is_odd_unresolved),
    });

    const handleAssignShift = async (e: React.FormEvent) => {
        e.preventDefault();
        if (assigning || !selCollab || !selShift) return;
        setAssigning(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/shifts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    action: 'assign_shift',
                    collaborator_id: selCollab,
                    shift_id: selShift,
                    effective_from: effFrom,
                    rest_days: [0],
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error asignando turno.', 'error');
                return;
            }
            onNotify?.('Turno asignado correctamente.', 'success');
            void loadAll();
        } finally {
            setAssigning(false);
        }
    };

    const handleManualPunch = async () => {
        if (manualSaving) return;
        if (!selCollab || manualReason.trim().length < 3) {
            onNotify?.('Selecciona colaborador e ingresa motivo de regularización.', 'warning');
            return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(manualDate) || !/^\d{2}:\d{2}$/.test(manualTime)) {
            onNotify?.('Indica una fecha y hora válidas para la regularización.', 'warning');
            return;
        }
        setManualSaving(true);
        try {
            const capturedIso = new Date(`${manualDate}T${manualTime}:00-05:00`).toISOString();
            const token = await getToken();
            const res = await fetch('/api/hr/biometrics/punch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    client_event_id: crypto.randomUUID(),
                    collaborator_id: selCollab,
                    punch_type: manualPunchType,
                    captured_at_client: capturedIso,
                    method: 'manual_hr',
                    manual_reason: manualReason.trim(),
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error registrando marcación manual.', 'error');
                return;
            }
            onNotify?.('Marcación manual registrada y auditada.', 'success');
            setManualReason('');
            void loadAll();
        } finally {
            setManualSaving(false);
        }
    };

    const handleApprovePunch = async (punchId: string, status: 'approved' | 'rejected') => {
        if (approvingId) return;
        setApprovingId(punchId);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/biometrics/punch', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    punch_id: punchId,
                    verification_status: status,
                    manual_reason: status === 'approved' ? 'Validado por RH' : 'Rechazado por RH',
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                onNotify?.(data.error || 'Error actualizando marcación.', 'error');
                return;
            }
            onNotify?.(`Marcación ${status === 'approved' ? 'aprobada' : 'rechazada'}.`, 'success');
            void loadAll();
        } finally {
            setApprovingId(null);
        }
    };

    const handleViewEvidence = async (path: string) => {
        const token = await getToken();
        const res = await fetch(`/api/hr/biometrics/evidence?path=${encodeURIComponent(path)}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.signedUrl) {
            onNotify?.(data?.error || 'No se pudo cargar la evidencia fotográfica.', 'error');
            return;
        }
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.9rem 1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Clock size={18} color="#0D7A57" />
                    <strong style={{ fontSize: '0.92rem', color: '#0F172A' }}>Control de Asistencia Biométrica & Turnos</strong>
                    <a
                        href="/display/biometria"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontSize: '0.75rem', fontWeight: 700, color: '#065F46', backgroundColor: '#ECFDF5', padding: '6px 12px', borderRadius: '999px', textDecoration: 'none', border: '1px solid #A7F3D0' }}
                    >
                        Abrir Estación Biométrica
                    </a>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                        type="date"
                        value={workDate}
                        onChange={(e) => setWorkDate(e.target.value)}
                        style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', fontWeight: 700 }}
                    />
                    <button
                        type="button"
                        onClick={() => setOnlyOdd((v) => !v)}
                        style={{
                            padding: '6px 10px',
                            borderRadius: '8px',
                            border: onlyOdd ? '1.5px solid #D97706' : '1px solid #CBD5E1',
                            backgroundColor: onlyOdd ? '#FEF3C7' : '#FFFFFF',
                            color: onlyOdd ? '#92400E' : '#475569',
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        Solo Marcaciones Impares
                    </button>
                </div>
            </div>

            {canOperate && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1rem' }}>
                    <form onSubmit={handleAssignShift} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Calendar size={15} color="#0D7A57" /> Asignar Turno
                        </div>
                        <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>Colaborador</label>
                        <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="">Seleccionar colaborador...</option>
                            {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                        </select>
                        <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>Turno</label>
                        <select value={selShift} onChange={(e) => setSelShift(e.target.value)} style={{ minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                        <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>Vigente desde</label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <input type="date" value={effFrom} onChange={(e) => setEffFrom(e.target.value)} style={{ flex: 1, minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }} />
                            <button type="submit" disabled={assigning} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '40px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: assigning ? 'not-allowed' : 'pointer', opacity: assigning ? 0.6 : 1 }}>
                                <Plus size={14} /> Asignar
                            </button>
                        </div>
                    </form>

                    <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <AlertTriangle size={15} color="#D97706" /> Regularización Manual / Salida Pendiente
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: '8px' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Colaborador</label>
                                <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                    <option value="">Colaborador...</option>
                                    {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                                </select>
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Tipo de marca</label>
                                <select value={manualPunchType} onChange={(e) => setManualPunchType(e.target.value as any)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                                    <option value="clock_in">Entrada</option>
                                    <option value="lunch_out">Salida almuerzo</option>
                                    <option value="lunch_in">Regreso almuerzo</option>
                                    <option value="break_out">Salida descanso</option>
                                    <option value="break_in">Regreso descanso</option>
                                    <option value="clock_out">Salida</option>
                                </select>
                            </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Fecha</label>
                                <input type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Hora (Bogotá)</label>
                                <input type="time" value={manualTime} onChange={(e) => setManualTime(e.target.value)} style={{ width: '100%', minHeight: '40px', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', boxSizing: 'border-box' }} />
                            </div>
                        </div>
                        <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#334155' }}>Motivo de regularización</label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <input
                                type="text"
                                value={manualReason}
                                onChange={(e) => setManualReason(e.target.value)}
                                placeholder="Motivo obligatorio en auditoría..."
                                style={{ flex: 1, minHeight: '40px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}
                            />
                            <button type="button" disabled={manualSaving} onClick={() => void handleManualPunch()} style={{ minHeight: '40px', backgroundColor: manualSaving ? '#94A3B8' : '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: manualSaving ? 'not-allowed' : 'pointer' }}>
                                {manualSaving ? 'Registrando...' : 'Registrar'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={punchSort.sort} onToggle={punchSort.toggleSort} />
                            <HrSortableTh label="Tipo Marca" sortKey="type" sort={punchSort.sort} onToggle={punchSort.toggleSort} />
                            <HrSortableTh label="Método" sortKey="method" sort={punchSort.sort} onToggle={punchSort.toggleSort} />
                            <HrSortableTh label="Hora Efectiva" sortKey="time" sort={punchSort.sort} onToggle={punchSort.toggleSort} />
                            <HrSortableTh label="Estado" sortKey="status" sort={punchSort.sort} onToggle={punchSort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={6} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando marcaciones...</td></tr>
                        ) : punchSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={6} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin marcaciones para {workDate}.</td></tr>
                        ) : punchSort.sortedRows.map((p) => (
                            <tr key={p.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>{p.collaborators?.contact_name || p.collaborator_id}</td>
                                <td style={{ padding: '8px 12px' }}>{formatPunchTypeLabel(p.punch_type)}</td>
                                <td style={{ padding: '8px 12px' }}>{formatPunchMethodLabel(p.method)}</td>
                                <td style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>{new Date(p.effective_at).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })}</td>
                                <td style={{ padding: '8px 12px' }}>
                                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontWeight: 800, fontSize: '0.7rem', backgroundColor: p.is_odd_unresolved || p.verification_status === 'pending_review' ? '#FEF3C7' : '#ECFDF5', color: p.is_odd_unresolved || p.verification_status === 'pending_review' ? '#92400E' : '#065F46' }}>
                                        {formatPunchStatusLabel(p.verification_status, p.is_odd_unresolved)}
                                    </span>
                                </td>
                                <td style={{ padding: '8px 12px', display: 'flex', gap: '6px' }}>
                                    {p.evidence_photo_path && (
                                        <button type="button" onClick={() => void handleViewEvidence(p.evidence_photo_path)} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: 'pointer', fontSize: '0.72rem' }}>
                                            <Eye size={12} /> Foto
                                        </button>
                                    )}
                                    {canOperate && p.verification_status === 'pending_review' && (
                                        <button type="button" disabled={approvingId === p.id} onClick={() => void handleApprovePunch(p.id, 'approved')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '6px', border: 'none', backgroundColor: approvingId === p.id ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', cursor: approvingId === p.id ? 'not-allowed' : 'pointer', fontSize: '0.72rem', fontWeight: 700 }}>
                                            <CheckCircle2 size={12} /> {approvingId === p.id ? 'Aprobando...' : 'Aprobar'}
                                        </button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {assignments.length > 0 && (
                <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', fontSize: '0.78rem', color: '#334155' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>Turnos vigentes ({assignments.length})</div>
                        {assignments.length > 12 && (
                            <button type="button" onClick={() => setShowAllAssignments((v) => !v)} style={{ border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', borderRadius: '6px', padding: '4px 10px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer' }}>
                                {showAllAssignments ? 'Ver menos (12)' : `Ver todos (${assignments.length})`}
                            </button>
                        )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.5rem' }}>
                        {(showAllAssignments ? assignments : assignments.slice(0, 12)).map((a, idx) => (
                            <div key={a.id || idx} style={{ padding: '6px 10px', borderRadius: '8px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
                                <span style={{ fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.collaborators?.contact_name || 'Colaborador'}</span>
                                <span style={{ fontWeight: 800, color: '#065F46', whiteSpace: 'nowrap' }}>{a.hr_shifts?.name || a.hr_shifts?.code}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
