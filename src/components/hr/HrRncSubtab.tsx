'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatRncStatusLabel } from '@/lib/hr/hrUiLabels';
import { HrSortableTh, useTriStateSort } from './HrSortableTh';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrRncSubtab({ hrRole, onNotify }: Props) {
    const canManage = hrRole === 'admin' || hrRole === 'manager';
    const [items, setItems] = useState<any[]>([]);
    const [collabs, setCollabs] = useState<Array<{ id: string; contact_name: string }>>([]);
    const [loading, setLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [patchingId, setPatchingId] = useState<string | null>(null);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const headers = { Authorization: `Bearer ${token}` };
            const [rRes, cRes] = await Promise.all([
                fetch('/api/hr/rnc-deductions', { headers }),
                fetch('/api/hr/collaborators?includeRetired=false', { headers }),
            ]);
            const [rJson, cJson] = await Promise.all([rRes.json(), cRes.json()]);
            if (rJson.success) setItems(rJson.items || []);
            if (cJson.success) setCollabs(cJson.collaborators || []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const rncSort = useTriStateSort(items, {
        name: (it) => it.collaborators?.contact_name || it.raw_entity_label || '',
        date: (it) => it.incident_date,
        amount: (it) => Number(it.original_amount_cop || 0),
        status: (it) => it.status,
    });

    const handleSync = async () => {
        setSyncing(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/rnc-deductions', {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok) {
                onNotify(`Sincronizados ${data.syncedCount || 0} registros RNC desde PQRS.`, 'success');
                void loadAll();
            } else {
                onNotify(data.error || 'Error sincronizando PQRS.', 'error');
            }
        } finally {
            setSyncing(false);
        }
    };

    const handlePatch = async (payload: Record<string, any>, okMsg: string) => {
        if (patchingId) return;
        setPatchingId(String(payload.rnc_id || payload.id || 'patch'));
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/rnc-deductions', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                onNotify(data.error || 'Error actualizando RNC.', 'error');
                return;
            }
            onNotify(okMsg, 'success');
            void loadAll();
        } finally {
            setPatchingId(null);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem' }}>
                <strong style={{ fontSize: '0.9rem', color: '#0F172A' }}>Bandeja de Cobros RNC / PQRS</strong>
                {(hrRole === 'admin' || hrRole === 'manager') && (
                    <button type="button" disabled={syncing} onClick={() => void handleSync()} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}>
                        <RefreshCw size={14} /> {syncing ? 'Sincronizando...' : 'Sincronizar PQRS'}
                    </button>
                )}
            </div>

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.8rem' }}>
                    <thead>
                        <tr>
                            <HrSortableTh label="Colaborador / Etiqueta" sortKey="name" sort={rncSort.sort} onToggle={rncSort.toggleSort} />
                            <HrSortableTh label="Fecha Incidente" sortKey="date" sort={rncSort.sort} onToggle={rncSort.toggleSort} />
                            <HrSortableTh label="Original COP" sortKey="amount" sort={rncSort.sort} onToggle={rncSort.toggleSort} align="right" />
                            <HrSortableTh label="Estado" sortKey="status" sort={rncSort.sort} onToggle={rncSort.toggleSort} />
                            <th style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.72rem', textAlign: 'left', padding: '10px 12px', borderBottom: '2px solid #CBD5E1' }}>Acciones Jefe TH</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={5} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando cobros RNC...</td></tr>
                        ) : rncSort.sortedRows.length === 0 ? (
                            <tr><td colSpan={5} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin cobros RNC pendientes.</td></tr>
                        ) : rncSort.sortedRows.map((it) => (
                            <tr key={it.id}>
                                <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0F172A' }}>
                                    {it.collaborators?.contact_name || (
                                        <span style={{ color: '#B45309' }}>Sin asignar: {it.raw_entity_label}</span>
                                    )}
                                </td>
                                <td style={{ padding: '8px 12px', fontVariantNumeric: 'tabular-nums' }}>{it.incident_date}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800 }}>${Number(it.original_amount_cop).toLocaleString('es-CO')}</td>
                                <td style={{ padding: '8px 12px' }}>
                                    <span style={{ padding: '3px 9px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 800, backgroundColor: it.status === 'approved_for_payroll' || it.status === 'applied' ? '#ECFDF5' : '#FEF3C7', color: it.status === 'approved_for_payroll' || it.status === 'applied' ? '#065F46' : '#92400E' }}>
                                        {formatRncStatusLabel(it.status)}
                                    </span>
                                </td>
                                <td style={{ padding: '8px 12px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    {canManage && it.status === 'pending_collaborator_map' && (
                                        <select
                                            defaultValue=""
                                            onChange={(e) => {
                                                if (e.target.value) {
                                                    void handlePatch({ action: 'map_collaborator', rnc_id: it.id, collaborator_id: e.target.value }, 'Colaborador mapeado.');
                                                }
                                            }}
                                            style={{ padding: '4px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.74rem' }}
                                        >
                                            <option value="">Asignar colaborador...</option>
                                            {collabs.map((c) => <option key={c.id} value={c.id}>{c.contact_name}</option>)}
                                        </select>
                                    )}
                                    {canManage && (it.status === 'pending_hr_review' || it.status === 'postponed') && (
                                        <>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'approve_for_payroll', rnc_id: it.id, approved_amount_cop: Number(it.original_amount_cop) }, 'Aprobado para nómina.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                <CheckCircle2 size={12} /> Aprobar
                                            </button>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'postpone', rnc_id: it.id, review_notes: 'Pospuesto a siguiente quincena' }, 'Pospuesto a siguiente quincena.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#D97706', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                <Clock size={12} /> Posponer
                                            </button>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'defer_to_loan', rnc_id: it.id, installments_count: 4, first_period_start: `${getBogotaDateString().slice(0, 7)}-01` }, 'Diferido a 4 cuotas.')} style={{ backgroundColor: '#1D4ED8', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                Diferir 4 cuotas
                                            </button>
                                            <button type="button" disabled={Boolean(patchingId)} onClick={() => void handlePatch({ action: 'waive', rnc_id: it.id, review_notes: 'Condonado por Jefe TH' }, 'Cobro condonado.')} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', backgroundColor: '#64748B', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '4px 8px', fontSize: '0.72rem', fontWeight: 700, cursor: patchingId ? 'not-allowed' : 'pointer', opacity: patchingId ? 0.6 : 1 }}>
                                                <XCircle size={12} /> Condonar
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
