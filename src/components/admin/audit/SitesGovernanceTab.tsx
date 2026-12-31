'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
    Building2,
    Plus,
    Pencil,
    CheckCircle2,
    XCircle,
    Users,
    Package,
    MapPin,
    Save,
    X,
    RefreshCw,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import {
    SITE_TYPES,
    SITE_TYPE_LABELS,
    formatSiteTypeLabel,
    type SiteRecord,
    type SiteType,
} from '@/lib/governance/sitesCatalog';

interface SiteFormState {
    name: string;
    code: string;
    site_type: SiteType;
    address: string;
    city: string;
    is_hr_enabled: boolean;
    is_inventory_enabled: boolean;
    is_active: boolean;
}

const INITIAL_FORM: SiteFormState = {
    name: '',
    code: '',
    site_type: 'bodega',
    address: '',
    city: 'Bogotá D.C.',
    is_hr_enabled: true,
    is_inventory_enabled: false,
    is_active: true,
};

export function SitesGovernanceTab() {
    const [sites, setSites] = useState<SiteRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [successMsg, setSuccessMsg] = useState<string | null>(null);

    const [showCreateForm, setShowCreateForm] = useState(false);
    const [createForm, setCreateForm] = useState<SiteFormState>(INITIAL_FORM);

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editForm, setEditForm] = useState<SiteFormState>(INITIAL_FORM);

    const getAuthHeaders = useCallback(async (includeJson = false): Promise<Record<string, string>> => {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        if (includeJson) headers['Content-Type'] = 'application/json';
        return headers;
    }, []);

    const loadSites = useCallback(async () => {
        setLoading(true);
        setErrorMsg(null);
        try {
            const headers = await getAuthHeaders(false);
            const res = await fetch('/api/admin/governance/sites?includeInactive=true', {
                headers,
                cache: 'no-store',
            });
            const json = (await res.json()) as { success?: boolean; sites?: SiteRecord[]; error?: string };
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'No se pudo cargar el catálogo de sedes.');
            }
            setSites(json.sites ?? []);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error consultando sedes.';
            setErrorMsg(msg);
        } finally {
            setLoading(false);
        }
    }, [getAuthHeaders]);

    useEffect(() => {
        loadSites();
    }, [loadSites]);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setErrorMsg(null);
        setSuccessMsg(null);
        try {
            const headers = await getAuthHeaders(true);
            const res = await fetch('/api/admin/governance/sites', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    name: createForm.name.trim(),
                    code: createForm.code.trim() || undefined,
                    site_type: createForm.site_type,
                    address: createForm.address.trim() || null,
                    city: createForm.city.trim() || 'Bogotá D.C.',
                    is_hr_enabled: createForm.is_hr_enabled,
                    is_inventory_enabled: createForm.is_inventory_enabled,
                    is_active: createForm.is_active,
                }),
            });
            const json = (await res.json()) as { success?: boolean; site?: SiteRecord; error?: string };
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'No se pudo crear la sede.');
            }
            setSuccessMsg(`Sede "${json.site?.name ?? createForm.name}" registrada correctamente.`);
            setCreateForm(INITIAL_FORM);
            setShowCreateForm(false);
            await loadSites();
        } catch (err: unknown) {
            setErrorMsg(err instanceof Error ? err.message : 'Error al crear la sede.');
        } finally {
            setSaving(false);
        }
    };

    const startEdit = (site: SiteRecord) => {
        setEditingId(site.id);
        setEditForm({
            name: site.name,
            code: site.code ?? '',
            site_type: site.site_type,
            address: site.address ?? '',
            city: site.city ?? 'Bogotá D.C.',
            is_hr_enabled: site.is_hr_enabled,
            is_inventory_enabled: site.is_inventory_enabled,
            is_active: site.is_active,
        });
        setErrorMsg(null);
        setSuccessMsg(null);
    };

    const handleSaveEdit = async (id: string) => {
        setSaving(true);
        setErrorMsg(null);
        setSuccessMsg(null);
        try {
            const headers = await getAuthHeaders(true);
            const res = await fetch('/api/admin/governance/sites', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({
                    id,
                    name: editForm.name.trim(),
                    code: editForm.code.trim() || null,
                    site_type: editForm.site_type,
                    address: editForm.address.trim() || null,
                    city: editForm.city.trim() || null,
                    is_hr_enabled: editForm.is_hr_enabled,
                    is_inventory_enabled: editForm.is_inventory_enabled,
                    is_active: editForm.is_active,
                }),
            });
            const json = (await res.json()) as { success?: boolean; site?: SiteRecord; error?: string };
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'No se pudo actualizar la sede.');
            }
            setSuccessMsg(`Sede "${json.site?.name ?? editForm.name}" actualizada.`);
            setEditingId(null);
            await loadSites();
        } catch (err: unknown) {
            setErrorMsg(err instanceof Error ? err.message : 'Error al actualizar la sede.');
        } finally {
            setSaving(false);
        }
    };

    const handleToggleActive = async (site: SiteRecord) => {
        setSaving(true);
        setErrorMsg(null);
        setSuccessMsg(null);
        try {
            const headers = await getAuthHeaders(true);
            const res = await fetch('/api/admin/governance/sites', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({
                    id: site.id,
                    is_active: !site.is_active,
                }),
            });
            const json = (await res.json()) as { success?: boolean; error?: string };
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'No se pudo cambiar el estado de la sede.');
            }
            setSuccessMsg(
                site.is_active
                    ? `Sede "${site.name}" desactivada.`
                    : `Sede "${site.name}" reactivada.`
            );
            await loadSites();
        } catch (err: unknown) {
            setErrorMsg(err instanceof Error ? err.message : 'Error al cambiar el estado.');
        } finally {
            setSaving(false);
        }
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '8px 10px',
        borderRadius: THEME.radius.md,
        border: `1px solid ${THEME.colors.border}`,
        fontSize: '0.84rem',
        backgroundColor: '#FFFFFF',
        color: THEME.colors.textMain,
    };

    return (
        <div
            style={{
                backgroundColor: THEME.colors.surface,
                border: `1px solid ${THEME.colors.border}`,
                borderRadius: THEME.radius.xl,
                padding: '18px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div>
                    <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Building2 size={18} color={THEME.colors.primary} />
                        Catálogo Maestro de Sedes &amp; Plantas
                    </h2>
                    <p style={{ margin: '4px 0 0 0', fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                        Fuente única de verdad para Talento Humano, Carnets CR80, Inventario y Compras.
                    </p>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <button
                        type="button"
                        onClick={loadSites}
                        disabled={loading}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '8px 12px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.border}`,
                            backgroundColor: '#FFFFFF',
                            color: THEME.colors.textMain,
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <RefreshCw size={14} />
                        Actualizar
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setShowCreateForm((v) => !v);
                            setErrorMsg(null);
                            setSuccessMsg(null);
                        }}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '8px 14px',
                            borderRadius: THEME.radius.md,
                            border: 'none',
                            backgroundColor: THEME.colors.primary,
                            color: '#FFFFFF',
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <Plus size={15} />
                        {showCreateForm ? 'Cerrar Formulario' : 'Nueva Sede'}
                    </button>
                </div>
            </div>

            {errorMsg && (
                <div style={{ padding: '10px 14px', borderRadius: THEME.radius.md, backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.83rem', fontWeight: 600 }}>
                    {errorMsg}
                </div>
            )}

            {successMsg && (
                <div style={{ padding: '10px 14px', borderRadius: THEME.radius.md, backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.83rem', fontWeight: 600 }}>
                    {successMsg}
                </div>
            )}

            {showCreateForm && (
                <form
                    onSubmit={handleCreate}
                    style={{
                        border: `1px solid ${THEME.colors.borderActive}`,
                        borderRadius: THEME.radius.lg,
                        padding: '14px 16px',
                        backgroundColor: '#F8FAFC',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                    }}
                >
                    <div style={{ fontSize: '0.88rem', fontWeight: 800, color: THEME.colors.textMain }}>
                        Registrar Nueva Sede o Planta
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '4px' }}>Nombre *</label>
                            <input
                                required
                                value={createForm.name}
                                onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                                placeholder="Ej. Planta Norte"
                                style={inputStyle}
                            />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '4px' }}>Código Único (auto si vacío)</label>
                            <input
                                value={createForm.code}
                                onChange={(e) => setCreateForm({ ...createForm, code: e.target.value })}
                                placeholder="Ej. PLANTA_NORTE"
                                style={inputStyle}
                            />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '4px' }}>Tipo de Sede</label>
                            <select
                                value={createForm.site_type}
                                onChange={(e) => setCreateForm({ ...createForm, site_type: e.target.value as SiteType })}
                                style={inputStyle}
                            >
                                {SITE_TYPES.map((t) => (
                                    <option key={t} value={t}>
                                        {SITE_TYPE_LABELS[t]}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '4px' }}>Ciudad</label>
                            <input
                                value={createForm.city}
                                onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })}
                                placeholder="Bogotá D.C."
                                style={inputStyle}
                            />
                        </div>
                        <div style={{ gridColumn: '1 / -1' }}>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '4px' }}>Dirección</label>
                            <input
                                value={createForm.address}
                                onChange={(e) => setCreateForm({ ...createForm, address: e.target.value })}
                                placeholder="Ej. Calle 80 # 69-70"
                                style={inputStyle}
                            />
                        </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={createForm.is_hr_enabled}
                                onChange={(e) => setCreateForm({ ...createForm, is_hr_enabled: e.target.checked })}
                            />
                            Habilitada para Talento Humano
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}>
                            <input
                                type="checkbox"
                                checked={createForm.is_inventory_enabled}
                                onChange={(e) => setCreateForm({ ...createForm, is_inventory_enabled: e.target.checked })}
                            />
                            Habilitada para Inventario / Bodega
                        </label>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                        <button
                            type="button"
                            onClick={() => setShowCreateForm(false)}
                            style={{
                                padding: '8px 14px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.border}`,
                                backgroundColor: '#FFFFFF',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={saving}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '8px 16px',
                                borderRadius: THEME.radius.md,
                                border: 'none',
                                backgroundColor: THEME.colors.primary,
                                color: '#FFFFFF',
                                fontSize: '0.82rem',
                                fontWeight: 700,
                                cursor: saving ? 'wait' : 'pointer',
                            }}
                        >
                            <Save size={14} />
                            Guardar Sede
                        </button>
                    </div>
                </form>
            )}

            {loading ? (
                <div style={{ padding: '24px', textAlign: 'center', color: THEME.colors.textSecondary, fontSize: '0.86rem' }}>
                    Cargando catálogo de sedes...
                </div>
            ) : sites.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', color: THEME.colors.textSecondary, fontSize: '0.86rem' }}>
                    No hay sedes registradas en el catálogo.
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {sites.map((site) => {
                        const isEditing = editingId === site.id;
                        return (
                            <div
                                key={site.id}
                                style={{
                                    border: `1px solid ${site.is_active ? THEME.colors.border : '#E2E8F0'}`,
                                    borderRadius: THEME.radius.lg,
                                    padding: '14px 16px',
                                    backgroundColor: site.is_active ? '#FFFFFF' : '#F8FAFC',
                                    opacity: site.is_active ? 1 : 0.8,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '10px',
                                }}
                            >
                                {isEditing ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, marginBottom: '3px' }}>Nombre</label>
                                                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} style={inputStyle} />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, marginBottom: '3px' }}>Código</label>
                                                <input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value })} style={inputStyle} />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, marginBottom: '3px' }}>Tipo</label>
                                                <select
                                                    value={editForm.site_type}
                                                    onChange={(e) => setEditForm({ ...editForm, site_type: e.target.value as SiteType })}
                                                    style={inputStyle}
                                                >
                                                    {SITE_TYPES.map((t) => (
                                                        <option key={t} value={t}>
                                                            {SITE_TYPE_LABELS[t]}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, marginBottom: '3px' }}>Ciudad</label>
                                                <input value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} style={inputStyle} />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.73rem', fontWeight: 700, marginBottom: '3px' }}>Dirección</label>
                                                <input value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} style={inputStyle} />
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
                                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 700 }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={editForm.is_hr_enabled}
                                                        onChange={(e) => setEditForm({ ...editForm, is_hr_enabled: e.target.checked })}
                                                    />
                                                    Talento Humano
                                                </label>
                                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 700 }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={editForm.is_inventory_enabled}
                                                        onChange={(e) => setEditForm({ ...editForm, is_inventory_enabled: e.target.checked })}
                                                    />
                                                    Inventario / Bodega
                                                </label>
                                            </div>
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => setEditingId(null)}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '6px 12px',
                                                        borderRadius: THEME.radius.md,
                                                        border: `1px solid ${THEME.colors.border}`,
                                                        backgroundColor: '#FFFFFF',
                                                        fontSize: '0.8rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <X size={14} />
                                                    Cancelar
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={saving}
                                                    onClick={() => handleSaveEdit(site.id)}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '6px 12px',
                                                        borderRadius: THEME.radius.md,
                                                        border: 'none',
                                                        backgroundColor: THEME.colors.primary,
                                                        color: '#FFFFFF',
                                                        fontSize: '0.8rem',
                                                        fontWeight: 700,
                                                        cursor: saving ? 'wait' : 'pointer',
                                                    }}
                                                >
                                                    <Save size={14} />
                                                    Guardar
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                <span style={{ fontWeight: 800, fontSize: '0.95rem', color: THEME.colors.textMain }}>
                                                    {site.name}
                                                </span>
                                                {site.code && (
                                                    <span style={{ fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#F1F5F9', color: '#334155' }}>
                                                        {site.code}
                                                    </span>
                                                )}
                                                <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#EFF6FF', color: '#1D4ED8' }}>
                                                    {formatSiteTypeLabel(site.site_type)}
                                                </span>
                                                <span
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        fontSize: '0.72rem',
                                                        fontWeight: 700,
                                                        padding: '2px 8px',
                                                        borderRadius: '999px',
                                                        backgroundColor: site.is_active ? '#ECFDF5' : '#FEF2F2',
                                                        color: site.is_active ? '#065F46' : '#991B1B',
                                                    }}
                                                >
                                                    {site.is_active ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                                                    {site.is_active ? 'Activa' : 'Inactiva'}
                                                </span>
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <Users size={13} />
                                                    Talento Humano: {site.is_hr_enabled ? 'Sí' : 'No'} ({site.collaborators_count ?? 0} activos)
                                                </span>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <Package size={13} />
                                                    Inventario: {site.is_inventory_enabled ? 'Sí' : 'No'}
                                                </span>
                                                {(site.address || site.city) && (
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <MapPin size={13} />
                                                        {[site.address, site.city].filter(Boolean).join(' · ')}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                            <button
                                                type="button"
                                                onClick={() => startEdit(site)}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    padding: '6px 12px',
                                                    borderRadius: THEME.radius.md,
                                                    border: `1px solid ${THEME.colors.border}`,
                                                    backgroundColor: '#FFFFFF',
                                                    color: THEME.colors.textMain,
                                                    fontSize: '0.78rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                <Pencil size={13} />
                                                Editar
                                            </button>
                                            <button
                                                type="button"
                                                disabled={saving}
                                                onClick={() => handleToggleActive(site)}
                                                style={{
                                                    padding: '6px 12px',
                                                    borderRadius: THEME.radius.md,
                                                    border: `1px solid ${site.is_active ? '#FECACA' : '#A7F3D0'}`,
                                                    backgroundColor: site.is_active ? '#FEF2F2' : '#ECFDF5',
                                                    color: site.is_active ? '#991B1B' : '#065F46',
                                                    fontSize: '0.78rem',
                                                    fontWeight: 700,
                                                    cursor: saving ? 'wait' : 'pointer',
                                                }}
                                            >
                                                {site.is_active ? 'Desactivar' : 'Reactivar'}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
