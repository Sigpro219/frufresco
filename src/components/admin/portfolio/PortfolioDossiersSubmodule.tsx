'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertCircle,
    CheckCircle2,
    Clock,
    Edit2,
    Eye,
    FileSignature,
    Plus,
    Printer,
    Save,
    X,
} from 'lucide-react';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { matchesUniversalSearch } from '@/components/common/GalleryOmnibox';
import { getBogotaDateString } from '@/lib/dateUtils';

interface ClientRow {
    id: string;
    company_name?: string | null;
    razon_social?: string | null;
    nit?: string | null;
    address?: string | null;
    city?: string | null;
    department?: string | null;
    municipality?: string | null;
    phone?: string | null;
    contact_name?: string | null;
    contact_phone?: string | null;
    email?: string | null;
    role?: string | null;
}

interface DossierRecord {
    profile_id: string;
    razon_social?: string | null;
    nombre_comercial?: string | null;
    nit?: string | null;
    direccion?: string | null;
    ciudad_info?: string | null;
    departamento_info?: string | null;
    telefono?: string | null;
    rep_legal_nombre?: string | null;
    rep_legal_email?: string | null;
    rep_legal_celular?: string | null;
    cupo_solicitado?: number | null;
    cupo_aprobado?: number | null;
    plazo_aprobado?: number | null;
    aprobacion_empresa?: {
        cupo_aprobado?: number | null;
        plazo_aprobado?: number | null;
        fecha_aprobacion?: string | null;
        aprobado_por?: string | null;
        observaciones?: string | null;
    } | null;
}

interface PortfolioDossiersSubmoduleProps {
    canEdit: boolean;
    searchQuery: string;
    stickyTopPx?: number;
    refreshSignal?: number;
    onToast?: (toast: { type: 'success' | 'error' | 'warning' | 'info'; message: string }) => void;
}

const formatMoney = (amount: number) =>
    new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0,
    }).format(amount || 0);

export default function PortfolioDossiersSubmodule({
    canEdit,
    searchQuery,
    stickyTopPx = 156,
    refreshSignal = 0,
    onToast,
}: PortfolioDossiersSubmoduleProps) {
    const [b2bClients, setB2bClients] = useState<ClientRow[]>([]);
    const [dossiersMap, setDossiersMap] = useState<Record<string, DossierRecord>>({});
    const [loading, setLoading] = useState(true);
    const [statusFilter, setStatusFilter] = useState<'all' | 'aprobado' | 'radicado' | 'pendiente'>('all');

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editingClient, setEditingClient] = useState<ClientRow | null>(null);
    const [isNewClientMode, setIsNewClientMode] = useState(false);
    const [selectedExistingId, setSelectedExistingId] = useState('');
    const [formState, setFormState] = useState({
        nombre_comercial: '',
        razon_social: '',
        nit: '',
        direccion: '',
        ciudad_info: '',
        telefono: '',
        rep_legal_nombre: '',
        rep_legal_email: '',
        rep_legal_celular: '',
        cupo_solicitado: 0,
        cupo_aprobado: 0,
        plazo_aprobado: 0,
    });

    const loadDossiers = useCallback(async () => {
        setLoading(true);
        try {
            const [clientsRes, dossiersRes] = await Promise.all([
                fetchAllRows<ClientRow>((from, to) =>
                    supabase
                        .from('profiles')
                        .select('id, company_name, razon_social, nit, address, city, department, municipality, phone, contact_name, contact_phone, email, role')
                        .in('role', ['b2b_client', 'b2b_lead', 'client'])
                        .order('company_name', { ascending: true })
                        .order('id', { ascending: true })
                        .range(from, to)
                ),
                supabase.from('client_credit_dossiers').select('*'),
            ]);
            if (clientsRes.error) throw clientsRes.error;
            if (dossiersRes.error) throw dossiersRes.error;

            setB2bClients(clientsRes.data || []);
            const map: Record<string, DossierRecord> = {};
            for (const d of (dossiersRes.data || []) as DossierRecord[]) {
                map[d.profile_id] = d;
            }
            setDossiersMap(map);
        } catch (err) {
            console.error('Error fetching dossiers data:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadDossiers();
    }, [loadDossiers, refreshSignal]);

    const dossierCounts = useMemo(() => {
        let aprobados = 0;
        let radicados = 0;
        let pendientes = 0;
        for (const c of b2bClients) {
            const d = dossiersMap[c.id];
            if (!d) {
                pendientes++;
            } else if (Number(d.cupo_aprobado ?? d.aprobacion_empresa?.cupo_aprobado ?? 0) > 0) {
                aprobados++;
            } else {
                radicados++;
            }
        }
        return { aprobados, radicados, pendientes };
    }, [b2bClients, dossiersMap]);

    const filteredDossiers = useMemo(() => {
        return b2bClients.filter((client) => {
            const d = dossiersMap[client.id];
            const status = d
                ? Number(d.cupo_aprobado ?? d.aprobacion_empresa?.cupo_aprobado ?? 0) > 0
                    ? 'aprobado'
                    : 'radicado'
                : 'pendiente';
            if (statusFilter !== 'all' && status !== statusFilter) return false;
            if (!searchQuery) return true;
            return matchesUniversalSearch(
                client,
                searchQuery,
                (c) => [
                    c.company_name || '',
                    c.razon_social || '',
                    c.nit || '',
                    c.email || '',
                    c.phone || '',
                    c.contact_name || '',
                    status,
                ],
                (c) => c.nit
            );
        });
    }, [b2bClients, dossiersMap, statusFilter, searchQuery]);

    const openEditModal = (client: ClientRow) => {
        if (!canEdit) return;
        const existing = dossiersMap[client.id];
        setEditingClient(client);
        setIsNewClientMode(false);
        setSelectedExistingId(client.id);
        setFormState({
            nombre_comercial: existing?.nombre_comercial || client.company_name || '',
            razon_social: existing?.razon_social || client.razon_social || client.company_name || '',
            nit: existing?.nit || client.nit || '',
            direccion: existing?.direccion || client.address || '',
            ciudad_info: existing?.ciudad_info || client.city || '',
            telefono: existing?.telefono || client.phone || client.contact_phone || '',
            rep_legal_nombre: existing?.rep_legal_nombre || client.contact_name || '',
            rep_legal_email: existing?.rep_legal_email || client.email || '',
            rep_legal_celular: existing?.rep_legal_celular || client.contact_phone || '',
            cupo_solicitado: Number(existing?.cupo_solicitado || 0),
            cupo_aprobado: Number(existing?.cupo_aprobado ?? existing?.aprobacion_empresa?.cupo_aprobado ?? 0),
            plazo_aprobado: Number(existing?.plazo_aprobado ?? existing?.aprobacion_empresa?.plazo_aprobado ?? 0),
        });
        setIsModalOpen(true);
    };

    const openCreateModal = () => {
        if (!canEdit) return;
        setEditingClient(null);
        setIsNewClientMode(false);
        setSelectedExistingId('');
        setFormState({
            nombre_comercial: '',
            razon_social: '',
            nit: '',
            direccion: '',
            ciudad_info: '',
            telefono: '',
            rep_legal_nombre: '',
            rep_legal_email: '',
            rep_legal_celular: '',
            cupo_solicitado: 0,
            cupo_aprobado: 0,
            plazo_aprobado: 0,
        });
        setIsModalOpen(true);
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!canEdit || saving) return;
        setSaving(true);
        try {
            let targetProfileId = editingClient?.id || selectedExistingId;

            if (!editingClient) {
                if (!isNewClientMode) {
                    if (!targetProfileId) {
                        onToast?.({ type: 'warning', message: 'Selecciona un cliente B2B existente.' });
                        setSaving(false);
                        return;
                    }
                } else {
                    if (!formState.nombre_comercial.trim() || !formState.nit.trim()) {
                        onToast?.({ type: 'warning', message: 'Completa Nombre Comercial y NIT.' });
                        setSaving(false);
                        return;
                    }
                    const { data: newProf, error: profErr } = await supabase
                        .from('profiles')
                        .insert([
                            {
                                role: 'b2b_client',
                                company_name: formState.nombre_comercial.trim(),
                                razon_social: formState.razon_social.trim() || formState.nombre_comercial.trim(),
                                nit: formState.nit.trim(),
                                address: formState.direccion.trim(),
                                city: formState.ciudad_info.trim(),
                                phone: formState.telefono.trim(),
                                contact_name: formState.rep_legal_nombre.trim(),
                                contact_phone: formState.rep_legal_celular.trim(),
                                email: formState.rep_legal_email.trim(),
                                is_active: true,
                            },
                        ])
                        .select('id')
                        .single();
                    if (profErr) throw profErr;
                    targetProfileId = newProf.id;
                }
            }

            const existingRaw = dossiersMap[targetProfileId] || {};
            const { error } = await supabase.from('client_credit_dossiers').upsert(
                {
                    ...existingRaw,
                    profile_id: targetProfileId,
                    nombre_comercial: formState.nombre_comercial.trim(),
                    razon_social: formState.razon_social.trim(),
                    nit: formState.nit.trim(),
                    direccion: formState.direccion.trim(),
                    ciudad_info: formState.ciudad_info.trim(),
                    telefono: formState.telefono.trim(),
                    rep_legal_nombre: formState.rep_legal_nombre.trim(),
                    rep_legal_email: formState.rep_legal_email.trim(),
                    rep_legal_celular: formState.rep_legal_celular.trim(),
                    cupo_solicitado: Number(formState.cupo_solicitado || 0),
                    cupo_aprobado: Number(formState.cupo_aprobado || 0),
                    plazo_aprobado: Number(formState.plazo_aprobado || 0),
                    fecha_diligenciamiento: getBogotaDateString(),
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'profile_id' }
            );
            if (error) throw error;

            onToast?.({ type: 'success', message: 'Expediente B2B guardado exitosamente.' });
            setIsModalOpen(false);
            await loadDossiers();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error guardando expediente';
            onToast?.({ type: 'error', message: msg });
        } finally {
            setSaving(false);
        }
    };

    const thStyle: React.CSSProperties = {
        position: 'sticky',
        top: `${stickyTopPx}px`,
        zIndex: 30,
        backgroundColor: '#F8FAFC',
        borderBottom: `2px solid ${THEME.colors.border}`,
        padding: '0.5rem 0.75rem',
        fontSize: '0.62rem',
        fontWeight: 800,
        color: THEME.colors.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: '0.06em',
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '0.45rem 0.65rem',
        borderRadius: '8px',
        border: '1px solid #CBD5E1',
        fontSize: '0.78rem',
        color: '#0F172A',
        boxSizing: 'border-box',
    };

    return (
        <div style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', overflow: 'visible', boxShadow: '0 2px 8px rgba(0,0,0,0.03)' }}>
            <div style={{ padding: '0.75rem 1rem', borderBottom: `1px solid ${THEME.colors.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: '0.92rem', fontWeight: 900, margin: 0, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <FileSignature size={15} style={{ color: '#0D7A57' }} /> Fichas de Conocimiento y Pagarés B2B
                        </h2>
                        {!canEdit && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '999px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', color: '#475569', fontSize: '0.68rem', fontWeight: 700 }}>
                                <Eye size={11} /> Solo consulta
                            </span>
                        )}
                        <div style={{ display: 'inline-flex', gap: '3px', backgroundColor: '#F1F5F9', padding: '2px 4px', borderRadius: '6px' }}>
                            {[
                                { key: 'all' as const, label: `Todos (${b2bClients.length})`, activeBg: '#0F172A', color: '#64748B' },
                                { key: 'aprobado' as const, label: `Aprobados (${dossierCounts.aprobados})`, activeBg: '#059669', color: '#065F46' },
                                { key: 'radicado' as const, label: `Radicados (${dossierCounts.radicados})`, activeBg: '#D97706', color: '#92400E' },
                                { key: 'pendiente' as const, label: `Pendientes (${dossierCounts.pendientes})`, activeBg: '#64748B', color: '#475569' },
                            ].map((pill) => {
                                const active = statusFilter === pill.key;
                                return (
                                    <button
                                        key={pill.key}
                                        type="button"
                                        onClick={() => setStatusFilter(pill.key)}
                                        style={{
                                            border: 'none',
                                            padding: '2px 8px',
                                            borderRadius: '4px',
                                            fontSize: '0.65rem',
                                            fontWeight: active ? 800 : 600,
                                            backgroundColor: active ? pill.activeBg : 'transparent',
                                            color: active ? '#FFFFFF' : pill.color,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {pill.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <p style={{ margin: '2px 0 0 0', fontSize: '0.72rem', color: THEME.colors.textSecondary, fontWeight: 500 }}>
                        Gestión de límites de crédito, cupos solicitados y pagarés en blanco
                    </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <a
                        href="/admin/commercial/billing/print-credit/blank"
                        target="_blank"
                        rel="noreferrer"
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '0.4rem 0.75rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            color: '#334155',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            textDecoration: 'none',
                        }}
                    >
                        <Printer size={13} /> Formato en Blanco
                    </a>
                    {canEdit && (
                        <button
                            type="button"
                            onClick={openCreateModal}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '0.4rem 0.85rem',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: '#0D7A57',
                                color: '#FFFFFF',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                            }}
                        >
                            <Plus size={14} /> Nuevo Expediente
                        </button>
                    )}
                </div>
            </div>

            <div style={{ overflow: 'visible' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left', fontSize: '0.76rem' }}>
                    <thead>
                        <tr style={{ backgroundColor: '#F8FAFC' }}>
                            <th style={thStyle}>Cliente / Razón Social</th>
                            <th style={thStyle}>NIT</th>
                            <th style={thStyle}>Límite de Crédito</th>
                            <th style={thStyle}>Estado Ficha</th>
                            <th style={thStyle}>Cupo Solicitado</th>
                            <th style={{ ...thStyle, textAlign: 'right' }}>Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr>
                                <td colSpan={6} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.84rem' }}>
                                    Cargando fichas y expedientes B2B...
                                </td>
                            </tr>
                        ) : filteredDossiers.length === 0 ? (
                            <tr>
                                <td colSpan={6} style={{ padding: '2.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.84rem' }}>
                                    No se encontraron expedientes B2B con los criterios seleccionados.
                                </td>
                            </tr>
                        ) : (
                            filteredDossiers.map((client) => {
                                const dossier = dossiersMap[client.id];
                                const hasDossier = !!dossier;
                                const cupoAprob = Number(dossier?.cupo_aprobado ?? dossier?.aprobacion_empresa?.cupo_aprobado ?? 0);
                                const statusText = hasDossier ? (cupoAprob > 0 ? 'APROBADO' : 'RADICADO') : 'PENDIENTE';
                                const statusBg = statusText === 'APROBADO' ? '#ECFDF5' : statusText === 'RADICADO' ? '#FFFBEB' : '#F1F5F9';
                                const statusColor = statusText === 'APROBADO' ? '#065F46' : statusText === 'RADICADO' ? '#92400E' : '#475569';
                                const statusBorder = statusText === 'APROBADO' ? '#A7F3D0' : statusText === 'RADICADO' ? '#FDE68A' : '#CBD5E1';
                                const StatusIcon = statusText === 'APROBADO' ? CheckCircle2 : statusText === 'RADICADO' ? Clock : AlertCircle;

                                return (
                                    <tr
                                        key={client.id}
                                        style={{ borderBottom: `1px solid ${THEME.colors.border}`, transition: 'all 0.15s ease' }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F8FAFC')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                    >
                                        <td style={{ padding: '0.65rem 0.75rem' }}>
                                            <div style={{ fontWeight: 800, color: THEME.colors.textMain, fontSize: '0.78rem' }}>
                                                {client.company_name || 'Sin nombre'}
                                            </div>
                                            <div style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, marginTop: '1px' }}>
                                                {client.razon_social || client.company_name}
                                            </div>
                                        </td>
                                        <td style={{ padding: '0.65rem 0.75rem', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: '#334155' }}>
                                            {client.nit || 'N/A'}
                                        </td>
                                        <td style={{ padding: '0.65rem 0.75rem', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: '#0F172A' }}>
                                            {hasDossier && cupoAprob > 0 ? formatMoney(cupoAprob) : 'Sin cupo'}
                                        </td>
                                        <td style={{ padding: '0.65rem 0.75rem' }}>
                                            <span style={{ backgroundColor: statusBg, color: statusColor, border: `1px solid ${statusBorder}`, padding: '0.14rem 0.45rem', borderRadius: '99px', fontSize: '0.65rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                <StatusIcon size={10} /> {statusText}
                                            </span>
                                        </td>
                                        <td style={{ padding: '0.65rem 0.75rem', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#334155' }}>
                                            {hasDossier ? formatMoney(Number(dossier.cupo_solicitado || 0)) : 'N/A'}
                                        </td>
                                        <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>
                                            {canEdit && (
                                                <button
                                                    type="button"
                                                    onClick={() => openEditModal(client)}
                                                    style={{ backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', padding: '0.35rem 0.7rem', borderRadius: '7px', fontWeight: 700, fontSize: '0.72rem', cursor: 'pointer', marginRight: '0.4rem', display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#334155' }}
                                                >
                                                    <Edit2 size={12} /> Editar
                                                </button>
                                            )}
                                            {hasDossier && (
                                                <a
                                                    href={`/admin/commercial/billing/print-credit/${client.id}`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#0D7A57', color: '#FFFFFF', padding: '0.35rem 0.7rem', borderRadius: '7px', fontWeight: 800, fontSize: '0.72rem', textDecoration: 'none' }}
                                                >
                                                    <Printer size={12} /> Imprimir
                                                </a>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {canEdit && isModalOpen && (
                <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <form
                        onSubmit={handleSave}
                        style={{ backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', maxWidth: '640px', width: '100%', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem', maxHeight: '90vh', overflowY: 'auto' }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.6rem' }}>
                            <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 900, color: '#0F172A' }}>
                                {editingClient ? `Expediente B2B — ${editingClient.company_name || editingClient.razon_social}` : 'Nuevo Expediente B2B'}
                            </h3>
                            <button type="button" onClick={() => setIsModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}>
                                <X size={18} />
                            </button>
                        </div>

                        {!editingClient && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#334155' }}>
                                    <input type="checkbox" checked={isNewClientMode} onChange={(e) => setIsNewClientMode(e.target.checked)} />
                                    Crear cliente B2B nuevo
                                </label>
                                {!isNewClientMode && (
                                    <select
                                        value={selectedExistingId}
                                        onChange={(e) => {
                                            const id = e.target.value;
                                            setSelectedExistingId(id);
                                            const c = b2bClients.find((x) => x.id === id);
                                            if (c) {
                                                setFormState((prev) => ({
                                                    ...prev,
                                                    nombre_comercial: c.company_name || '',
                                                    razon_social: c.razon_social || c.company_name || '',
                                                    nit: c.nit || '',
                                                    direccion: c.address || '',
                                                    ciudad_info: c.city || '',
                                                    telefono: c.phone || c.contact_phone || '',
                                                    rep_legal_nombre: c.contact_name || '',
                                                    rep_legal_email: c.email || '',
                                                    rep_legal_celular: c.contact_phone || '',
                                                }));
                                            }
                                        }}
                                        style={inputStyle}
                                    >
                                        <option value="">Selecciona un cliente B2B...</option>
                                        {b2bClients.map((c) => (
                                            <option key={c.id} value={c.id}>
                                                {c.company_name || c.razon_social} ({c.nit || 'Sin NIT'})
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </div>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Nombre Comercial</label>
                                <input style={inputStyle} value={formState.nombre_comercial} onChange={(e) => setFormState((p) => ({ ...p, nombre_comercial: e.target.value }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Razón Social</label>
                                <input style={inputStyle} value={formState.razon_social} onChange={(e) => setFormState((p) => ({ ...p, razon_social: e.target.value }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>NIT</label>
                                <input style={inputStyle} value={formState.nit} onChange={(e) => setFormState((p) => ({ ...p, nit: e.target.value }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Ciudad</label>
                                <input style={inputStyle} value={formState.ciudad_info} onChange={(e) => setFormState((p) => ({ ...p, ciudad_info: e.target.value }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Cupo Solicitado (COP)</label>
                                <input type="number" style={inputStyle} value={formState.cupo_solicitado} onChange={(e) => setFormState((p) => ({ ...p, cupo_solicitado: Number(e.target.value || 0) }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Cupo Aprobado (COP)</label>
                                <input type="number" style={inputStyle} value={formState.cupo_aprobado} onChange={(e) => setFormState((p) => ({ ...p, cupo_aprobado: Number(e.target.value || 0) }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Plazo Aprobado (días)</label>
                                <input type="number" style={inputStyle} value={formState.plazo_aprobado} onChange={(e) => setFormState((p) => ({ ...p, plazo_aprobado: Number(e.target.value || 0) }))} />
                            </div>
                            <div>
                                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Representante Legal</label>
                                <input style={inputStyle} value={formState.rep_legal_nombre} onChange={(e) => setFormState((p) => ({ ...p, rep_legal_nombre: e.target.value }))} />
                            </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '0.5rem', borderTop: '1px solid #E2E8F0' }}>
                            <button type="button" onClick={() => setIsModalOpen(false)} style={{ padding: '0.45rem 0.9rem', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', color: '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}>
                                Cancelar
                            </button>
                            <button type="submit" disabled={saving} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '0.45rem 1rem', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.78rem', cursor: saving ? 'not-allowed' : 'pointer' }}>
                                <Save size={14} /> {saving ? 'Guardando...' : 'Guardar Expediente'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
