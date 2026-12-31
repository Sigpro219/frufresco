'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
    Search, Plus, Users, AlertTriangle, Cake, CheckCircle2, Clock,
    ArrowUpDown, ArrowUp, ArrowDown, Eye, X, UserCheck, CreditCard, MapPin
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatContractTypeLabel, formatEmploymentStatusLabel } from '@/lib/hr/hrUiLabels';
import type { SiteRecord } from '@/lib/governance/sitesCatalog';
import type { CollaboratorBadgePrintData } from '@/lib/hr/hrGoldenPrint';
import HrCollaboratorDrawer, { type HrEffectiveRole } from './HrCollaboratorDrawer';

const HrCarnetPreviewModal = dynamic(() => import('./HrCarnetPreviewModal'), { ssr: false });

interface Props {
    hrRole: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

type PillFilter = 'all' | 'ready' | 'incomplete' | 'expiring' | 'birthdays' | 'no_access' | 'retiring';
type SortKey = 'contact_name' | 'role' | 'contract_type' | 'base_salary' | 'employment_status';

export default function HrEquipoTab({ hrRole, onNotify }: Props) {
    const canOperate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';

    const [collaborators, setCollaborators] = useState<any[]>([]);
    const [ssEntities, setSsEntities] = useState<any[]>([]);
    const [sites, setSites] = useState<SiteRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [includeRetired, setIncludeRetired] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [pillFilter, setPillFilter] = useState<PillFilter>('all');
    const [siteFilter, setSiteFilter] = useState<string>('all');
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [bulkSiteId, setBulkSiteId] = useState<string>('');
    const [bulkAssigning, setBulkAssigning] = useState(false);
    const [sortKey, setSortKey] = useState<SortKey>('contact_name');
    const [sortDir, setSortDir] = useState<'asc' | 'desc' | null>('asc');
    const [selectedCollabId, setSelectedCollabId] = useState<string | null>(null);
    const [batchCarnets, setBatchCarnets] = useState<CollaboratorBadgePrintData[] | null>(null);
    const [loadingCarnets, setLoadingCarnets] = useState(false);

    // Quick create modal
    const [showCreate, setShowCreate] = useState(false);
    const [creating, setCreating] = useState(false);
    const [newCollab, setNewCollab] = useState({
        contact_name: '',
        document_type: 'CC',
        document_id: '',
        role: 'OPERARIO',
        hire_date: getBogotaDateString(),
        contract_type: 'termino_indefinido',
        base_salary: '',
        site_id: '',
    });

    // Dynamic Sticky Docked 3-level measurement (0px gap)
    const toolbarRef = useRef<HTMLDivElement | null>(null);
    const [navTopPx, setNavTopPx] = useState(64);
    const [stickyTopPx, setStickyTopPx] = useState(118);

    useEffect(() => {
        const measure = () => {
            const nav = document.querySelector('header, nav');
            const navH = nav ? Math.round(nav.getBoundingClientRect().height) : 64;
            const barH = toolbarRef.current ? Math.round(toolbarRef.current.getBoundingClientRect().height) : 54;
            setNavTopPx(navH);
            setStickyTopPx(navH + barH);
        };
        measure();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        if (ro && toolbarRef.current) ro.observe(toolbarRef.current);
        window.addEventListener('resize', measure);
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            const res = await fetch(`/api/hr/collaborators?includeRetired=${includeRetired}`, {
                headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                cache: 'no-store',
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error cargando colaboradores');
            setCollaborators(json.collaborators || []);
            setSsEntities(json.socialSecurityEntities || []);
            setSites(Array.isArray(json.sites) ? json.sites : []);
        } catch (err: any) {
            onNotify(err?.message || 'Error cargando equipo', 'error');
        } finally {
            setLoading(false);
        }
    }, [includeRetired, onNotify]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    const counts = useMemo(() => {
        let activeCount = 0;
        let ready = 0;
        let incomplete = 0;
        let expiring = 0;
        let birthdays = 0;
        let no_access = 0;
        let retiring = 0;
        for (const c of collaborators) {
            if (c.employment_status !== 'retirado') activeCount++;
            if (c.payrollReady) ready++;
            else incomplete++;
            if ((c.docsSummary?.expiredCount || 0) + (c.docsSummary?.expiringSoonCount || 0) > 0) expiring++;
            if (c.birthdaySoon) birthdays++;
            if (!c.linkedProfile) no_access++;
            if (c.employment_status === 'retiro_en_proceso') retiring++;
        }
        return { all: collaborators.length, activeCount, ready, incomplete, expiring, birthdays, no_access, retiring };
    }, [collaborators]);

    const filteredRows = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const list = collaborators.filter((c) => {
            if (pillFilter === 'ready' && !c.payrollReady) return false;
            if (pillFilter === 'incomplete' && c.payrollReady) return false;
            if (pillFilter === 'expiring' && (c.docsSummary?.expiredCount || 0) + (c.docsSummary?.expiringSoonCount || 0) === 0) return false;
            if (pillFilter === 'birthdays' && !c.birthdaySoon) return false;
            if (pillFilter === 'no_access' && c.linkedProfile) return false;
            if (pillFilter === 'retiring' && c.employment_status !== 'retiro_en_proceso') return false;

            if (siteFilter === 'unassigned' && (c.site_id || (c.site && String(c.site).trim().length > 0))) return false;
            if (siteFilter !== 'all' && siteFilter !== 'unassigned' && c.site_id !== siteFilter) return false;

            if (!q) return true;
            if (q === '@incompleto') return !c.payrollReady;
            if (q === '@vence') return (c.docsSummary?.expiredCount || 0) + (c.docsSummary?.expiringSoonCount || 0) > 0;
            if (q === '@cumple') return Boolean(c.birthdaySoon);
            if (q === '@sin_acceso') return !c.linkedProfile;
            if (q === '@retiro') return c.employment_status === 'retiro_en_proceso';

            const haystack = `${c.contact_name || ''} ${c.document_id || ''} ${c.role || ''} ${c.cost_center || ''} ${c.site || ''} ${c.eps_name || ''}`.toLowerCase();
            return haystack.includes(q);
        });

        if (!sortDir) return list;
        return [...list].sort((a, b) => {
            const va = a[sortKey] ?? '';
            const vb = b[sortKey] ?? '';
            const cmp = sortKey === 'base_salary'
                ? Number(va) - Number(vb)
                : String(va).localeCompare(String(vb), 'es', { sensitivity: 'base' });
            return sortDir === 'asc' ? cmp : -cmp;
        });
    }, [collaborators, pillFilter, siteFilter, searchQuery, sortKey, sortDir]);

    const toggleSort = (key: SortKey) => {
        if (sortKey !== key) {
            setSortKey(key);
            setSortDir('asc');
            return;
        }
        setSortDir((prev) => (prev === 'asc' ? 'desc' : prev === 'desc' ? null : 'asc'));
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!canOperate) return;
        setCreating(true);
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            const res = await fetch('/api/hr/collaborators', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({
                    ...newCollab,
                    site_id: newCollab.site_id || null,
                    base_salary: Number(String(newCollab.base_salary).replace(',', '.')) || 0,
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error creando colaborador');
            onNotify('Colaborador creado correctamente.', 'success');
            setShowCreate(false);
            setNewCollab({ contact_name: '', document_type: 'CC', document_id: '', role: 'OPERARIO', hire_date: getBogotaDateString(), contract_type: 'termino_indefinido', base_salary: '', site_id: '' });
            await loadData();
        } catch (err: any) {
            onNotify(err?.message || 'Error creando colaborador', 'error');
        } finally {
            setCreating(false);
        }
    };

    const handleBulkAssignSite = async () => {
        if (!canOperate || selectedIds.length === 0) return;
        setBulkAssigning(true);
        try {
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            const res = await fetch('/api/hr/collaborators', {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({
                    action: 'bulk_assign_site',
                    collaborator_ids: selectedIds,
                    site_id: bulkSiteId || null,
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error asignando sede');
            onNotify(
                `Sede actualizada para ${json.updated_count ?? selectedIds.length} colaborador(es).`,
                'success'
            );
            setSelectedIds([]);
            await loadData();
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Error en asignación masiva de sede', 'error');
        } finally {
            setBulkAssigning(false);
        }
    };

    const thStyle: React.CSSProperties = {
        position: 'sticky',
        top: `${stickyTopPx}px`,
        zIndex: 15,
        backgroundColor: '#F1F5F9',
        color: '#0F172A',
        fontWeight: 800,
        fontSize: '0.72rem',
        textTransform: 'uppercase',
        padding: '10px 12px',
        borderBottom: '2px solid #CBD5E1',
        textAlign: 'left',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
    };

    const renderSortIcon = (key: SortKey) => {
        if (sortKey !== key || !sortDir) return <ArrowUpDown size={13} color="#64748B" />;
        return sortDir === 'asc' ? <ArrowUp size={13} color="#0F172A" /> : <ArrowDown size={13} color="#0F172A" />;
    };

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', overflow: 'visible', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Executive KPI Strip */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem' }}>
                {[
                    { id: 'all' as const, title: 'COLABORADORES ACTIVOS', value: counts.activeCount, color: '#0F172A', hint: 'Plantilla vigente' },
                    { id: 'ready' as const, title: 'LISTOS PARA NÓMINA', value: counts.ready, color: '#065F46', hint: 'Expediente completo' },
                    { id: 'expiring' as const, title: 'DOCUMENTOS POR VENCER', value: counts.expiring, color: counts.expiring > 0 ? '#B45309' : '#065F46', hint: 'Vencidos o próximos' },
                    { id: 'no_access' as const, title: 'SIN USUARIO DEL SISTEMA', value: counts.no_access, color: '#334155', hint: 'Pendientes de vincular' },
                ].map((kpi) => (
                    <button
                        key={kpi.id}
                        type="button"
                        onClick={() => setPillFilter(kpi.id)}
                        style={{
                            textAlign: 'left',
                            backgroundColor: '#FFFFFF',
                            border: pillFilter === kpi.id ? `2px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                            borderRadius: '12px',
                            padding: '1rem 1.15rem',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '4px',
                        }}
                    >
                        <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', letterSpacing: '0.03em' }}>{kpi.title}</span>
                        <span style={{ fontSize: '1.55rem', fontWeight: 900, color: kpi.color, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{kpi.value}</span>
                        <span style={{ fontSize: '0.72rem', color: '#64748B' }}>{kpi.hint}</span>
                    </button>
                ))}
            </div>

            {/* Sticky Level 2 Toolbar */}
            <div
                ref={toolbarRef}
                style={{
                    position: 'sticky',
                    top: `${navTopPx}px`,
                    zIndex: 20,
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '0.85rem 1rem',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.65rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flex: '1 1 280px' }}>
                    <div style={{ position: 'relative', flex: 1, maxWidth: '360px' }}>
                        <Search size={15} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Buscar por nombre, cédula o cargo..."
                            style={{ width: '100%', minHeight: '40px', padding: '7px 10px 7px 32px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', color: '#0F172A', boxSizing: 'border-box' }}
                        />
                    </div>
                    <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569', fontVariantNumeric: 'tabular-nums' }}>
                        ({filteredRows.length}/{collaborators.length})
                    </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {[
                        { id: 'all' as const, label: `Todos (${counts.all})` },
                        { id: 'ready' as const, label: `Listo Nómina (${counts.ready})` },
                        { id: 'incomplete' as const, label: `Incompleto (${counts.incomplete})` },
                        { id: 'expiring' as const, label: `Docs Vencen (${counts.expiring})` },
                        { id: 'birthdays' as const, label: `Cumpleaños (${counts.birthdays})` },
                        { id: 'no_access' as const, label: `Sin Acceso (${counts.no_access})` },
                        { id: 'retiring' as const, label: `En Retiro (${counts.retiring})` },
                    ].map((p) => (
                        <button
                            key={p.id}
                            type="button"
                            onClick={() => setPillFilter(p.id)}
                            style={{
                                minHeight: '40px',
                                padding: '6px 11px',
                                borderRadius: '999px',
                                fontSize: '0.74rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: pillFilter === p.id ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                                backgroundColor: pillFilter === p.id ? '#ECFDF5' : '#F8FAFC',
                                color: pillFilter === p.id ? '#065F46' : '#334155',
                            }}
                        >
                            {p.label}
                        </button>
                    ))}
                    <select
                        aria-label="Filtrar por sede"
                        value={siteFilter}
                        onChange={(e) => setSiteFilter(e.target.value)}
                        style={{
                            minHeight: '40px',
                            padding: '6px 10px',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            fontSize: '0.76rem',
                            fontWeight: 700,
                            color: '#0F172A',
                        }}
                    >
                        <option value="all">Todas las Sedes</option>
                        {sites.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                        <option value="unassigned">Sin sede asignada</option>
                    </select>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginLeft: '6px', cursor: 'pointer' }}>
                        <input type="checkbox" checked={includeRetired} onChange={(e) => setIncludeRetired(e.target.checked)} />
                        Ver retirados
                    </label>
                    <button
                        type="button"
                        disabled={loadingCarnets || filteredRows.length === 0}
                        onClick={async () => {
                            setLoadingCarnets(true);
                            try {
                                const { data: sessionData } = await supabase.auth.getSession();
                                const token = sessionData?.session?.access_token;
                                const res = await fetch(`/api/hr/collaborators?includeRetired=${includeRetired}&includePortraits=1`, {
                                    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                                    cache: 'no-store',
                                });
                                const json = await res.json().catch(() => null);
                                if (!res.ok || !json?.success) {
                                    throw new Error(json?.error || 'Error preparando carnets en lote');
                                }
                                const visibleIds = new Set(filteredRows.map((r) => r.id));
                                const rows = (json.collaborators || []).filter(
                                    (c: any) => visibleIds.has(c.id) && c.employment_status !== 'retirado'
                                );
                                setBatchCarnets(
                                    rows.map((c: any) => ({
                                        contact_name: c.contact_name || 'Colaborador',
                                        document_type: c.document_type,
                                        document_id: c.document_id,
                                        role: c.role,
                                        site: c.site,
                                        blood_type: c.blood_type,
                                        eps_name: c.eps_name,
                                        arl_name: c.arl_name,
                                        emergency_contact_name: c.emergency_contact_name,
                                        emergency_contact_phone: c.emergency_contact_phone,
                                        qr_token: c.qr_token,
                                        portrait_url: c.portrait_signed_url || null,
                                        has_real_photo: Boolean(c.portrait_signed_url),
                                    }))
                                );
                            } catch (err: any) {
                                onNotify(err?.message || 'Error preparando carnets en lote', 'error');
                            } finally {
                                setLoadingCarnets(false);
                            }
                        }}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '44px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #0D7A57', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                    >
                        <CreditCard size={15} /> {loadingCarnets ? 'Cargando...' : 'Carnets (Lote)'}
                    </button>
                    {canOperate && (
                        <button
                            type="button"
                            onClick={() => setShowCreate(true)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '44px', padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                            <Plus size={15} /> Nuevo Colaborador
                        </button>
                    )}
                </div>
            </div>

            {/* Contextual Bulk Site Assignment Bar */}
            {canOperate && selectedIds.length > 0 && (
                <div
                    style={{
                        backgroundColor: '#ECFDF5',
                        border: `1px solid ${THEME.colors.primary}`,
                        borderRadius: '10px',
                        padding: '10px 14px',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                    }}
                >
                    <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#065F46', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <MapPin size={15} />
                        Asignar Sede Masivamente ({selectedIds.length} seleccionado{selectedIds.length === 1 ? '' : 's'})
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <select
                            aria-label="Sede destino masiva"
                            value={bulkSiteId}
                            onChange={(e) => setBulkSiteId(e.target.value)}
                            style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #0D7A57', backgroundColor: '#FFFFFF', fontSize: '0.8rem', fontWeight: 700, color: '#0F172A' }}
                        >
                            <option value="">-- Limpiar sede (Sin sede) --</option>
                            {sites.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                        </select>
                        <button
                            type="button"
                            disabled={bulkAssigning}
                            onClick={handleBulkAssignSite}
                            style={{ padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontSize: '0.8rem', fontWeight: 700, cursor: bulkAssigning ? 'wait' : 'pointer' }}
                        >
                            {bulkAssigning ? 'Aplicando...' : 'Aplicar Sede'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setSelectedIds([])}
                            style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', fontSize: '0.78rem', fontWeight: 700, color: '#334155', cursor: 'pointer' }}
                        >
                            Limpiar selección
                        </button>
                    </div>
                </div>
            )}

            {/* Table */}
            <div style={{ backgroundColor: '#FFFFFF', overflow: 'visible' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
                    <thead>
                        <tr>
                            {canOperate && (
                                <th style={{ ...thStyle, width: '36px', cursor: 'default' }}>
                                    <input
                                        type="checkbox"
                                        aria-label="Seleccionar colaboradores visibles"
                                        checked={
                                            filteredRows.filter((r) => r.employment_status !== 'retirado').length > 0 &&
                                            filteredRows
                                                .filter((r) => r.employment_status !== 'retirado')
                                                .every((r) => selectedIds.includes(r.id))
                                        }
                                        onChange={(e) => {
                                            const activeVisible = filteredRows
                                                .filter((r) => r.employment_status !== 'retirado')
                                                .map((r) => r.id);
                                            setSelectedIds(e.target.checked ? activeVisible : []);
                                        }}
                                    />
                                </th>
                            )}
                            <th style={thStyle} onClick={() => toggleSort('contact_name')}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Colaborador {renderSortIcon('contact_name')}</span>
                            </th>
                            <th style={thStyle} onClick={() => toggleSort('role')}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Cargo / Centro {renderSortIcon('role')}</span>
                            </th>
                            <th style={thStyle} onClick={() => toggleSort('contract_type')}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Contrato {renderSortIcon('contract_type')}</span>
                            </th>
                            <th style={{ ...thStyle, textAlign: 'right' }} onClick={() => toggleSort('base_salary')}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Salario Base {renderSortIcon('base_salary')}</span>
                            </th>
                            <th style={thStyle}>Semáforo & Docs</th>
                            <th style={thStyle} onClick={() => toggleSort('employment_status')}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Estado {renderSortIcon('employment_status')}</span>
                            </th>
                            <th style={{ ...thStyle, textAlign: 'right', cursor: 'default' }}>Expediente</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={canOperate ? 8 : 7} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B' }}>Cargando directorio de Talento Humano...</td></tr>
                        ) : filteredRows.length === 0 ? (
                            <tr><td colSpan={canOperate ? 8 : 7} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B' }}>No hay colaboradores que coincidan con el filtro.</td></tr>
                        ) : filteredRows.map((c) => (
                            <tr key={c.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                {canOperate && (
                                    <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9' }}>
                                        <input
                                            type="checkbox"
                                            disabled={c.employment_status === 'retirado'}
                                            aria-label={`Seleccionar ${c.contact_name}`}
                                            checked={selectedIds.includes(c.id)}
                                            onChange={(e) => {
                                                setSelectedIds((prev) =>
                                                    e.target.checked
                                                        ? [...prev, c.id]
                                                        : prev.filter((id) => id !== c.id)
                                                );
                                            }}
                                        />
                                    </td>
                                )}
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9' }}>
                                    <div style={{ fontWeight: 700, fontSize: '0.85rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        {c.contact_name}
                                        {c.birthdaySoon && <Cake size={14} color="#EC4899" />}
                                    </div>
                                    <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                        {c.document_type || 'CC'} {c.document_id || 'Sin doc.'} · {c.linkedProfile ? c.linkedProfile.email : 'Sin acceso web'}
                                    </div>
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9', fontSize: '0.82rem', color: '#334155' }}>
                                    <div style={{ fontWeight: 600 }}>{c.role}</div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '2px' }}>
                                        <span style={{ fontSize: '0.72rem', color: '#64748B' }}>{c.cost_center || 'OPERACIONES'}</span>
                                        {c.site ? (
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 7px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 700, backgroundColor: '#ECFDF5', color: '#065F46' }}>
                                                <MapPin size={10} /> {c.site}
                                            </span>
                                        ) : (
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 7px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 700, backgroundColor: '#FEF3C7', color: '#92400E' }}>
                                                Sin sede
                                            </span>
                                        )}
                                    </div>
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9', fontSize: '0.8rem', color: '#334155' }}>
                                    {formatContractTypeLabel(c.contract_type, c.apprenticeship_stage)}
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9', textAlign: 'right', fontWeight: 700, fontSize: '0.84rem', fontVariantNumeric: 'tabular-nums', color: '#0F172A' }}>
                                    {c.base_salary === null || c.base_salary === undefined || hrRole === 'assistant'
                                        ? 'Reservado'
                                        : `$${Math.round(Number(c.base_salary) || 0).toLocaleString('es-CO')}`}
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9' }}>
                                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '999px', fontSize: '0.71rem', fontWeight: 700, backgroundColor: c.payrollReady ? '#DCFCE7' : '#FEF3C7', color: c.payrollReady ? '#166534' : '#92400E' }}>
                                            {c.payrollReady ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                                            {c.payrollReady ? 'Listo Nómina' : `Faltan ${c.payrollMissingFields?.length || 0}`}
                                        </span>
                                        {(c.docsSummary?.expiredCount || 0) > 0 && (
                                            <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.71rem', fontWeight: 700, backgroundColor: '#FEE2E2', color: '#991B1B' }}>
                                                {c.docsSummary.expiredCount} vencido(s)
                                            </span>
                                        )}
                                    </div>
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9', fontSize: '0.78rem', fontWeight: 700, color: c.employment_status === 'retirado' ? '#DC2626' : c.employment_status === 'retiro_en_proceso' ? '#B45309' : '#065F46' }}>
                                    {formatEmploymentStatusLabel(c.employment_status)}
                                </td>
                                <td style={{ padding: '10px 12px', borderBottom: '1px solid #F1F5F9', textAlign: 'right' }}>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedCollabId(c.id)}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minHeight: '44px', padding: '5px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}
                                    >
                                        <Eye size={13} /> Abrir 360°
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {selectedCollabId && (
                <HrCollaboratorDrawer
                    collaboratorId={selectedCollabId}
                    hrRole={hrRole}
                    socialSecurityEntities={ssEntities}
                    sites={sites}
                    onClose={() => setSelectedCollabId(null)}
                    onSaved={loadData}
                    onNotify={onNotify}
                />
            )}

            {showCreate && (
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.6)', zIndex: 9500, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <form onSubmit={handleCreate} style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', padding: '1.25rem', width: 'min(460px, 100%)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0F172A' }}>Alta Rápida de Colaborador</h3>
                            <button type="button" onClick={() => setShowCreate(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><X size={18} /></button>
                        </div>
                        <input required placeholder="Nombre completo *" value={newCollab.contact_name} onChange={(e) => setNewCollab({ ...newCollab, contact_name: e.target.value })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }} />
                        <div style={{ display: 'grid', gridTemplateColumns: '100px 1fr', gap: '0.5rem' }}>
                            <select value={newCollab.document_type} onChange={(e) => setNewCollab({ ...newCollab, document_type: e.target.value })} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1' }}>
                                <option value="CC">CC</option><option value="CE">CE</option><option value="PPT">PPT</option>
                            </select>
                            <input required placeholder="Número documento *" value={newCollab.document_id} onChange={(e) => setNewCollab({ ...newCollab, document_id: e.target.value })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }} />
                        </div>
                        <input required placeholder="Cargo *" value={newCollab.role} onChange={(e) => setNewCollab({ ...newCollab, role: e.target.value })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }} />
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                            <input type="date" required value={newCollab.hire_date} onChange={(e) => setNewCollab({ ...newCollab, hire_date: e.target.value })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }} />
                            <select value={newCollab.contract_type} onChange={(e) => setNewCollab({ ...newCollab, contract_type: e.target.value })} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1' }}>
                                <option value="termino_indefinido">Indefinido</option><option value="aprendizaje">Aprendizaje SENA</option>
                            </select>
                        </div>
                        <input type="text" inputMode="decimal" placeholder="Salario base mensual (COP)" value={newCollab.base_salary} onChange={(e) => setNewCollab({ ...newCollab, base_salary: e.target.value.replace(/[^0-9.]/g, '') })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }} />
                        <select value={newCollab.site_id} onChange={(e) => setNewCollab({ ...newCollab, site_id: e.target.value })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1' }}>
                            <option value="">-- Sede / Planta (opcional) --</option>
                            {sites.map((s) => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                        </select>
                        <button type="submit" disabled={creating} style={{ padding: '9px 14px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}>
                            {creating ? 'Creando...' : 'Crear Colaborador'}
                        </button>
                    </form>
                </div>
            )}
            {batchCarnets && batchCarnets.length > 0 && (
                <HrCarnetPreviewModal
                    open={true}
                    onClose={() => setBatchCarnets(null)}
                    items={batchCarnets}
                />
            )}
        </div>
    );
}
