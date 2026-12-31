'use client';

import React, { useEffect, useState } from 'react';
import { Upload, Trash2, ExternalLink, RotateCcw, Printer, UserPlus, KeyRound, Copy, Check, ShieldAlert, RefreshCw, Power, Lock } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { getBogotaDateString } from '@/lib/dateUtils';
import {
    buildTerminationClearancePrintHtml,
    openGoldenPrintWindow,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';
import {
    formatDocExpirationStatusLabel,
    formatEmploymentStatusLabel,
    formatHistoryEventTypeLabel,
    formatHrRoleLabel,
    formatOperationalRoleSourceLabel,
} from '@/lib/hr/hrUiLabels';
import {
    HR_DOCUMENT_TYPES,
    getDocumentExpiryStatus,
    type HrDocumentType,
} from '@/lib/hr/hrCatalogs';
import HrBiometricEnrollPanel from './HrBiometricEnrollPanel';

const DOC_TYPE_LABEL_MAP = new Map(HR_DOCUMENT_TYPES.map((t) => [t.type, t.label]));

interface Props {
    collaboratorId: string;
    collab: any;
    section: 'documentos' | 'roles' | 'retiro';
    canOperate: boolean;
    isManager: boolean;
    hrRole?: 'admin' | 'manager' | 'assistant' | 'auditor';
    assignableRoles?: Array<{ value: string; label: string }>;
    documents: any[];
    history: any[];
    opRoles: any[];
    linkedProfile: any;
    terminationBalances?: { loans: number; store: number; rnc: number };
    company?: CompanyLetterhead;
    onReload: () => Promise<void>;
    onSaved: () => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrCollaboratorDrawerOps({
    collaboratorId,
    collab,
    section,
    canOperate,
    isManager,
    hrRole = 'assistant',
    assignableRoles = [],
    documents,
    history,
    opRoles,
    linkedProfile,
    terminationBalances = { loans: 0, store: 0, rnc: 0 },
    company = { name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069' },
    onReload,
    onSaved,
    onNotify,
}: Props) {
    const [docType, setDocType] = useState<HrDocumentType>('medical_exam');
    const [docSubtype, setDocSubtype] = useState('');
    const [docExpiresAt, setDocExpiresAt] = useState('');
    const [docFile, setDocFile] = useState<File | null>(null);
    const [uploadingDoc, setUploadingDoc] = useState(false);
    const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
    const [deletingDoc, setDeletingDoc] = useState(false);

    const [newRoleKey, setNewRoleKey] = useState('ops.compras');
    const [newRoleSource, setNewRoleSource] = useState<'hr' | 'ops_backup'>('ops_backup');
    const [newRoleExpires, setNewRoleExpires] = useState('');
    const [newRoleReason, setNewRoleReason] = useState('');
    const [grantingRole, setGrantingRole] = useState(false);
    const [revokingRoleId, setRevokingRoleId] = useState<string | null>(null);

    const [accessEmail, setAccessEmail] = useState('');
    const [accessRole, setAccessRole] = useState('');
    const [accessPassword, setAccessPassword] = useState('');
    const [creatingAccess, setCreatingAccess] = useState(false);
    const [manageRole, setManageRole] = useState('');
    const [managingAccess, setManagingAccess] = useState(false);
    const [generatedCredentials, setGeneratedCredentials] = useState<{
        email: string;
        temporaryPassword: string;
        onboardingMessage: string;
    } | null>(null);
    const [copiedOnboarding, setCopiedOnboarding] = useState(false);

    useEffect(() => {
        setGeneratedCredentials(null);
        setCopiedOnboarding(false);
        setAccessPassword('');
    }, [collaboratorId]);

    useEffect(() => {
        setAccessEmail(String(collab?.email || ''));
        const defaultRole = assignableRoles[0]?.value || String(collab?.role || 'OPERARIO').trim();
        setAccessRole(defaultRole);
        setManageRole(String(linkedProfile?.role || defaultRole));
    }, [collaboratorId, collab?.email, collab?.role, linkedProfile?.role, assignableRoles]);

    const [saving, setSaving] = useState(false);
    const [phase1Reason, setPhase1Reason] = useState('');
    const [termDate, setTermDate] = useState(getBogotaDateString());
    const [termReason, setTermReason] = useState('');
    const [loanMode, setLoanMode] = useState<'settled_on_termination' | 'cash_extraordinary'>('settled_on_termination');
    const [rncMode, setRncMode] = useState<'settled_on_termination' | 'waived'>('settled_on_termination');
    const [rehireDate, setRehireDate] = useState(getBogotaDateString());
    const [rehireContractType, setRehireContractType] = useState<'termino_indefinido' | 'aprendizaje'>('termino_indefinido');
    const [rehireSalary, setRehireSalary] = useState('');

    const todayBogota = getBogotaDateString();

    const getAuthHeaders = async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    };

    const handleUploadDoc = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!docFile || !canOperate) return;
        setUploadingDoc(true);
        try {
            const headers = await getAuthHeaders();
            const fd = new FormData();
            fd.append('file', docFile);
            fd.append('collaboratorId', collaboratorId);
            fd.append('docType', docType);
            if (docSubtype.trim()) fd.append('subtypeLabel', docSubtype.trim());
            if (docExpiresAt) fd.append('expiresAt', docExpiresAt);

            const res = await fetch('/api/hr/documents', { method: 'POST', headers, body: fd });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error subiendo documento');
            onNotify('Documento archivado en bóveda privada.', 'success');
            setDocFile(null);
            setDocSubtype('');
            setDocExpiresAt('');
            await onReload();
            onSaved();
        } catch (err: any) {
            onNotify(err?.message || 'Error subiendo documento', 'error');
        } finally {
            setUploadingDoc(false);
        }
    };

    const handleDeleteDoc = async (docId: string) => {
        if (!canOperate || deletingDoc) return;
        setDeletingDoc(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/documents?id=${docId}`, { method: 'DELETE', headers });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error eliminando documento');
            onNotify('Documento dado de baja.', 'success');
            setConfirmDeleteDocId(null);
            await onReload();
        } catch (err: any) {
            onNotify(err?.message || 'Error eliminando', 'error');
        } finally {
            setDeletingDoc(false);
        }
    };

    const handleGrantRole = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isManager || grantingRole) return;
        setGrantingRole(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch('/api/hr/operational-roles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({
                    collaboratorId,
                    roleKey: newRoleKey,
                    source: newRoleSource,
                    expiresAt: newRoleExpires ? new Date(`${newRoleExpires}T23:59:59-05:00`).toISOString() : null,
                    reason: newRoleReason || null,
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error asignando rol');
            onNotify('Rol operacional asignado.', 'success');
            setNewRoleReason('');
            await onReload();
        } catch (err: any) {
            onNotify(err?.message || 'Error asignando rol', 'error');
        } finally {
            setGrantingRole(false);
        }
    };

    const handleRevokeRole = async (roleId: string) => {
        if (!isManager || revokingRoleId) return;
        setRevokingRoleId(roleId);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/operational-roles?id=${roleId}`, { method: 'DELETE', headers });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error revocando rol');
            onNotify('Rol operacional revocado.', 'success');
            await onReload();
        } catch (err: any) {
            onNotify(err?.message || 'Error revocando rol', 'error');
        } finally {
            setRevokingRoleId(null);
        }
    };

    const handleCreateAccess = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isManager || creatingAccess) return;
        setCreatingAccess(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/collaborators/${collaboratorId}/access`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify({
                    email: accessEmail.trim(),
                    role: accessRole.trim(),
                    ...(accessPassword.trim() ? { password: accessPassword.trim() } : {}),
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error creando acceso al sistema');
            setGeneratedCredentials({
                email: json.profile?.email || accessEmail.trim(),
                temporaryPassword: json.temporaryPassword,
                onboardingMessage: json.onboardingMessage,
            });
            setAccessPassword('');
            onNotify('Acceso al sistema creado exitosamente.', 'success');
            await onReload();
            onSaved();
        } catch (err: any) {
            onNotify(err?.message || 'Error creando acceso al sistema', 'error');
        } finally {
            setCreatingAccess(false);
        }
    };

    const handleManageAccess = async (payload: { action: 'update_role' | 'reset_password' | 'set_active'; role?: string; is_active?: boolean }) => {
        if (!isManager || managingAccess) return;
        setManagingAccess(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/collaborators/${collaboratorId}/access`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify(payload),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error actualizando acceso');
            if (payload.action === 'reset_password' && json.temporaryPassword) {
                setGeneratedCredentials({
                    email: json.profile?.email || linkedProfile?.email || '',
                    temporaryPassword: json.temporaryPassword,
                    onboardingMessage: json.onboardingMessage,
                });
                onNotify('Contraseña temporal restablecida.', 'success');
            } else if (payload.action === 'update_role') {
                onNotify('Rol de acceso actualizado.', 'success');
            } else {
                onNotify(payload.is_active ? 'Acceso reactivado.' : 'Acceso suspendido.', 'success');
            }
            await onReload();
            onSaved();
        } catch (err: any) {
            onNotify(err?.message || 'Error actualizando acceso', 'error');
        } finally {
            setManagingAccess(false);
        }
    };

    const handleCopyOnboarding = async () => {
        if (!generatedCredentials?.onboardingMessage) return;
        try {
            await navigator.clipboard.writeText(generatedCredentials.onboardingMessage);
            setCopiedOnboarding(true);
            setTimeout(() => setCopiedOnboarding(false), 2500);
        } catch {
            onNotify('No se pudo copiar al portapapeles.', 'warning');
        }
    };

    const handleLifecycle = async (payload: Record<string, unknown>) => {
        if (!isManager) return;
        setSaving(true);
        try {
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/collaborators/${collaboratorId}/lifecycle`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify(payload),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error en ciclo de vida');
            if (json.vehicleReassignmentWarning) onNotify(json.vehicleReassignmentWarning, 'warning');
            else onNotify('Estado laboral actualizado.', 'success');
            await onReload();
            onSaved();
        } catch (err: any) {
            onNotify(err?.message || 'Error en ciclo de vida laboral', 'error');
        } finally {
            setSaving(false);
        }
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '7px 10px',
        borderRadius: '8px',
        border: '1px solid #CBD5E1',
        fontSize: '0.84rem',
        color: '#0F172A',
        backgroundColor: canOperate ? '#FFFFFF' : '#F8FAFC',
        boxSizing: 'border-box',
    };

    const labelStyle: React.CSSProperties = {
        display: 'block',
        fontSize: '0.73rem',
        fontWeight: 700,
        color: '#475569',
        marginBottom: '4px',
        textTransform: 'uppercase',
    };

    if (section === 'documentos') {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <HrBiometricEnrollPanel
                    collaboratorId={collaboratorId}
                    collab={collab}
                    documents={documents}
                    canOperate={canOperate}
                    onReload={onReload}
                    onNotify={onNotify}
                />
                {canOperate && (
                    <form onSubmit={handleUploadDoc} style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                        <div>
                            <label style={labelStyle}>Tipo de Documento (22)</label>
                            <select style={inputStyle} value={docType} onChange={(e) => setDocType(e.target.value as HrDocumentType)}>
                                {HR_DOCUMENT_TYPES.map((dt) => <option key={dt.type} value={dt.type}>{dt.label}</option>)}
                            </select>
                        </div>
                        <div>
                            <label style={labelStyle}>Subtipo / Etiqueta (Opcional)</label>
                            <input style={inputStyle} value={docSubtype} onChange={(e) => setDocSubtype(e.target.value)} placeholder="Ej. Policía / Procuraduría" />
                        </div>
                        <div>
                            <label style={labelStyle}>Fecha Vencimiento (Si aplica)</label>
                            <input type="date" style={inputStyle} value={docExpiresAt} onChange={(e) => setDocExpiresAt(e.target.value)} />
                        </div>
                        <div>
                            <label style={labelStyle}>Archivo (PDF/JPG/PNG/WebP ≤ 10MB)</label>
                            <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" onChange={(e) => setDocFile(e.target.files?.[0] || null)} style={{ fontSize: '0.78rem' }} />
                        </div>
                        <div style={{ gridColumn: '1 / -1' }}>
                            <button type="submit" disabled={!docFile || uploadingDoc} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                                <Upload size={14} /> {uploadingDoc ? 'Subiendo...' : 'Archivar en Bóveda Privada'}
                            </button>
                        </div>
                    </form>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {documents.length === 0 ? (
                        <div style={{ color: '#64748B', fontSize: '0.84rem', padding: '1rem 0' }}>Sin documentos cargados aún.</div>
                    ) : documents.map((d) => {
                        const metaLabel = DOC_TYPE_LABEL_MAP.get(d.doc_type) || d.doc_type;
                        const expSt = getDocumentExpiryStatus(d.expires_at, todayBogota);
                        return (
                            <div key={d.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                                <div>
                                    <div style={{ fontSize: '0.83rem', fontWeight: 700, color: '#0F172A' }}>
                                        {metaLabel} {d.subtype_label ? `(${d.subtype_label})` : ''} · v{d.version}
                                    </div>
                                    <div style={{ fontSize: '0.73rem', color: expSt === 'expired' ? '#DC2626' : expSt === 'expiring_soon' ? '#B45309' : '#475569' }}>
                                        {d.expires_at ? `Vence: ${d.expires_at} (${formatDocExpirationStatusLabel(expSt)})` : 'Sin vencimiento'}
                                    </div>
                                </div>
                                <div style={{ display: 'flex', gap: '6px' }}>
                                    {d.signedUrl && (
                                        <a href={d.signedUrl} target="_blank" rel="noopener noreferrer" style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.75rem', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                            <ExternalLink size={13} /> Ver
                                        </a>
                                    )}
                                    {canOperate && (
                                        confirmDeleteDocId === d.id ? (
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                <button type="button" disabled={deletingDoc} onClick={() => void handleDeleteDoc(d.id)} style={{ padding: '4px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#DC2626', color: '#FFFFFF', fontSize: '0.7rem', fontWeight: 800, cursor: deletingDoc ? 'not-allowed' : 'pointer' }}>
                                                    {deletingDoc ? '...' : 'Confirmar'}
                                                </button>
                                                <button type="button" onClick={() => setConfirmDeleteDocId(null)} style={{ padding: '4px 7px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.7rem', fontWeight: 700, cursor: 'pointer' }}>
                                                    No
                                                </button>
                                            </div>
                                        ) : (
                                            <button type="button" onClick={() => setConfirmDeleteDocId(d.id)} title="Eliminar documento" style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', cursor: 'pointer' }}>
                                                <Trash2 size={13} />
                                            </button>
                                        )
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    }

    if (section === 'roles') {
        const isTerminatedOrLeaving = collab?.employment_status === 'retirado' || collab?.employment_status === 'retiro_en_proceso';
        const targetRoleNorm = String(linkedProfile?.role || '').trim().toLowerCase();
        const isTargetPrivileged = ['admin', 'sys_admin', 'superadmin', 'super_admin'].includes(targetRoleNorm);
        const roleOptions = assignableRoles.length > 0
            ? assignableRoles
            : (collab?.role ? [{ value: String(collab.role), label: String(collab.role) }] : [{ value: 'OPERARIO', label: 'Operario' }]);

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                <div style={{ padding: '0.85rem', borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0F172A', marginBottom: '4px' }}>Estado de Acceso al Sistema</div>
                    {linkedProfile ? (
                        <div style={{ fontSize: '0.82rem', color: '#334155' }}>
                            Perfil vinculado: <b>{linkedProfile.email}</b> · Perfil: <b>{formatHrRoleLabel(linkedProfile.role)}</b> · Estado: <b style={{ color: linkedProfile.is_active !== false ? '#059669' : '#DC2626' }}>{linkedProfile.is_active !== false ? 'Activo' : 'Revocado'}</b>
                        </div>
                    ) : (
                        <div style={{ fontSize: '0.82rem', color: '#475569' }}>Sin perfil de sistema vinculado.</div>
                    )}
                </div>

                {generatedCredentials && (
                    <div style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #6EE7B7', backgroundColor: '#ECFDF5', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#065F46', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <KeyRound size={15} /> Credenciales Generadas (Lista para compartir)
                        </div>
                        <div style={{ fontSize: '0.82rem', color: '#0F172A' }}>
                            Correo: <b>{generatedCredentials.email}</b> · Contraseña temporal: <code style={{ backgroundColor: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', border: '1px solid #A7F3D0', fontWeight: 800 }}>{generatedCredentials.temporaryPassword}</code>
                        </div>
                        <div>
                            <button
                                type="button"
                                onClick={() => void handleCopyOnboarding()}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                            >
                                {copiedOnboarding ? <Check size={14} /> : <Copy size={14} />}
                                {copiedOnboarding ? 'Mensaje copiado' : 'Copiar mensaje WhatsApp'}
                            </button>
                        </div>
                    </div>
                )}

                {!linkedProfile && isTerminatedOrLeaving && (
                    <div style={{ padding: '0.85rem', borderRadius: '10px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#991B1B', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <ShieldAlert size={16} style={{ flexShrink: 0 }} />
                        <span>Bloqueo operativo: este colaborador está en estado <b>{formatEmploymentStatusLabel(collab?.employment_status)}</b> y no puede recibir acceso al sistema.</span>
                    </div>
                )}

                {!linkedProfile && !isTerminatedOrLeaving && isManager && (
                    <form onSubmit={handleCreateAccess} style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                        <div style={{ gridColumn: '1 / -1', fontSize: '0.82rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <UserPlus size={15} /> Crear Acceso al Sistema
                        </div>
                        <div>
                            <label style={labelStyle}>Correo de Ingreso</label>
                            <input
                                type="email"
                                required
                                style={inputStyle}
                                value={accessEmail}
                                onChange={(e) => setAccessEmail(e.target.value)}
                                placeholder="colaborador@frufresco.co"
                            />
                        </div>
                        <div>
                            <label style={labelStyle}>Rol Asignado</label>
                            <select
                                required
                                style={inputStyle}
                                value={accessRole}
                                onChange={(e) => setAccessRole(e.target.value)}
                            >
                                {roleOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                        <div style={{ gridColumn: '1 / -1' }}>
                            <label style={labelStyle}>Contraseña Temporal (Opcional — si se deja vacía se autogenera segura)</label>
                            <input
                                type="text"
                                minLength={8}
                                maxLength={72}
                                style={inputStyle}
                                value={accessPassword}
                                onChange={(e) => setAccessPassword(e.target.value)}
                                placeholder="Dejar vacío para autogenerar contraseña segura de 12 caracteres"
                            />
                        </div>
                        <div style={{ gridColumn: '1 / -1' }}>
                            <button
                                type="submit"
                                disabled={creatingAccess || !accessEmail.trim() || !accessRole.trim()}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: creatingAccess ? '#94A3B8' : THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: creatingAccess ? 'not-allowed' : 'pointer' }}
                            >
                                <UserPlus size={14} /> {creatingAccess ? 'Creando acceso...' : 'Crear Acceso al Sistema'}
                            </button>
                        </div>
                    </form>
                )}

                {linkedProfile && isManager && (
                    <div style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                        <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <KeyRound size={15} /> Gestión de Acceso
                        </div>
                        {isTargetPrivileged && hrRole !== 'admin' ? (
                            <div style={{ padding: '0.7rem', borderRadius: '8px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: '0.8rem', color: '#475569', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Lock size={15} style={{ flexShrink: 0 }} />
                                <span>Cuenta protegida de Administrador Principal (solo lectura para Talento Humano).</span>
                            </div>
                        ) : (
                            <>
                                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                    <div style={{ flex: '1 1 220px' }}>
                                        <label style={labelStyle}>Rol Principal del Sistema</label>
                                        <select style={inputStyle} value={manageRole} onChange={(e) => setManageRole(e.target.value)}>
                                            {!roleOptions.some((o) => o.value.toLowerCase() === manageRole.toLowerCase()) && manageRole && (
                                                <option value={manageRole}>{formatHrRoleLabel(manageRole)}</option>
                                            )}
                                            {roleOptions.map((opt) => (
                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={managingAccess || !manageRole}
                                        onClick={() => void handleManageAccess({ action: 'update_role', role: manageRole })}
                                        style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess ? 'not-allowed' : 'pointer' }}
                                    >
                                        Guardar Rol
                                    </button>
                                </div>
                                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        disabled={managingAccess || isTerminatedOrLeaving}
                                        onClick={() => void handleManageAccess({ action: 'reset_password' })}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess || isTerminatedOrLeaving ? 'not-allowed' : 'pointer', opacity: isTerminatedOrLeaving ? 0.5 : 1 }}
                                    >
                                        <RefreshCw size={14} /> Restablecer Contraseña Temporal
                                    </button>
                                    {linkedProfile.is_active !== false ? (
                                        <button
                                            type="button"
                                            disabled={managingAccess}
                                            onClick={() => void handleManageAccess({ action: 'set_active', is_active: false })}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess ? 'not-allowed' : 'pointer' }}
                                        >
                                            <Power size={14} /> Suspender Acceso
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={managingAccess || isTerminatedOrLeaving}
                                            onClick={() => void handleManageAccess({ action: 'set_active', is_active: true })}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess || isTerminatedOrLeaving ? 'not-allowed' : 'pointer', opacity: isTerminatedOrLeaving ? 0.5 : 1 }}
                                        >
                                            <Power size={14} /> Activar Acceso
                                        </button>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                )}

                {isManager && linkedProfile && (
                    <form onSubmit={handleGrantRole} style={{ padding: '0.85rem', borderRadius: '10px', border: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                        <div>
                            <label style={labelStyle}>Permiso / Rol Operacional</label>
                            <input style={inputStyle} value={newRoleKey} onChange={(e) => setNewRoleKey(e.target.value)} placeholder="ops.compras o admin.hr.overtime.approve" />
                        </div>
                        <div>
                            <label style={labelStyle}>Origen</label>
                            <select style={inputStyle} value={newRoleSource} onChange={(e) => setNewRoleSource(e.target.value as any)}>
                                <option value="ops_backup">Respaldo operativo</option>
                                <option value="hr">Talento Humano</option>
                            </select>
                        </div>
                        <div>
                            <label style={labelStyle}>Expira (Opcional; obligatorio en extras)</label>
                            <input type="date" style={inputStyle} value={newRoleExpires} onChange={(e) => setNewRoleExpires(e.target.value)} />
                        </div>
                        <div>
                            <label style={labelStyle}>Motivo</label>
                            <input style={inputStyle} value={newRoleReason} onChange={(e) => setNewRoleReason(e.target.value)} placeholder="Ej. Cubre vacaciones" />
                        </div>
                        <div style={{ gridColumn: '1 / -1' }}>
                            <button type="submit" disabled={grantingRole} style={{ padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: grantingRole ? '#94A3B8' : THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: grantingRole ? 'not-allowed' : 'pointer' }}>
                                {grantingRole ? 'Otorgando...' : 'Otorgar Rol Temporal'}
                            </button>
                        </div>
                    </form>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {opRoles.filter((r) => !r.revoked_at).map((r) => (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                            <div>
                                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0F172A' }}>{r.role_key}</div>
                                <div style={{ fontSize: '0.73rem', color: '#475569' }}>
                                    {formatOperationalRoleSourceLabel(r.source)} {r.expires_at ? `· Expira: ${getBogotaDateString(r.expires_at)}` : '· Sin expiración'}
                                </div>
                            </div>
                            {isManager && (
                                <button type="button" disabled={revokingRoleId === r.id} onClick={() => void handleRevokeRole(r.id)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', fontSize: '0.75rem', fontWeight: 700, cursor: revokingRoleId === r.id ? 'not-allowed' : 'pointer' }}>
                                    {revokingRoleId === r.id ? 'Revocando...' : 'Revocar'}
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ padding: '0.85rem', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', fontSize: '0.82rem', color: '#991B1B' }}>
                Estado laboral actual: <b>{formatEmploymentStatusLabel(collab?.employment_status)}</b>. El retiro se realiza en 2 pasos conservando todo el historial del colaborador.
            </div>
            {collab?.employment_status !== 'retiro_en_proceso' && collab?.employment_status !== 'retirado' && (
                <div style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A' }}>Fase 1: Corte Inmediato de Acceso & Biometría</div>
                    <input style={inputStyle} value={phase1Reason} onChange={(e) => setPhase1Reason(e.target.value)} placeholder="Motivo del inicio de retiro..." />
                    <button type="button" disabled={saving || phase1Reason.trim().length < 3} onClick={() => handleLifecycle({ action: 'phase1', reason: phase1Reason })} style={{ alignSelf: 'flex-start', padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#D97706', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                        Ejecutar Fase 1 (Cortar Acceso)
                    </button>
                </div>
            )}
            {collab?.employment_status === 'retiro_en_proceso' && (
                <div style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A' }}>Fase 2: Cierre Definitivo & Paz y Salvo</div>
                    <input type="date" style={inputStyle} value={termDate} onChange={(e) => setTermDate(e.target.value)} />
                    <input style={inputStyle} value={termReason} onChange={(e) => setTermReason(e.target.value)} placeholder="Causa / observación de cierre..." />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                        <select style={inputStyle} value={loanMode} onChange={(e) => setLoanMode(e.target.value as any)}>
                            <option value="settled_on_termination">Préstamos: Descontar en liquidación</option>
                            <option value="cash_extraordinary">Préstamos: Pagado en efectivo</option>
                        </select>
                        <select style={inputStyle} value={rncMode} onChange={(e) => setRncMode(e.target.value as any)}>
                            <option value="settled_on_termination">RNC: Descontar en liquidación</option>
                            <option value="waived">RNC: Condonado</option>
                        </select>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <button type="button" disabled={saving || termReason.trim().length < 3} onClick={() => handleLifecycle({ action: 'phase2', termination_date: termDate, termination_reason: termReason, loanSettlementMode: loanMode, rncSettlementMode: rncMode })} style={{ padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#DC2626', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: saving || termReason.trim().length < 3 ? 'not-allowed' : 'pointer', opacity: saving || termReason.trim().length < 3 ? 0.5 : 1 }}>
                            {saving ? 'Cerrando...' : 'Cerrar Definitivamente (Fase 2)'}
                        </button>
                        <button
                            type="button"
                            onClick={() => openGoldenPrintWindow(buildTerminationClearancePrintHtml(company, { ...collab, termination_date: termDate, termination_reason: termReason }, terminationBalances, window.location.origin))}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                        >
                            <Printer size={14} /> Imprimir Paz y Salvo / Acta de Retiro
                        </button>
                    </div>
                </div>
            )}
            {collab?.employment_status === 'retirado' && (
                <div style={{ padding: '0.9rem', borderRadius: '10px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0F172A' }}>Reingreso (conserva historial)</div>
                    <input type="date" style={inputStyle} value={rehireDate} onChange={(e) => setRehireDate(e.target.value)} />
                    <select style={inputStyle} value={rehireContractType} onChange={(e) => setRehireContractType(e.target.value as any)}>
                        <option value="termino_indefinido">Término indefinido</option>
                        <option value="aprendizaje">Aprendizaje SENA</option>
                    </select>
                    <input type="text" inputMode="decimal" style={inputStyle} value={rehireSalary} onChange={(e) => setRehireSalary(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Nuevo salario base (COP)" />
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                                const sal = Number(rehireSalary) || 0;
                                if (sal <= 0) {
                                    onNotify('El salario base de reingreso debe ser mayor a $0.', 'warning');
                                    return;
                                }
                                void handleLifecycle({ action: 'rehire', hire_date: rehireDate, contract_type: rehireContractType, base_salary: sal, reason: 'Reingreso autorizado' });
                            }}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: saving ? 'not-allowed' : 'pointer' }}
                        >
                            <RotateCcw size={14} /> {saving ? 'Procesando...' : 'Ejecutar Reingreso'}
                        </button>
                        <button
                            type="button"
                            onClick={() => openGoldenPrintWindow(buildTerminationClearancePrintHtml(company, collab, terminationBalances, window.location.origin))}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                        >
                            <Printer size={14} /> Imprimir Paz y Salvo / Acta de Retiro
                        </button>
                    </div>
                </div>
            )}
            <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: '6px', textTransform: 'uppercase' }}>Historial Laboral</div>
                {history.map((h) => (
                    <div key={h.id} style={{ fontSize: '0.78rem', color: '#334155', padding: '5px 0', borderBottom: '1px solid #F1F5F9' }}>
                        <b>{h.event_date}</b> · {formatHistoryEventTypeLabel(h.event_type)} · {h.reason || '-'}
                    </div>
                ))}
            </div>
        </div>
    );
}
