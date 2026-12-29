'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export default function HrAuditLogsSubtab() {
    const [logs, setLogs] = useState<any[]>([]);
    const [modFilter, setModFilter] = useState<string>('ALL');
    const [loading, setLoading] = useState(true);

    const loadLogs = useCallback(async () => {
        setLoading(true);
        try {
            const token = (await supabase.auth.getSession()).data.session?.access_token || '';
            const qs = modFilter !== 'ALL' ? `?module=${modFilter}` : '';
            const res = await fetch(`/api/hr/audit-logs${qs}`, { headers: { Authorization: `Bearer ${token}` } });
            const data = await res.json();
            if (data.success) setLogs(data.logs || []);
        } finally {
            setLoading(false);
        }
    }, [modFilter]);

    useEffect(() => {
        void loadLogs();
    }, [loadLogs]);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '0.85rem 1rem', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <ShieldCheck size={18} color="#0D7A57" />
                    <strong style={{ fontSize: '0.9rem', color: '#0F172A' }}>Auditoría Forense Talento Humano & Nómina</strong>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                    <select value={modFilter} onChange={(e) => setModFilter(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem', fontWeight: 700 }}>
                        <option value="ALL">Todos (HR / Nómina / Biometría / Seg.)</option>
                        <option value="HR">HR</option>
                        <option value="PAYROLL">PAYROLL</option>
                        <option value="BIOMETRICS">BIOMETRICS</option>
                        <option value="SECURITY">SECURITY</option>
                        <option value="SETTINGS">SETTINGS</option>
                    </select>
                    <button type="button" onClick={() => void loadLogs()} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 700 }}>
                        <RefreshCw size={13} /> Refrescar
                    </button>
                </div>
            </div>

            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.76rem' }}>
                    <thead>
                        <tr>
                            {['Fecha (Bogotá)', 'Módulo', 'Acción', 'Actor', 'Detalle'].map((h) => (
                                <th key={h} style={{ backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, fontSize: '0.7rem', textAlign: 'left', padding: '9px 10px', borderBottom: '2px solid #CBD5E1' }}>
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={5} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Cargando bitácora...</td></tr>
                        ) : logs.length === 0 ? (
                            <tr><td colSpan={5} style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B' }}>Sin eventos registrados.</td></tr>
                        ) : logs.map((l) => (
                            <tr key={l.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                <td style={{ padding: '7px 10px', whiteSpace: 'nowrap' }}>{new Date(l.created_at).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</td>
                                <td style={{ padding: '7px 10px', fontWeight: 800 }}>{l.module}</td>
                                <td style={{ padding: '7px 10px', fontWeight: 700 }}>{l.action}</td>
                                <td style={{ padding: '7px 10px' }}>{l.collaborator_name || 'Sistema'}</td>
                                <td style={{ padding: '7px 10px', maxWidth: '420px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    <code>{JSON.stringify(l.details)}</code>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
