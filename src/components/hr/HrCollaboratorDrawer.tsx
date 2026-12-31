'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { X, Save, FileText, UserX, Briefcase, Building2, KeyRound, CreditCard } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { BANK_ACH_CATALOG, isCollaboratorPayrollReady } from '@/lib/hr/hrCatalogs';
import { HR_AVATAR_PRESETS, normalizeAvatarPreset, resolvePrivatePortraitUrl } from '@/lib/hr/hrAvatarCatalog';
import { HR_COST_CENTER_OPTIONS, type SiteRecord } from '@/lib/governance/sitesCatalog';
import HrCollaboratorDrawerOps from './HrCollaboratorDrawerOps';

const HrCarnetPreviewModal = dynamic(() => import('./HrCarnetPreviewModal'), { ssr: false });

export type HrEffectiveRole = 'admin' | 'manager' | 'assistant' | 'auditor';

interface Props {
    collaboratorId: string;
    hrRole: HrEffectiveRole;
    socialSecurityEntities: Array<{ id: string; entity_type: string; name: string; nit: string }>;
    sites?: SiteRecord[];
    onClose: () => void;
    onSaved: () => void;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

type DrawerSection = 'datos' | 'ss_banco' | 'documentos' | 'roles' | 'retiro';

export default function HrCollaboratorDrawer({
    collaboratorId,
    hrRole,
    socialSecurityEntities,
    sites,
    onClose,
    onSaved,
    onNotify,
}: Props) {
    const canOperate = hrRole === 'admin' || hrRole === 'manager' || hrRole === 'assistant';
    const canManagePayroll = hrRole === 'admin' || hrRole === 'manager';
    const isManager = hrRole === 'admin' || hrRole === 'manager';

    const [section, setSection] = useState<DrawerSection>('datos');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [collab, setCollab] = useState<any>(null);
    const [portraitSignedUrl, setPortraitSignedUrl] = useState<string | null>(null);
    const [showCarnetModal, setShowCarnetModal] = useState(false);
    const [form, setForm] = useState<Record<string, any>>({});
    const [documents, setDocuments] = useState<any[]>([]);
    const [history, setHistory] = useState<any[]>([]);
    const [opRoles, setOpRoles] = useState<any[]>([]);
    const [linkedProfile, setLinkedProfile] = useState<any>(null);
    const [assignableRoles, setAssignableRoles] = useState<Array<{ value: string; label: string }>>([]);
    const [localSites, setLocalSites] = useState<SiteRecord[]>(sites ?? []);
    const [siteDirty, setSiteDirty] = useState(false);
    const [terminationBalances, setTerminationBalances] = useState<{ loans: number; store: number; rnc: number }>({ loans: 0, store: 0, rnc: 0 });
    const [serverPayrollReady, setServerPayrollReady] = useState<{ ready: boolean; missingFields: string[] } | null>(null);

    const getAuthHeaders = useCallback(async () => {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    const loadDetail = useCallback(async () => {
        setLoading(true);
        try {
            const headers = await getAuthHeaders();
            const [detRes, docsRes] = await Promise.all([
                fetch(`/api/hr/collaborators/${collaboratorId}`, { headers, cache: 'no-store' }),
                fetch(`/api/hr/documents?collaboratorId=${collaboratorId}`, { headers, cache: 'no-store' }),
            ]);
            const detJson = await detRes.json();
            const docsJson = await docsRes.json();
            if (!detRes.ok || !detJson.success) {
                throw new Error(detJson.error || 'Error cargando expediente');
            }
            setCollab(detJson.collaborator);
            setPortraitSignedUrl(detJson.portrait_signed_url || null);
            setForm(detJson.collaborator || {});
            setHistory(detJson.history || []);
            setOpRoles(detJson.operationalRoles || []);
            setLinkedProfile(detJson.linkedProfile || null);
            setAssignableRoles(Array.isArray(detJson.assignableRoles) ? detJson.assignableRoles : []);
            if (Array.isArray(detJson.sites)) {
                setLocalSites(detJson.sites);
            } else if (sites) {
                setLocalSites(sites);
            }
            setSiteDirty(false);
            setTerminationBalances(detJson.termination_balances || { loans: 0, store: 0, rnc: 0 });
            if (typeof detJson.payrollReady === 'boolean') {
                setServerPayrollReady({
                    ready: detJson.payrollReady,
                    missingFields: Array.isArray(detJson.payrollMissingFields) ? detJson.payrollMissingFields : [],
                });
            }
            setDocuments(docsJson.documents || detJson.documents || []);
        } catch (err: any) {
            onNotify(err?.message || 'Error cargando expediente', 'error');
        } finally {
            setLoading(false);
        }
    }, [collaboratorId, getAuthHeaders, onNotify]);

    useEffect(() => {
        loadDetail();
    }, [loadDetail]);

    const handleDecimalInput = (field: string, raw: string) => {
        const clean = raw.replace(/[^0-9.,]/g, '').replace(',', '.');
        setForm((prev) => ({ ...prev, [field]: clean }));
    };

    const handleSaveFields = async (fieldsToSend: string[]) => {
        if (!canOperate) return;
        setSaving(true);
        try {
            const sensitiveFields = new Set([
                'base_salary',
                'salary_modality',
                'mobility_allowance_monthly',
                'bank_name',
                'bank_account_type',
                'bank_account',
                'custom_store_cap_pct',
            ]);
            const effectiveFields = canManagePayroll
                ? fieldsToSend
                : fieldsToSend.filter((f) => !sensitiveFields.has(f));
            const payload: Record<string, any> = {};
            const numericFields = new Set([
                'base_salary',
                'mobility_allowance_monthly',
                'vacation_opening_balance_days',
                'custom_store_cap_pct',
                'arl_risk_class',
                'children_count',
            ]);
            for (const f of effectiveFields) {
                let val = form[f];
                if (numericFields.has(f)) {
                    if (val === '' || val === null || val === undefined) {
                        val = f === 'arl_risk_class' || f === 'custom_store_cap_pct' ? null : 0;
                    } else {
                        val = Number(String(val).replace(',', '.'));
                    }
                } else if (val === '') {
                    val = null;
                }
                payload[f] = val;
            }
            const headers = await getAuthHeaders();
            const res = await fetch(`/api/hr/collaborators/${collaboratorId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...headers },
                body: JSON.stringify(payload),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error guardando cambios');
            onNotify('Expediente actualizado correctamente.', 'success');
            await loadDetail();
            onSaved();
        } catch (err: any) {
            onNotify(err?.message || 'Error guardando', 'error');
        } finally {
            setSaving(false);
        }
    };

    const readyCheck = collab
        ? (!canManagePayroll && serverPayrollReady ? serverPayrollReady : isCollaboratorPayrollReady(form))
        : { ready: false, missingFields: [] };
    const ssGrouped = useMemo(() => {
        const map = new Map<string, typeof socialSecurityEntities>();
        for (const e of socialSecurityEntities) {
            const list = map.get(e.entity_type) || [];
            list.push(e);
            map.set(e.entity_type, list);
        }
        return map;
    }, [socialSecurityEntities]);
    const ssByType = (t: string) => ssGrouped.get(t) || [];
    const privatePortraitUrl = resolvePrivatePortraitUrl({
        portraitSignedUrl,
        avatarPreset: form.avatar_preset || collab?.avatar_preset,
    });
    const hasConsent1581 = documents.some(
        (d) => d.doc_type === 'biometric_consent_1581' && d.is_current !== false
    );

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

    return (
        <div role="dialog" aria-modal="true" aria-label="Expediente 360 del colaborador" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 9000, display: 'flex', justifyContent: 'flex-end' }}>
            <div style={{ width: 'min(760px, 100vw)', height: '100%', backgroundColor: '#FFFFFF', display: 'flex', flexDirection: 'column', boxShadow: '-12px 0 32px rgba(15,23,42,0.18)' }}>
                <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#F8FAFC', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                        <img
                            src={privatePortraitUrl}
                            alt={collab?.contact_name || 'Colaborador'}
                            style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', border: '1.5px solid #0D7A57', backgroundColor: '#ECFDF5', flexShrink: 0 }}
                        />
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0F172A' }}>{collab?.contact_name || 'Expediente 360°'}</div>
                            <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', gap: '8px', alignItems: 'center', marginTop: '2px', flexWrap: 'wrap' }}>
                                <span>{collab?.document_type || 'CC'} {collab?.document_id || 'Sin documento'}</span>
                                <span>•</span>
                                <span style={{ fontWeight: 700, color: readyCheck.ready ? '#059669' : '#D97706' }}>
                                    {readyCheck.ready ? 'Listo para Nómina' : `Incompleto (${readyCheck.missingFields.length})`}
                                </span>
                            </div>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        {collab && (
                            <button
                                type="button"
                                onClick={() => setShowCarnetModal(true)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 11px', borderRadius: '8px', border: '1px solid #0D7A57', backgroundColor: '#ECFDF5', color: '#065F46', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer' }}
                            >
                                <CreditCard size={14} /> Imprimir Carnet
                            </button>
                        )}
                        <button type="button" aria-label="Cerrar expediente" onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B', padding: '6px' }}>
                            <X size={20} />
                        </button>
                    </div>
                </div>

                <div style={{ padding: '0.65rem 1.25rem', borderBottom: '1px solid #E2E8F0', display: 'flex', gap: '6px', flexWrap: 'wrap', backgroundColor: '#FFFFFF' }}>
                    {[
                        { id: 'datos' as const, label: 'Datos & Contrato', icon: <Briefcase size={14} /> },
                        { id: 'ss_banco' as const, label: 'SS & Banco', icon: <Building2 size={14} /> },
                        { id: 'documentos' as const, label: `22 Documentos (${documents.length})`, icon: <FileText size={14} /> },
                        { id: 'roles' as const, label: 'Multi-Rol OPS & Acceso', icon: <KeyRound size={14} /> },
                        ...(isManager ? [{ id: 'retiro' as const, label: 'Retiro / Reingreso', icon: <UserX size={14} /> }] : []),
                    ].map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setSection(tab.id)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '6px 11px',
                                borderRadius: '8px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: section === tab.id ? `1.5px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                                backgroundColor: section === tab.id ? '#ECFDF5' : '#FFFFFF',
                                color: section === tab.id ? '#065F46' : '#475569',
                            }}
                        >
                            {tab.icon} {tab.label}
                        </button>
                    ))}
                </div>

                <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem' }}>
                    {loading && collab?.id !== collaboratorId ? (
                        <div style={{ textAlign: 'center', padding: '3rem', color: '#64748B', fontSize: '0.88rem' }}>Cargando expediente...</div>
                    ) : section === 'datos' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                <div><label style={labelStyle}>Nombre Completo *</label><input style={inputStyle} disabled={!canOperate} value={form.contact_name || ''} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></div>
                                <div><label style={labelStyle}>Cargo *</label><input style={inputStyle} disabled={!canOperate} value={form.role || ''} onChange={(e) => setForm({ ...form, role: e.target.value })} /></div>
                                <div><label style={labelStyle}>Nombres (PILA/Banco)</label><input style={inputStyle} disabled={!canOperate} value={form.first_names || ''} onChange={(e) => setForm({ ...form, first_names: e.target.value })} /></div>
                                <div><label style={labelStyle}>Apellidos (PILA/Banco)</label><input style={inputStyle} disabled={!canOperate} value={form.last_names || ''} onChange={(e) => setForm({ ...form, last_names: e.target.value })} /></div>
                                <div>
                                    <label style={labelStyle}>Tipo Documento</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.document_type || 'CC'} onChange={(e) => setForm({ ...form, document_type: e.target.value })}>
                                        <option value="CC">CC</option><option value="CE">CE</option><option value="PPT">PPT</option>
                                    </select>
                                </div>
                                <div><label style={labelStyle}>Número Documento *</label><input style={inputStyle} disabled={!canOperate} value={form.document_id || ''} onChange={(e) => setForm({ ...form, document_id: e.target.value })} /></div>
                                <div>
                                    <label style={labelStyle}>Tipo de Contrato *</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.contract_type || 'termino_indefinido'} onChange={(e) => setForm({ ...form, contract_type: e.target.value })}>
                                        <option value="termino_indefinido">Término Indefinido</option>
                                        <option value="aprendizaje">Aprendizaje SENA</option>
                                    </select>
                                </div>
                                {form.contract_type === 'aprendizaje' && (
                                    <div>
                                        <label style={labelStyle}>Etapa SENA</label>
                                        <select style={inputStyle} disabled={!canOperate} value={form.apprenticeship_stage || 'lectiva'} onChange={(e) => setForm({ ...form, apprenticeship_stage: e.target.value })}>
                                            <option value="lectiva">Lectiva</option><option value="practica">Práctica</option>
                                        </select>
                                    </div>
                                )}
                                <div><label style={labelStyle}>Fecha de Ingreso *</label><input type="date" style={inputStyle} disabled={!canOperate} value={form.hire_date || ''} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} /></div>
                                <div><label style={labelStyle}>Fecha Nacimiento</label><input type="date" style={inputStyle} disabled={!canOperate} value={form.birth_date || ''} onChange={(e) => setForm({ ...form, birth_date: e.target.value })} /></div>
                                <div><label style={labelStyle}>Salario Base Mensual (COP) *</label><input type="text" inputMode="decimal" style={inputStyle} disabled={!canManagePayroll} value={canManagePayroll ? (form.base_salary ?? '') : ''} placeholder={canManagePayroll ? '' : 'Reservado'} onChange={(e) => handleDecimalInput('base_salary', e.target.value)} /></div>
                                <div>
                                    <label style={labelStyle}>Modalidad Salarial</label>
                                    <select style={inputStyle} disabled={!canManagePayroll} value={form.salary_modality || 'ordinario'} onChange={(e) => setForm({ ...form, salary_modality: e.target.value })}>
                                        <option value="ordinario">Ordinario</option><option value="integral">Integral (Art. 132 CST)</option>
                                    </select>
                                </div>
                                <div><label style={labelStyle}>Bono Movilidad Mensual (COP)</label><input type="text" inputMode="decimal" style={inputStyle} disabled={!canManagePayroll} value={canManagePayroll ? (form.mobility_allowance_monthly ?? '') : ''} placeholder={canManagePayroll ? '' : 'Reservado'} onChange={(e) => handleDecimalInput('mobility_allowance_monthly', e.target.value)} /></div>
                                <div><label style={labelStyle}>Saldo Inicial Vacaciones (Días)</label><input type="text" inputMode="decimal" style={inputStyle} disabled={!canOperate} value={form.vacation_opening_balance_days ?? ''} onChange={(e) => handleDecimalInput('vacation_opening_balance_days', e.target.value)} /></div>
                                <div>
                                    <label style={labelStyle}>Centro de Costos</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.cost_center || 'OPERACIONES'} onChange={(e) => setForm({ ...form, cost_center: e.target.value })}>
                                        {HR_COST_CENTER_OPTIONS.map((cc) => (
                                            <option key={cc} value={cc}>{cc}</option>
                                        ))}
                                    </select>
                                </div>
                                <div><label style={labelStyle}>Teléfono / WhatsApp</label><input style={inputStyle} disabled={!canOperate} value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
                                <div><label style={labelStyle}>Correo Corporativo</label><input type="email" style={inputStyle} disabled={!canOperate} value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                                <div><label style={labelStyle}>Dirección Residencia</label><input style={inputStyle} disabled={!canOperate} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
                                <div>
                                    <label style={labelStyle}>Grupo Sanguíneo (RH)</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.blood_type || ''} onChange={(e) => setForm({ ...form, blood_type: e.target.value })}>
                                        <option value="">-- Sin definir --</option>
                                        {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((rh) => <option key={rh} value={rh}>{rh}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Sede / Planta</label>
                                    <select
                                        style={inputStyle}
                                        disabled={!canOperate}
                                        value={form.site_id || ''}
                                        onChange={(e) => {
                                            const nextSiteId = e.target.value || null;
                                            const pool = (sites && sites.length > 0 ? sites : localSites);
                                            const found = pool.find((s) => s.id === nextSiteId);
                                            setSiteDirty(true);
                                            setForm({
                                                ...form,
                                                site_id: nextSiteId,
                                                site: found ? found.name : null,
                                            });
                                        }}
                                    >
                                        <option value="">-- Sin sede asignada --</option>
                                        {form.site_id &&
                                            !(sites && sites.length > 0 ? sites : localSites).some((s) => s.id === form.site_id) && (
                                                <option value={form.site_id}>
                                                    {form.site || 'Sede inactiva'} (Inactiva)
                                                </option>
                                            )}
                                        {(sites && sites.length > 0 ? sites : localSites).map((s) => (
                                            <option key={s.id} value={s.id}>{s.name}</option>
                                        ))}
                                    </select>
                                    {!form.site_id && form.site && (
                                        <span style={{ fontSize: '0.68rem', color: '#92400E', fontWeight: 600 }}>
                                            Valor heredado sin vínculo: {form.site}
                                        </span>
                                    )}
                                </div>
                                <div><label style={labelStyle}>Contacto de Emergencia</label><input style={inputStyle} disabled={!canOperate} placeholder="Nombre completo" value={form.emergency_contact_name || ''} onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })} /></div>
                                <div><label style={labelStyle}>Teléfono de Emergencia</label><input style={inputStyle} disabled={!canOperate} placeholder="Ej. 300 000 0000" value={form.emergency_contact_phone || ''} onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })} /></div>
                            </div>
                            <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', padding: '0.85rem', backgroundColor: '#F8FAFC', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase' }}>
                                    Avatar &amp; Privacidad en Pantallas (Ley 1581 Nivel 2)
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                    {HR_AVATAR_PRESETS.map((opt) => {
                                        const selected = normalizeAvatarPreset(form.avatar_preset) === opt.id;
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                disabled={!canOperate}
                                                onClick={() => setForm({ ...form, avatar_preset: opt.id })}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    alignItems: 'center',
                                                    gap: '3px',
                                                    padding: '4px',
                                                    borderRadius: '10px',
                                                    border: selected ? `2px solid ${THEME.colors.primary}` : '1px solid #CBD5E1',
                                                    backgroundColor: selected ? '#ECFDF5' : '#FFFFFF',
                                                    cursor: canOperate ? 'pointer' : 'not-allowed',
                                                }}
                                            >
                                                <img src={opt.src} alt={opt.label} style={{ width: '44px', height: '44px', borderRadius: '8px', objectFit: 'cover' }} />
                                                <span style={{ fontSize: '0.65rem', fontWeight: 700, color: selected ? '#065F46' : '#475569' }}>{opt.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.78rem', fontWeight: 700, color: '#0F172A', cursor: canOperate && hasConsent1581 ? 'pointer' : 'not-allowed' }}>
                                    <input
                                        type="checkbox"
                                        disabled={!canOperate || (!hasConsent1581 && !form.photo_display_consent)}
                                        checked={Boolean(form.photo_display_consent)}
                                        onChange={(e) => setForm({ ...form, photo_display_consent: e.target.checked })}
                                    />
                                    Autorizó mostrar foto real en pantallas compartidas (kiosco / carteleras)
                                </label>
                                {!hasConsent1581 && (
                                    <span style={{ fontSize: '0.7rem', color: '#92400E', fontWeight: 600 }}>
                                        Requiere archivar el Consentimiento Ley 1581 firmado para activar foto en pantallas compartidas.
                                    </span>
                                )}
                            </div>
                            {canOperate && (
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                        handleSaveFields([
                                            'contact_name', 'first_names', 'last_names', 'role', 'document_type', 'document_id',
                                            'contract_type', 'apprenticeship_stage', 'hire_date', 'birth_date', 'base_salary',
                                            'salary_modality', 'mobility_allowance_monthly', 'vacation_opening_balance_days',
                                            'cost_center', 'phone', 'email', 'address',
                                            'blood_type', ...(siteDirty || form.site_id ? ['site_id'] : []), 'emergency_contact_name', 'emergency_contact_phone',
                                            'avatar_preset', 'photo_display_consent',
                                        ])
                                    }
                                    style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' }}
                                >
                                    <Save size={15} /> {saving ? 'Guardando...' : 'Guardar Datos y Contrato'}
                                </button>
                            )}
                        </div>
                    ) : section === 'ss_banco' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                <div>
                                    <label style={labelStyle}>Banco (Catálogo ACH) *</label>
                                    <select style={inputStyle} disabled={!canManagePayroll} value={form.bank_name || ''} onChange={(e) => setForm({ ...form, bank_name: e.target.value })}>
                                        <option value="">{canManagePayroll ? '-- Seleccionar Banco --' : 'Reservado'}</option>
                                        {BANK_ACH_CATALOG.map((b) => <option key={b.code} value={b.name}>{b.name} ({b.code})</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Tipo Cuenta</label>
                                    <select style={inputStyle} disabled={!canManagePayroll} value={form.bank_account_type || 'ahorros'} onChange={(e) => setForm({ ...form, bank_account_type: e.target.value })}>
                                        <option value="ahorros">Ahorros</option><option value="corriente">Corriente</option><option value="billetera">Billetera Digital</option>
                                    </select>
                                </div>
                                <div><label style={labelStyle}>Número de Cuenta *</label><input style={inputStyle} disabled={!canManagePayroll} value={canManagePayroll ? (form.bank_account || '') : ''} placeholder={canManagePayroll ? '' : 'Reservado'} onChange={(e) => setForm({ ...form, bank_account: e.target.value })} /></div>
                                <div>
                                    <label style={labelStyle}>EPS *</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.eps_name || ''} onChange={(e) => setForm({ ...form, eps_name: e.target.value })}>
                                        <option value="">-- Seleccionar EPS --</option>
                                        {ssByType('eps').map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Fondo Pensiones (AFP)</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.afp_name || ''} onChange={(e) => setForm({ ...form, afp_name: e.target.value })}>
                                        <option value="">-- Seleccionar AFP --</option>
                                        {ssByType('afp').map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>ARL</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.arl_name || ''} onChange={(e) => setForm({ ...form, arl_name: e.target.value })}>
                                        <option value="">-- Seleccionar ARL --</option>
                                        {ssByType('arl').map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Nivel Riesgo ARL (1-5)</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.arl_risk_class ?? ''} onChange={(e) => setForm({ ...form, arl_risk_class: e.target.value })}>
                                        <option value="">-- Riesgo --</option>
                                        {[1, 2, 3, 4, 5].map((r) => <option key={r} value={r}>Clase {r}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Caja Compensación (CCF)</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.ccf_name || ''} onChange={(e) => setForm({ ...form, ccf_name: e.target.value })}>
                                        <option value="">-- Seleccionar CCF --</option>
                                        {ssByType('ccf').map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label style={labelStyle}>Fondo Cesantías</label>
                                    <select style={inputStyle} disabled={!canOperate} value={form.cesantias_fund || ''} onChange={(e) => setForm({ ...form, cesantias_fund: e.target.value })}>
                                        <option value="">-- Seleccionar Fondo --</option>
                                        {ssByType('cesantias').map((e) => <option key={e.id} value={e.name}>{e.name}</option>)}
                                    </select>
                                </div>
                            </div>
                            {canOperate && (
                                <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleSaveFields(['bank_name', 'bank_account_type', 'bank_account', 'eps_name', 'afp_name', 'arl_name', 'arl_risk_class', 'ccf_name', 'cesantias_fund'])}
                                    style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' }}
                                >
                                    <Save size={15} /> {saving ? 'Guardando...' : 'Guardar Seguridad Social y Banco'}
                                </button>
                            )}
                        </div>
                    ) : (
                        <HrCollaboratorDrawerOps
                            collaboratorId={collaboratorId}
                            collab={collab}
                            section={section}
                            canOperate={canOperate}
                            isManager={isManager}
                            hrRole={hrRole}
                            assignableRoles={assignableRoles}
                            documents={documents}
                            history={history}
                            opRoles={opRoles}
                            linkedProfile={linkedProfile}
                            terminationBalances={terminationBalances}
                            company={{ name: 'INVESTMENTS CORTES SAS', nit: '901393217-5', phone: '313 398 9069', logoUrl: '/logo.png' }}
                            onReload={loadDetail}
                            onSaved={onSaved}
                            onNotify={onNotify}
                        />
                    )}
                </div>
            </div>
            {collab && showCarnetModal && (
                <HrCarnetPreviewModal
                    open={showCarnetModal}
                    onClose={() => setShowCarnetModal(false)}
                    items={[
                        {
                            contact_name: form.contact_name || collab.contact_name || 'Colaborador',
                            document_type: form.document_type || collab.document_type,
                            document_id: form.document_id || collab.document_id,
                            role: form.role || collab.role,
                            site: form.site || collab.site,
                            blood_type: form.blood_type || collab.blood_type,
                            eps_name: form.eps_name || collab.eps_name,
                            arl_name: form.arl_name || collab.arl_name,
                            emergency_contact_name: form.emergency_contact_name || collab.emergency_contact_name,
                            emergency_contact_phone: form.emergency_contact_phone || collab.emergency_contact_phone,
                            qr_token: collab.qr_token,
                            portrait_url: portraitSignedUrl || null,
                            has_real_photo: Boolean(portraitSignedUrl),
                        },
                    ]}
                />
            )}
        </div>
    );
}
