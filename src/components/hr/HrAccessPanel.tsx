'use client';

import React, { useEffect, useState } from 'react';
import { UserPlus, KeyRound, Copy, Check, ShieldAlert, RefreshCw, Power, Lock } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { formatEmploymentStatusLabel, formatHrRoleLabel } from '@/lib/hr/hrUiLabels';

interface Props {
    collaboratorId: string;
    collab: any;
    isManager: boolean;
    hrRole: 'admin' | 'manager' | 'assistant' | 'auditor';
    assignableRoles: Array<{ value: string; label: string }>;
    linkedProfile: any;
    getAuthHeaders: () => Promise<Record<string, string>>;
    inputStyle: React.CSSProperties;
    labelStyle: React.CSSProperties;
    onReload: () => Promise<void>;
    onSaved: () => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrAccessPanel({
    collaboratorId,
    collab,
    isManager,
    hrRole,
    assignableRoles,
    linkedProfile,
    getAuthHeaders,
    inputStyle,
    labelStyle,
    onReload,
    onSaved,
    onNotify,
}: Props) {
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

    const isTerminatedOrLeaving = collab?.employment_status === 'retirado' || collab?.employment_status === 'retiro_en_proceso';
    const targetRoleNorm = String(linkedProfile?.role || '').trim().toLowerCase();
    const isTargetPrivileged = ['admin', 'sys_admin', 'superadmin', 'super_admin'].includes(targetRoleNorm);
    const roleOptions = assignableRoles.length > 0
        ? assignableRoles
        : (collab?.role ? [{ value: String(collab.role), label: String(collab.role) }] : [{ value: 'OPERARIO', label: 'Operario' }]);

    return (
        <>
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
                        <input type="email" required style={inputStyle} value={accessEmail} onChange={(e) => setAccessEmail(e.target.value)} placeholder="colaborador@frufresco.co" />
                    </div>
                    <div>
                        <label style={labelStyle}>Rol Asignado</label>
                        <select required style={inputStyle} value={accessRole} onChange={(e) => setAccessRole(e.target.value)}>
                            {roleOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </select>
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                        <label style={labelStyle}>Contraseña Temporal (Opcional — si se deja vacía se autogenera segura)</label>
                        <input type="text" minLength={8} maxLength={72} style={inputStyle} value={accessPassword} onChange={(e) => setAccessPassword(e.target.value)} placeholder="Dejar vacío para autogenerar contraseña segura de 12 caracteres" />
                    </div>
                    <div style={{ gridColumn: '1 / -1' }}>
                        <button type="submit" disabled={creatingAccess || !accessEmail.trim() || !accessRole.trim()} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: creatingAccess ? '#94A3B8' : THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: creatingAccess ? 'not-allowed' : 'pointer' }}>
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
                                <button type="button" disabled={managingAccess || !manageRole} onClick={() => void handleManageAccess({ action: 'update_role', role: manageRole })} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#0F172A', color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess ? 'not-allowed' : 'pointer' }}>
                                    Guardar Rol
                                </button>
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <button type="button" disabled={managingAccess || isTerminatedOrLeaving} onClick={() => void handleManageAccess({ action: 'reset_password' })} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess || isTerminatedOrLeaving ? 'not-allowed' : 'pointer', opacity: isTerminatedOrLeaving ? 0.5 : 1 }}>
                                    <RefreshCw size={14} /> Restablecer Contraseña Temporal
                                </button>
                                {linkedProfile.is_active !== false ? (
                                    <button type="button" disabled={managingAccess} onClick={() => void handleManageAccess({ action: 'set_active', is_active: false })} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess ? 'not-allowed' : 'pointer' }}>
                                        <Power size={14} /> Suspender Acceso
                                    </button>
                                ) : (
                                    <button type="button" disabled={managingAccess || isTerminatedOrLeaving} onClick={() => void handleManageAccess({ action: 'set_active', is_active: true })} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: '#FFFFFF', fontWeight: 700, fontSize: '0.78rem', cursor: managingAccess || isTerminatedOrLeaving ? 'not-allowed' : 'pointer', opacity: isTerminatedOrLeaving ? 0.5 : 1 }}>
                                        <Power size={14} /> Activar Acceso
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}
        </>
    );
}
