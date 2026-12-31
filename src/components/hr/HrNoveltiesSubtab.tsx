'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { FileWarning, CheckCircle2, XCircle, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatApprovalStatusLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify?: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const NOVELTY_LABELS: Record<string, string> = {
    incapacity_eps: 'Incapacidad EPS',
    incapacity_arl: 'Incapacidad ARL',
    paid_leave: 'Licencia Remunerada',
    unpaid_leave: 'Licencia No Remunerada',
    bereavement_leave: 'Licencia de Luto',
    maternity_paternity_leave: 'Maternidad / Paternidad',
    unjustified_absence: 'Ausencia Injustificada',
    vacation: 'Vacaciones Disfrutadas',
    salaried_bonus: 'Bono Salarial',
    non_salaried_bonus: 'Bono no salarial',
    other_deduction: 'Otro Descuento Autorizado',
    payroll_advance: 'Adelanto de Nómina',
    inventory_shortage_deduction: 'Faltante de Inventario',
    route_shortage_deduction: 'Faltante en Ruta',
};

const MONETARY_DEDUCTION_TYPES = new Set([
    'other_deduction',
    'payroll_advance',
    'inventory_shortage_deduction',
    'route_shortage_deduction',
]);

function parseCopInput(raw: string): number {
    const cleaned = String(raw || '').trim().replace(/\s+/g, '');
    if (!cleaned) return 0;
    if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
        return Number(cleaned.replace(/\./g, '')) || 0;
    }
    if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
        return Number(cleaned.replace(/,/g, '')) || 0;
    }
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
        return Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return Number(cleaned.replace(/,/g, '')) || 0;
}

export default function HrNoveltiesSubtab({ hrRole, onNotify }: Props) {
    const canCreate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const canApprove = hrRole === 'admin' || hrRole === 'manager';

    const [novelties, setNovelties] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<Array<{ id: string; contact_name: string }>>([]);
    const [loading, setLoading] = useState(true);

    const [selCollab, setSelCollab] = useState('');
    const [noveltyType, setNoveltyType] = useState('incapacity_eps');
    const [startDate, setStartDate] = useState(getBogotaDateString());
    const [endDate, setEndDate] = useState(getBogotaDateString());
    const [daysStr, setDaysStr] = useState('1');
    const [amountStr, setAmountStr] = useState('0');
    const [notes, setNotes] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [decidingId, setDecidingId] = useState<string | null>(null);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [nRes, cRes] = await Promise.all([
                fetch('/api/hr/novelties', { headers }),
                fetch('/api/hr/collaborators?includeRetired=false', { headers }),
            ]);
            const [nJson, cJson] = await Promise.all([nRes.json(), cRes.json()]);
            if (nJson.success) setNovelties(nJson.novelties || []);
            if (cJson.success) setCollabs(cJson.collaborators || []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const novSort = useTriStateSort(novelties, {
        name: (n) => n.collaborators?.contact_name || n.collaborator_id,
        type: (n) => NOVELTY_LABELS[n.novelty_type] || n.novelty_type,
        start: (n) => n.start_date,
        days: (n) => Number(n.days || 0),
        amount: (n) => Number(n.amount_cop || 0),
        status: (n) => n.status,
    });

    const isMonetaryDeduction = MONETARY_DEDUCTION_TYPES.has(noveltyType);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submitting) return;
        if (!selCollab) {
            onNotify?.('Selecciona un colaborador.', 'warning');
            return;
        }
        const parsedAmount = Math.round(parseCopInput(amountStr));
        if (isMonetaryDeduction && parsedAmount < 1) {
            onNotify?.('Ingresa un valor en COP mayor o igual a $1.', 'warning');
            return;
        }
        setSubmitting(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/novelties', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    collaborator_id: selCollab,
                    novelty_type: noveltyType,
                    start_date: startDate,
                    end_date: endDate,
                    days: isMonetaryDeduction ? 0 : (parseFloat(daysStr.replace(',', '.')) || 0),
                    amount_cop: parsedAmount,
                    notes: notes.trim() || undefined,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify?.(data.error || 'Error registrando novedad.', 'error');
                return;
            }
            onNotify?.('Novedad radicada.', 'success');
            setAmountStr('0');
            setNotes('');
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
            const res = await fetch('/api/hr/novelties', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ id, status }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                onNotify?.(data.error || 'No autorizado o error actualizando novedad.', 'error');
                return;
            }
            onNotify?.(`Novedad ${status === 'approved' ? 'aprobada' : 'rechazada'}.`, 'success');
            void loadAll();
        } finally {
            setDecidingId(null);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {canCreate && (
                <form onSubmit={handleCreate} style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px', alignItems: 'end' }}>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Colaborador</label>
                        <select value={selCollab} onChange={(e) => setSelCollab(e.target.value)} style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}>
                            <option value="">Seleccionar...</option>
                            {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Tipo Novedad</label>
                        <select
                            value={noveltyType}
                            onChange={(e) => {
                                const nextType = e.target.value;
                                setNoveltyType(nextType);
                                if (MONETARY_DEDUCTION_TYPES.has(nextType)) {
                                    setDaysStr('0');
                                }
                            }}
                            style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }}
                        >
                            {Object.entries(NOVELTY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Inicio / Fin</label>
                        <div style={{ display: 'flex', gap: '4px' }}>
                            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ width: '50%', padding: '6px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.75rem' }} />
                            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ width: '50%', padding: '6px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.75rem' }} />
                        </div>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Días / Valor COP</label>
                        <div style={{ display: 'flex', gap: '4px' }}>
                            <input
                                type="text"
                                inputMode="decimal"
                                disabled={isMonetaryDeduction}
                                value={isMonetaryDeduction ? '0' : daysStr}
                                onChange={(e) => setDaysStr(e.target.value.replace(/[^0-9.,]/g, ''))}
                                placeholder="Días"
                                style={{ width: '40%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right', backgroundColor: isMonetaryDeduction ? '#F1F5F9' : '#FFFFFF', color: isMonetaryDeduction ? '#64748B' : '#0F172A' }}
                            />
                            <input type="text" inputMode="decimal" value={amountStr} onChange={(e) => setAmountStr(e.target.value.replace(/[^0-9.,]/g, ''))} placeholder="COP" style={{ width: '60%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem', textAlign: 'right' }} />
                        </div>
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Nota</label>
                        <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Soporte / detalle..." style={{ width: '100%', padding: '7px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.8rem' }} />
                    </div>
                    <button type="submit" disabled={submitting} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', backgroundColor: submitting ? '#94A3B8' : '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: submitting ? 'not-allowed' : 'pointer' }}>
                        <Plus size={14} /> {submitting ? 'Radicando...' : 'Radicar Novedad'}
                    </button>
                </form>
            )}

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador" sortKey="name" sort={novSort.sort} onToggle={novSort.toggleSort} />
                            <HrSortableTh label="Tipo" sortKey="type" sort={novSort.sort} onToggle={novSort.toggleSort} />
                            <HrSortableTh label="Rango" sortKey="start" sort={novSort.sort} onToggle={novSort.toggleSort} />
                            <HrSortableTh label="Días" sortKey="days" sort={novSort.sort} onToggle={novSort.toggleSort} align="right" />
                            <HrSortableTh label="Monto COP" sortKey="amount" sort={novSort.sort} onToggle={novSort.toggleSort} align="right" />
                            <HrSortableTh label="Estado" sortKey="status" sort={novSort.sort} onToggle={novSort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acción</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando novedades...</td></tr>
                        ) : novSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={7} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}><FileWarning size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} />Sin novedades registradas.</td></tr>
                        ) : novSort.sortedRows.map((n) => (
                            <tr key={n.id}>
                                <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>{n.collaborators?.contact_name || n.collaborator_id}</td>
                                <td style={{ padding: '8px 12px' }}>{NOVELTY_LABELS[n.novelty_type] || n.novelty_type}</td>
                                <td style={{ padding: '8px 12px' }}>{n.start_date} → {n.end_date}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{n.days}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>${Number(n.amount_cop || 0).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px' }}>
                                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 800, backgroundColor: n.status === 'approved' || n.status === 'applied' ? '#ECFDF5' : n.status === 'rejected' ? '#FEE2E2' : '#FEF3C7', color: n.status === 'approved' || n.status === 'applied' ? '#065F46' : n.status === 'rejected' ? '#991B1B' : '#92400E' }}>
                                        {formatApprovalStatusLabel(n.status)}
                                    </span>
                                </td>
                                <td style={{ padding: '8px 12px', display: 'flex', gap: '6px' }}>
                                    {canApprove && n.status === 'pending' && (
                                        <>
                                            <button type="button" disabled={Boolean(decidingId)} onClick={() => void handleDecision(n.id, 'approved')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: decidingId ? 'not-allowed' : 'pointer', opacity: decidingId ? 0.6 : 1 }}>
                                                <CheckCircle2 size={12} /> Aprobar
                                            </button>
                                            <button type="button" disabled={Boolean(decidingId)} onClick={() => void handleDecision(n.id, 'rejected')} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: decidingId ? 'not-allowed' : 'pointer', opacity: decidingId ? 0.6 : 1 }}>
                                                <XCircle size={12} /> Rechazar
                                            </button>
                                        </>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
