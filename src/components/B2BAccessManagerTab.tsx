'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate } from '@/lib/dateUtils';
import B2BAccessRequestsPanel from '@/components/b2b/B2BAccessRequestsPanel';
import B2BCredentialsShareModal from '@/components/b2b/B2BCredentialsShareModal';
import type { B2BAccessRequestRow } from '@/lib/b2b/b2bAccessRequests';
import type { B2BInvitePayload } from '@/lib/b2b/b2bInviteMessage';
import {
    KeyRound,
    Plus,
    Search,
    Building2,
    ShieldCheck,
    ShoppingBag,
    Eye,
    RefreshCw,
    Power,
    Lock,
    X,
    CheckCircle2,
    AlertTriangle,
} from 'lucide-react';

interface B2BClientSummary {
    id: string;
    company_name: string;
    contact_name?: string | null;
    nit: string | null;
    email: string | null;
    phone?: string | null;
    contact_phone?: string | null;
    parent_id: string | null;
    is_corporate_parent: boolean;
    is_active: boolean;
    legacy_auth_email?: string | null;
    legacy_last_sign_in_at?: string | null;
}

interface B2BMembershipRow {
    id: string;
    user_id: string;
    profile_id: string;
    email: string;
    company_name: string;
    contact_name?: string | null;
    phone?: string | null;
    nit: string | null;
    is_corporate_parent: boolean;
    b2b_role: 'corporate_admin' | 'branch_buyer';
    can_order: boolean;
    scope: 'self' | 'parent_and_branches';
    is_active: boolean;
    last_sign_in_at: string | null;
}

export default function B2BAccessManagerTab() {
    const [loading, setLoading] = useState(true);
    const [clients, setClients] = useState<B2BClientSummary[]>([]);
    const [memberships, setMemberships] = useState<B2BMembershipRow[]>([]);
    const [accessRequests, setAccessRequests] = useState<B2BAccessRequestRow[]>([]);
    const [loadingRequests, setLoadingRequests] = useState(true);
    const [pendingAccessRequestId, setPendingAccessRequestId] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [roleFilter, setRoleFilter] = useState<'all' | 'corporate_admin' | 'branch_buyer'>('all');
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [successMsg, setSuccessMsg] = useState<string | null>(null);

    // Create / Link modal
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [formProfileId, setFormProfileId] = useState('');
    const [clientQuery, setClientQuery] = useState('');
    const [clientPickerOpen, setClientPickerOpen] = useState(false);
    const clientPickerRef = useRef<HTMLDivElement>(null);
    const [formEmail, setFormEmail] = useState('');
    const [formPassword, setFormPassword] = useState('');
    const [formRole, setFormRole] = useState<'corporate_admin' | 'branch_buyer'>('branch_buyer');
    const [modalError, setModalError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const resetCreateModalState = () => {
        setFormRole('branch_buyer');
        setFormProfileId('');
        setClientQuery('');
        setClientPickerOpen(false);
        setFormEmail('');
        setFormPassword('');
        setModalError(null);
        setPendingAccessRequestId(null);
    };

    // Reset password modal
    const [resetTarget, setResetTarget] = useState<B2BMembershipRow | null>(null);
    const [newPassword, setNewPassword] = useState('');
    const [shareCredentials, setShareCredentials] = useState<B2BInvitePayload | null>(null);

    const getAuthHeaders = async () => {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        return {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };
    };

    const loadData = async () => {
        setLoading(true);
        setLoadingRequests(true);
        setErrorMsg(null);
        try {
            const headers = await getAuthHeaders();
            const [memRes, reqRes] = await Promise.all([
                fetch('/api/b2b/memberships', { headers }),
                fetch('/api/b2b/access-requests', { headers }).catch(() => null),
            ]);
            const json = await memRes.json();
            if (!memRes.ok) {
                setErrorMsg(json.error || 'No tienes permisos para administrar accesos B2B');
            } else {
                setClients(json.clients || []);
                setMemberships(json.memberships || []);
            }
            if (reqRes && reqRes.ok) {
                const reqJson = await reqRes.json().catch(() => ({}));
                setAccessRequests(Array.isArray(reqJson.requests) ? reqJson.requests : []);
            }
        } catch (err: any) {
            setErrorMsg(err.message || 'Error de red cargando accesos');
        } finally {
            setLoading(false);
            setLoadingRequests(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    useEffect(() => {
        if (!clientPickerOpen) return;
        const onMouseDown = (ev: MouseEvent) => {
            if (clientPickerRef.current && !clientPickerRef.current.contains(ev.target as Node)) {
                setClientPickerOpen(false);
            }
        };
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') setClientPickerOpen(false);
        };
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [clientPickerOpen]);

    const filteredMemberships = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return memberships.filter(m => {
            if (roleFilter !== 'all' && m.b2b_role !== roleFilter) return false;
            if (!q) return true;
            return (
                m.company_name.toLowerCase().includes(q) ||
                String(m.nit || '').toLowerCase().includes(q) ||
                m.email.toLowerCase().includes(q)
            );
        });
    }, [memberships, searchTerm, roleFilter]);

    const selectedModalClient = useMemo(
        () => clients.find(c => c.id === formProfileId) || null,
        [clients, formProfileId]
    );

    const modalClientResults = useMemo(() => {
        const norm = (v: string) =>
            v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const q = norm(clientQuery.trim());
        const activeClients = clients.filter(c => c.is_active !== false);
        const roleFiltered = formRole === 'corporate_admin'
            ? activeClients.filter(c => c.is_corporate_parent === true)
            : activeClients;
        const list = q
            ? roleFiltered.filter(c =>
                norm(c.company_name).includes(q) ||
                norm(String(c.nit || '')).includes(q) ||
                norm(String(c.email || '')).includes(q)
            )
            : roleFiltered;
        return {
            items: list.slice(0, 40),
            totalMatches: list.length,
        };
    }, [clients, clientQuery, formRole]);

    const filteredClientsForInspector = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        if (!q) return clients.slice(0, 12);
        return clients.filter(c =>
            c.company_name.toLowerCase().includes(q) ||
            String(c.nit || '').toLowerCase().includes(q) ||
            String(c.email || '').toLowerCase().includes(q)
        ).slice(0, 12);
    }, [clients, searchTerm]);

    const handleCreateMembership = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        setErrorMsg(null);
        setModalError(null);
        setSuccessMsg(null);
        const trimmedPass = formPassword.trim();
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/b2b/memberships', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    profileId: formProfileId,
                    email: formEmail,
                    password: trimmedPass,
                    b2bRole: formRole,
                    ...(pendingAccessRequestId ? { accessRequestId: pendingAccessRequestId } : {}),
                }),
            });
            const json = await res.json();
            if (!res.ok) {
                setModalError(json.error || 'Error al crear acceso');
            } else {
                const targetClient = selectedModalClient;
                setShareCredentials({
                    companyName: targetClient?.company_name || 'Cliente B2B',
                    contactName: targetClient?.contact_name || null,
                    email: formEmail.trim().toLowerCase(),
                    b2bRole: formRole,
                    mode: trimmedPass.length > 0 ? 'new_access' : 'linked_existing',
                    temporaryPassword: trimmedPass || undefined,
                    phone: targetClient?.phone || targetClient?.contact_phone || null,
                });
                setSuccessMsg(json.linkedExistingUser ? 'Usuario existente vinculado al cliente B2B.' : 'Acceso B2B creado con éxito.');
                setShowCreateModal(false);
                resetCreateModalState();
                await loadData();
            }
        } catch (err: any) {
            setModalError(err.message || 'Error de red');
        } finally {
            setSubmitting(false);
        }
    };

    const handleToggleActive = async (m: B2BMembershipRow) => {
        setErrorMsg(null);
        const headers = await getAuthHeaders();
        const res = await fetch('/api/b2b/memberships', {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
                membershipId: m.id,
                action: 'toggle_active',
                isActive: !m.is_active,
            }),
        });
        const json = await res.json();
        if (!res.ok) {
            setErrorMsg(json.error || 'Error cambiando estado');
        } else {
            await loadData();
        }
    };

    const handleChangeRole = async (m: B2BMembershipRow, nextRole: 'corporate_admin' | 'branch_buyer') => {
        setErrorMsg(null);
        const headers = await getAuthHeaders();
        const res = await fetch('/api/b2b/memberships', {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
                membershipId: m.id,
                action: 'change_role',
                b2bRole: nextRole,
            }),
        });
        const json = await res.json();
        if (!res.ok) {
            setErrorMsg(json.error || 'Error actualizando rol');
        } else {
            await loadData();
        }
    };

    const handleApproveAndCreateFromRequest = (req: B2BAccessRequestRow) => {
        resetCreateModalState();
        setFormRole('branch_buyer');
        setFormProfileId(req.matched_profile_id);
        setFormEmail(req.email);
        setPendingAccessRequestId(req.id);
        setShowCreateModal(true);
    };

    const handleRejectAccessRequest = async (requestId: string) => {
        setErrorMsg(null);
        const headers = await getAuthHeaders();
        const res = await fetch('/api/b2b/access-requests', {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ requestId, action: 'reject' }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
            setErrorMsg(json.error || 'Error rechazando solicitud de acceso');
            return;
        }
        setSuccessMsg('Solicitud marcada como rechazada.');
        await loadData();
    };

    const handleResetPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!resetTarget) return;
        setSubmitting(true);
        setErrorMsg(null);
        setModalError(null);
        const trimmedNewPassword = newPassword.trim();
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/b2b/memberships', {
                method: 'PATCH',
                headers,
                body: JSON.stringify({
                    membershipId: resetTarget.id,
                    action: 'reset_password',
                    newPassword: trimmedNewPassword,
                }),
            });
            const json = await res.json();
            if (!res.ok) {
                setModalError(json.error || 'Error al actualizar contraseña');
            } else {
                setShareCredentials({
                    companyName: resetTarget.company_name,
                    contactName: resetTarget.contact_name || null,
                    email: resetTarget.email,
                    b2bRole: resetTarget.b2b_role,
                    mode: 'password_reset',
                    temporaryPassword: trimmedNewPassword,
                    phone: resetTarget.phone || null,
                });
                setSuccessMsg(`Contraseña actualizada para ${resetTarget.email}`);
                setResetTarget(null);
                setNewPassword('');
                setModalError(null);
            }
        } catch (err: any) {
            setModalError(err.message || 'Error de red');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '1.5rem 2rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                <div>
                    <h2 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 900, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <KeyRound size={24} color={THEME.colors.primary} /> Accesos &amp; Permisos Portal B2B
                    </h2>
                    <p style={{ margin: '0.25rem 0 0', fontSize: '0.88rem', color: THEME.colors.textSecondary }}>
                        Administra credenciales multi-sede (Superadmin Corporativo solo lectura vs. Admin de Sucursal con compra) e inspecciona cualquier cliente en vivo sin riesgo de pedidos accidentales.
                    </p>
                </div>

                <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
                    <button
                        type="button"
                        onClick={loadData}
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '0.55rem 0.9rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, background: 'white', color: THEME.colors.textMain, fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}
                    >
                        <RefreshCw size={15} /> Actualizar
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            resetCreateModalState();
                            setShowCreateModal(true);
                        }}
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '0.6rem 1.1rem', borderRadius: '10px', border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer' }}
                    >
                        <Plus size={16} /> Nuevo Acceso B2B
                    </button>
                </div>
            </div>

            {errorMsg && (
                <div style={{ marginBottom: '1rem', padding: '0.85rem 1rem', borderRadius: '12px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.85rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={16} /> {errorMsg}
                </div>
            )}
            {successMsg && (
                <div style={{ marginBottom: '1rem', padding: '0.85rem 1rem', borderRadius: '12px', background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.85rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CheckCircle2 size={16} /> {successMsg}
                </div>
            )}

            <B2BAccessRequestsPanel
                requests={accessRequests}
                loading={loadingRequests}
                onApproveAndCreate={handleApproveAndCreateFromRequest}
                onReject={handleRejectAccessRequest}
            />

            {/* Barra de Búsqueda & Filtros */}
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1.25rem', background: 'white', padding: '0.85rem 1rem', borderRadius: '14px', border: `1px solid ${THEME.colors.border}` }}>
                <div style={{ position: 'relative', flex: '1 1 320px' }}>
                    <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Buscar por NIT, Razón Social, Sede o Correo..."
                        style={{ width: '100%', padding: '0.55rem 0.75rem 0.55rem 2.3rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.86rem', outline: 'none' }}
                    />
                </div>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                    {[
                        { key: 'all', label: `Todos (${memberships.length})` },
                        { key: 'corporate_admin', label: 'Superadmin Matriz (Solo Lectura)' },
                        { key: 'branch_buyer', label: 'Admin Sucursal (Compra)' },
                    ].map(f => (
                        <button
                            key={f.key}
                            type="button"
                            onClick={() => setRoleFilter(f.key as any)}
                            style={{
                                padding: '0.45rem 0.85rem',
                                borderRadius: '999px',
                                border: `1px solid ${roleFilter === f.key ? THEME.colors.primary : THEME.colors.border}`,
                                background: roleFilter === f.key ? THEME.colors.primary : 'white',
                                color: roleFilter === f.key ? 'white' : THEME.colors.textSecondary,
                                fontWeight: 700,
                                fontSize: '0.78rem',
                                cursor: 'pointer',
                            }}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Acceso Rápido Inspector Comercial */}
            <div style={{ background: '#F8FAFC', border: `1px solid ${THEME.colors.border}`, borderRadius: '14px', padding: '1rem 1.25rem', marginBottom: '1.25rem' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.65rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Eye size={15} color={THEME.colors.primary} /> Inspección Rápida del Comercial (Modo Solo Lectura — Sin Compras)
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {filteredClientsForInspector.map(c => (
                        <Link
                            key={c.id}
                            href={`/b2b/dashboard?inspectClientId=${c.id}`}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '0.4rem 0.75rem',
                                borderRadius: '8px',
                                background: 'white',
                                border: `1px solid ${THEME.colors.border}`,
                                color: '#0F172A',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                textDecoration: 'none',
                            }}
                        >
                            <Building2 size={13} color={c.is_corporate_parent ? '#1D4ED8' : '#059669'} />
                            <span>{c.company_name}</span>
                            {c.is_corporate_parent && <span style={{ fontSize: '0.68rem', color: '#1D4ED8', fontWeight: 800 }}>MATRIZ</span>}
                        </Link>
                    ))}
                </div>
            </div>

            {/* Tabla Maestra de Membresías */}
            <div style={{ background: 'white', borderRadius: '16px', border: `1px solid ${THEME.colors.border}`, overflow: 'hidden' }}>
                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                        <thead>
                            <tr style={{ background: '#F1F5F9', color: '#0F172A', textAlign: 'left', fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', borderBottom: '2px solid #CBD5E1' }}>
                                <th style={{ padding: '0.8rem 1rem' }}>Cliente / Sede</th>
                                <th style={{ padding: '0.8rem 1rem' }}>Usuario (Correo)</th>
                                <th style={{ padding: '0.8rem 1rem' }}>Rol &amp; Permisos</th>
                                <th style={{ padding: '0.8rem 1rem' }}>Último Ingreso</th>
                                <th style={{ padding: '0.8rem 1rem' }}>Estado</th>
                                <th style={{ padding: '0.8rem 1rem', textAlign: 'right' }}>Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={6} style={{ padding: '2.5rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                        Cargando accesos B2B...
                                    </td>
                                </tr>
                            ) : filteredMemberships.length === 0 ? (
                                <tr>
                                    <td colSpan={6} style={{ padding: '2.5rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                        No hay membresías registradas que coincidan con el filtro. Usa &quot;+ Nuevo Acceso B2B&quot; para asignar credenciales multi-sede.
                                    </td>
                                </tr>
                            ) : (
                                filteredMemberships.map(m => (
                                    <tr key={m.id} style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                                        <td style={{ padding: '0.8rem 1rem' }}>
                                            <div style={{ fontWeight: 800, color: '#0F172A' }}>{m.company_name}</div>
                                            <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                                {m.nit ? `NIT: ${m.nit}` : 'Sin NIT'} {m.is_corporate_parent ? '· Matriz' : ''}
                                            </div>
                                        </td>
                                        <td style={{ padding: '0.8rem 1rem', fontWeight: 600, color: '#1E293B' }}>{m.email}</td>
                                        <td style={{ padding: '0.8rem 1rem' }}>
                                            <select
                                                value={m.b2b_role}
                                                onChange={(e) => handleChangeRole(m, e.target.value as any)}
                                                style={{
                                                    padding: '0.3rem 0.55rem',
                                                    borderRadius: '8px',
                                                    border: `1px solid ${m.b2b_role === 'corporate_admin' ? '#93C5FD' : '#A7F3D0'}`,
                                                    background: m.b2b_role === 'corporate_admin' ? '#EFF6FF' : '#ECFDF5',
                                                    color: m.b2b_role === 'corporate_admin' ? '#1E40AF' : '#065F46',
                                                    fontWeight: 800,
                                                    fontSize: '0.76rem',
                                                }}
                                            >
                                                <option value="corporate_admin" disabled={!m.is_corporate_parent}>
                                                    Superadmin Corporativo (Solo Lectura){!m.is_corporate_parent ? ' — Solo Matriz' : ''}
                                                </option>
                                                <option value="branch_buyer">Admin de Sucursal (Con Compra)</option>
                                            </select>
                                        </td>
                                        <td style={{ padding: '0.8rem 1rem', color: '#475569', fontSize: '0.78rem' }}>
                                            {m.last_sign_in_at ? formatBogotaDate(m.last_sign_in_at, { dateStyle: 'short', timeStyle: 'short' }) : 'Sin ingresos'}
                                        </td>
                                        <td style={{ padding: '0.8rem 1rem' }}>
                                            <span style={{
                                                padding: '0.25rem 0.6rem',
                                                borderRadius: '999px',
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                background: m.is_active ? '#DCFCE7' : '#FEE2E2',
                                                color: m.is_active ? '#166534' : '#991B1B',
                                            }}>
                                                {m.is_active ? 'ACTIVO' : 'SUSPENDIDO'}
                                            </span>
                                        </td>
                                        <td style={{ padding: '0.8rem 1rem', textAlign: 'right' }}>
                                            <div style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
                                                <Link
                                                    href={`/b2b/dashboard?inspectClientId=${m.profile_id}`}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0.35rem 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, background: 'white', color: '#0F172A', fontWeight: 700, fontSize: '0.75rem', textDecoration: 'none' }}
                                                    title="Inspeccionar vista del cliente en modo solo lectura"
                                                >
                                                    <Eye size={13} /> Ver
                                                </Link>
                                                <button
                                                    type="button"
                                                    onClick={() => { setModalError(null); setNewPassword(''); setResetTarget(m); }}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0.35rem 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, background: 'white', color: '#334155', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}
                                                >
                                                    <Lock size={13} /> Clave
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleToggleActive(m)}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0.35rem 0.6rem', borderRadius: '8px', border: 'none', background: m.is_active ? '#FEF2F2' : '#ECFDF5', color: m.is_active ? '#B91C1C' : '#047857', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer' }}
                                                >
                                                    <Power size={13} /> {m.is_active ? 'Suspender' : 'Activar'}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Modal Crear / Vincular Acceso */}
            {showCreateModal && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <form onSubmit={handleCreateMembership} style={{ background: 'white', borderRadius: '18px', padding: '1.5rem', width: '100%', maxWidth: '480px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 900, color: '#0F172A' }}>Otorgar Acceso al Portal B2B</h3>
                            <button type="button" onClick={() => { resetCreateModalState(); setShowCreateModal(false); }} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B' }}>
                                <X size={18} />
                            </button>
                        </div>

                        {modalError && (
                            <div style={{ marginBottom: '0.85rem', padding: '0.65rem 0.8rem', borderRadius: '10px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <AlertTriangle size={15} style={{ flexShrink: 0 }} /> {modalError}
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>1. Rol en Portal B2B</label>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setFormRole('corporate_admin');
                                            if (selectedModalClient && !selectedModalClient.is_corporate_parent) {
                                                setFormProfileId('');
                                            }
                                        }}
                                        style={{
                                            padding: '0.65rem',
                                            borderRadius: '10px',
                                            border: `2px solid ${formRole === 'corporate_admin' ? '#2563EB' : THEME.colors.border}`,
                                            background: formRole === 'corporate_admin' ? '#EFF6FF' : 'white',
                                            textAlign: 'left',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 800, fontSize: '0.78rem', color: '#1E40AF' }}>
                                            <ShieldCheck size={14} /> Superadmin Matriz
                                        </div>
                                        <div style={{ fontSize: '0.7rem', color: '#475569', marginTop: '2px' }}>Ve Matriz + Sedes. Sin compra.</div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormRole('branch_buyer')}
                                        style={{
                                            padding: '0.65rem',
                                            borderRadius: '10px',
                                            border: `2px solid ${formRole === 'branch_buyer' ? '#059669' : THEME.colors.border}`,
                                            background: formRole === 'branch_buyer' ? '#ECFDF5' : 'white',
                                            textAlign: 'left',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontWeight: 800, fontSize: '0.78rem', color: '#065F46' }}>
                                            <ShoppingBag size={14} /> Admin de Sucursal
                                        </div>
                                        <div style={{ fontSize: '0.7rem', color: '#475569', marginTop: '2px' }}>Solo su sede. Con compra.</div>
                                    </button>
                                </div>
                            </div>

                            <div ref={clientPickerRef} style={{ position: 'relative' }}>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                                    2. {formRole === 'corporate_admin' ? 'Casa Matriz B2B' : 'Cliente / Sede B2B'}
                                </label>
                                {selectedModalClient && !clientPickerOpen ? (
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '0.55rem 0.75rem', borderRadius: '10px', border: `1.5px solid ${THEME.colors.primary}`, background: '#F0FDF4' }}>
                                        <div style={{ minWidth: 0 }}>
                                            <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#065F46', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {selectedModalClient.company_name}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                                                {selectedModalClient.nit ? `NIT ${selectedModalClient.nit} · ` : ''}
                                                {selectedModalClient.is_corporate_parent ? 'MATRIZ' : 'SEDE'}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => { setFormProfileId(''); setClientQuery(''); setClientPickerOpen(true); }}
                                            title="Cambiar cliente"
                                            style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#047857', padding: '2px', flexShrink: 0 }}
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <div style={{ position: 'relative' }}>
                                            <Search size={15} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                            <input
                                                type="text"
                                                value={clientQuery}
                                                onFocus={() => setClientPickerOpen(true)}
                                                onChange={(e) => { setClientQuery(e.target.value); setClientPickerOpen(true); }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        if (clientPickerOpen && modalClientResults.items.length > 0) {
                                                            setFormProfileId(modalClientResults.items[0].id);
                                                            setClientPickerOpen(false);
                                                            setClientQuery('');
                                                        }
                                                    } else if (e.key === 'Escape') {
                                                        setClientPickerOpen(false);
                                                    }
                                                }}
                                                placeholder={formRole === 'corporate_admin' ? 'Buscar Casa Matriz por razón social, NIT o correo...' : 'Buscar cliente por razón social, NIT o correo...'}
                                                style={{ width: '100%', padding: '0.55rem 0.75rem 0.55rem 2rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.85rem' }}
                                            />
                                        </div>
                                        {clientPickerOpen && (
                                            <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: '4px', maxHeight: '210px', overflowY: 'auto', background: 'white', border: `1px solid ${THEME.colors.border}`, borderRadius: '10px', boxShadow: '0 12px 24px rgba(15,23,42,0.14)', zIndex: 30 }}>
                                                {modalClientResults.items.length === 0 ? (
                                                    <div style={{ padding: '0.75rem', fontSize: '0.8rem', color: '#64748B', textAlign: 'center' }}>
                                                        {clients.length === 0
                                                            ? 'No hay clientes B2B cargados.'
                                                            : formRole === 'corporate_admin'
                                                                ? 'No hay Casas Matrices activas que coincidan.'
                                                                : 'Sin coincidencias para esa búsqueda.'}
                                                    </div>
                                                ) : (
                                                    <>
                                                        {modalClientResults.items.map(c => (
                                                            <button
                                                                key={c.id}
                                                                type="button"
                                                                onClick={() => {
                                                                    setFormProfileId(c.id);
                                                                    setClientPickerOpen(false);
                                                                    setClientQuery('');
                                                                }}
                                                                style={{ width: '100%', textAlign: 'left', padding: '0.5rem 0.75rem', border: 'none', borderBottom: '1px solid #F1F5F9', background: 'white', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}
                                                            >
                                                                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                    {c.company_name} {c.nit ? `(NIT ${c.nit})` : ''}
                                                                </span>
                                                                <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '2px 6px', borderRadius: '9999px', background: c.is_corporate_parent ? '#DBEAFE' : '#ECFDF5', color: c.is_corporate_parent ? '#1E40AF' : '#065F46', flexShrink: 0 }}>
                                                                    {c.is_corporate_parent ? 'MATRIZ' : 'SEDE'}
                                                                </span>
                                                            </button>
                                                        ))}
                                                        {modalClientResults.totalMatches > 40 && (
                                                            <div style={{ padding: '0.45rem 0.75rem', fontSize: '0.72rem', color: '#64748B', background: '#F8FAFC', textAlign: 'center', fontWeight: 600 }}>
                                                                Mostrando 40 de {modalClientResults.totalMatches} coincidencias — refina tu búsqueda
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>3. Correo de Acceso</label>
                                <input
                                    type="email"
                                    required
                                    value={formEmail}
                                    onChange={(e) => setFormEmail(e.target.value)}
                                    placeholder="compras@empresa.com"
                                    style={{ width: '100%', padding: '0.55rem 0.75rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.86rem' }}
                                />
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>4. Contraseña Temporal (mín. 6 caracteres si es usuario nuevo)</label>
                                <input
                                    type="text"
                                    value={formPassword}
                                    onChange={(e) => setFormPassword(e.target.value)}
                                    placeholder="Opcional si el correo ya existe"
                                    style={{ width: '100%', padding: '0.55rem 0.75rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.86rem' }}
                                />
                            </div>
                        </div>

                        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
                            <button type="button" onClick={() => { resetCreateModalState(); setShowCreateModal(false); }} style={{ padding: '0.55rem 1rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, background: 'white', fontWeight: 700, cursor: 'pointer' }}>
                                Cancelar
                            </button>
                            <button type="submit" disabled={submitting || !formProfileId} style={{ padding: '0.55rem 1.1rem', borderRadius: '10px', border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: 800, cursor: submitting || !formProfileId ? 'not-allowed' : 'pointer', opacity: submitting || !formProfileId ? 0.6 : 1 }}>
                                {submitting ? 'Guardando...' : 'Guardar Acceso'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Modal Resetear Contraseña */}
            {resetTarget && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <form onSubmit={handleResetPassword} style={{ background: 'white', borderRadius: '18px', padding: '1.5rem', width: '100%', maxWidth: '420px' }}>
                        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', fontWeight: 900 }}>Cambiar Contraseña B2B</h3>
                        <p style={{ margin: '0 0 1rem', fontSize: '0.82rem', color: '#475569' }}>Usuario: <strong>{resetTarget.email}</strong></p>
                        {modalError && (
                            <div style={{ marginBottom: '0.85rem', padding: '0.65rem 0.8rem', borderRadius: '10px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <AlertTriangle size={15} style={{ flexShrink: 0 }} /> {modalError}
                            </div>
                        )}
                        <input
                            type="text"
                            required
                            minLength={6}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Nueva contraseña (mín. 6 caracteres)"
                            style={{ width: '100%', padding: '0.6rem 0.75rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.86rem', marginBottom: '1rem' }}
                        />
                        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' }}>
                            <button type="button" onClick={() => { setResetTarget(null); setNewPassword(''); setModalError(null); }} style={{ padding: '0.5rem 0.9rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, background: 'white', fontWeight: 700, cursor: 'pointer' }}>
                                Cancelar
                            </button>
                            <button type="submit" disabled={submitting} style={{ padding: '0.5rem 1rem', borderRadius: '10px', border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: 800, cursor: 'pointer' }}>
                                {submitting ? 'Actualizando...' : 'Actualizar Clave'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
            <B2BCredentialsShareModal
                payload={shareCredentials}
                onClose={() => setShareCredentials(null)}
            />
        </div>
    );
}
