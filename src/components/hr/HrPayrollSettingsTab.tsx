'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Sliders, Save, KeyRound, Building2, FileSpreadsheet, Copy } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatEntrySideLabel, formatPucThirdPartyLabel } from '@/lib/hr/hrUiLabels';
import { HR_SETTINGS_HELP } from '@/lib/hr/hrSettingsHelp';
import HrInfoTooltip from './HrInfoTooltip';
import type { HrEffectiveRole } from './HrCollaboratorDrawer';

interface Props {
    hrRole?: HrEffectiveRole;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

const PARAM_KEYS = [
    { key: 'hr_payroll_smlv', label: 'SMLV (COP)' },
    { key: 'hr_payroll_transport_allowance', label: 'Auxilio Transporte (COP)' },
    { key: 'hr_payroll_health_employee_pct', label: 'Salud Empleado (%)' },
    { key: 'hr_payroll_pension_employee_pct', label: 'Pensión Empleado (%)' },
    { key: 'hr_payroll_purchase_cap_pct', label: 'Tope Compras Nómina (%)' },
    { key: 'hr_payroll_weekly_legal_hours', label: 'Jornada Semanal Legal (h)' },
    { key: 'hr_payroll_monthly_hours_divisor', label: 'Divisor Valor Hora (h/mes)' },
    { key: 'hr_payroll_overtime_cap_fortnight', label: 'Tope Extras Quincena (h)' },
    { key: 'hr_payroll_mult_hed', label: 'Extra Diurna (mult.)' },
    { key: 'hr_payroll_mult_hen', label: 'Extra Nocturna (mult.)' },
    { key: 'hr_payroll_mult_rn', label: 'Recargo Nocturno (+)' },
    { key: 'hr_payroll_sunday_surcharge_pct', label: 'Recargo Domingo/Festivo (%)' },
    { key: 'hr_payroll_min_net_pay_value', label: 'Mínimo Neto Protegido' },
    { key: 'hr_payroll_cutover_date', label: 'Fecha Corte Nómina' },
    { key: 'employee_free_shipping_min', label: 'Mínimo Envío Gratis (pesos)' },
];

const LETTERHEAD_KEYS = [
    { key: 'hr_payroll_company_name', label: 'Razón Social' },
    { key: 'hr_payroll_company_nit', label: 'NIT Empresa' },
    { key: 'hr_payroll_company_phone', label: 'Teléfono' },
    { key: 'hr_payroll_company_address', label: 'Dirección' },
    { key: 'hr_payroll_wo_doc_type', label: 'Tipo de documento (World Office)' },
    { key: 'hr_payroll_wo_prefix', label: 'Prefijo de comprobante (World Office)' },
    { key: 'hr_payroll_wo_next_consecutive', label: 'Próximo consecutivo (World Office)' },
];

const PAYER_KEYS = [
    { key: 'hr_payroll_payer_bank', label: 'Banco dispersor' },
    { key: 'hr_payroll_payer_account', label: 'Cuenta débito' },
    { key: 'hr_payroll_payer_account_type', label: 'Tipo de cuenta' },
    { key: 'hr_payroll_payer_bancolombia_agreement', label: 'Convenio Bancolombia PAB' },
    { key: 'hr_payroll_payer_davivienda_agreement', label: 'Convenio Davivienda' },
    { key: 'hr_payroll_payer_bogota_agreement', label: 'Convenio Banco de Bogotá' },
];

export default function HrPayrollSettingsTab({ hrRole = 'manager', onNotify }: Props) {
    const canEdit = hrRole === 'admin' || hrRole === 'manager';
    const showSensitive = hrRole !== 'assistant';

    const [section, setSection] = useState<'params' | 'letterhead' | 'payer' | 'puc' | 'kiosk'>('params');
    const [values, setValues] = useState<Record<string, string>>({});
    const [woMap, setWoMap] = useState<any[]>([]);
    const [hasKioskToken, setHasKioskToken] = useState(false);
    const [newKioskToken, setNewKioskToken] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const getToken = async () => (await supabase.auth.getSession()).data.session?.access_token || '';

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/settings', { headers: { Authorization: `Bearer ${token}` } });
            const data = await res.json();
            if (data.success) {
                const map: Record<string, string> = {};
                (data.settings || []).forEach((r: any) => { map[r.key] = String(r.value ?? ''); });
                setValues(map);
                setWoMap(data.woAccountMap || []);
                setHasKioskToken(Boolean(data.hasKioskToken));
            }
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const saveSection = async (sec: 'payroll_params' | 'company_letterhead' | 'bank_payer', keys: string[]) => {
        setSaving(true);
        try {
            const payload: Record<string, string> = {};
            keys.forEach((k) => { if (values[k] !== undefined) payload[k] = values[k]; });
            const token = await getToken();
            const res = await fetch('/api/hr/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ section: sec, payload }),
            });
            if (!res.ok) {
                const d = await res.json();
                onNotify(d.error || 'Error guardando configuración.', 'error');
                return;
            }
            onNotify('Configuración guardada y auditada.', 'success');
        } finally {
            setSaving(false);
        }
    };

    const handleRotateToken = async () => {
        setSaving(true);
        try {
            const token = await getToken();
            const res = await fetch('/api/hr/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ section: 'rotate_kiosk_token' }),
            });
            const data = await res.json();
            if (res.ok && data.plainToken) {
                setNewKioskToken(data.plainToken);
                setHasKioskToken(true);
                onNotify('Código de estación renovado. Cópialo ahora (se muestra una única vez).', 'success');
            }
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B' }}>Cargando configuración HR...</div>;

    return (
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1.15rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap', backgroundColor: '#F1F5F9', padding: '4px', borderRadius: '10px', alignSelf: 'flex-start' }}>
                <button type="button" onClick={() => setSection('params')} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: section === 'params' ? '#FFFFFF' : 'transparent', color: section === 'params' ? '#065F46' : '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: section === 'params' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                    <Sliders size={14} /> Parámetros Legales
                </button>
                <button type="button" onClick={() => setSection('letterhead')} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: section === 'letterhead' ? '#FFFFFF' : 'transparent', color: section === 'letterhead' ? '#065F46' : '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: section === 'letterhead' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                    <Building2 size={14} /> Membrete y World Office
                </button>
                {showSensitive && (
                    <>
                        <button type="button" onClick={() => setSection('payer')} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: section === 'payer' ? '#FFFFFF' : 'transparent', color: section === 'payer' ? '#065F46' : '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: section === 'payer' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                            <Building2 size={14} /> Cuenta Dispersora
                        </button>
                        <button type="button" onClick={() => setSection('puc')} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: section === 'puc' ? '#FFFFFF' : 'transparent', color: section === 'puc' ? '#065F46' : '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: section === 'puc' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                            <FileSpreadsheet size={14} /> Cuentas Contables ({woMap.length})
                        </button>
                        <button type="button" onClick={() => setSection('kiosk')} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: section === 'kiosk' ? '#FFFFFF' : 'transparent', color: section === 'kiosk' ? '#065F46' : '#475569', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', boxShadow: section === 'kiosk' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none' }}>
                            <KeyRound size={14} /> Estación Biométrica
                        </button>
                    </>
                )}
            </div>

            {(section === 'params' || section === 'letterhead' || (section === 'payer' && showSensitive)) && (
                <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                        {(section === 'params' ? PARAM_KEYS : section === 'letterhead' ? LETTERHEAD_KEYS : PAYER_KEYS).map((f) => (
                            <div key={f.key}>
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.72rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                    <span>{f.label}</span>
                                    {HR_SETTINGS_HELP[f.key] && (
                                        <HrInfoTooltip text={HR_SETTINGS_HELP[f.key]} label={`Ayuda sobre ${f.label}`} />
                                    )}
                                </label>
                                {f.key === 'hr_payroll_payer_bank' ? (
                                    <select
                                        disabled={!canEdit}
                                        value={String(values[f.key] || 'bancolombia').toLowerCase()}
                                        onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                                        style={{ width: '100%', minHeight: '40px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 700, boxSizing: 'border-box', backgroundColor: '#FFFFFF' }}
                                    >
                                        <option value="bancolombia">Bancolombia</option>
                                        <option value="davivienda">Davivienda</option>
                                        <option value="bogota">Banco de Bogotá</option>
                                    </select>
                                ) : f.key === 'hr_payroll_payer_account_type' ? (
                                    <select
                                        disabled={!canEdit}
                                        value={String(values[f.key] || 'ahorros').toLowerCase()}
                                        onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                                        style={{ width: '100%', minHeight: '40px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 700, boxSizing: 'border-box', backgroundColor: '#FFFFFF' }}
                                    >
                                        <option value="ahorros">Ahorros</option>
                                        <option value="corriente">Corriente</option>
                                    </select>
                                ) : (
                                    <input
                                        type="text"
                                        inputMode={section === 'params' && !f.key.includes('date') ? 'decimal' : 'text'}
                                        disabled={!canEdit}
                                        value={values[f.key] ?? ''}
                                        onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                                        style={{ width: '100%', minHeight: '40px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: 700, boxSizing: 'border-box' }}
                                    />
                                )}
                            </div>
                        ))}
                    </div>
                    {canEdit && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => void saveSection(
                                    section === 'params' ? 'payroll_params' : section === 'letterhead' ? 'company_letterhead' : 'bank_payer',
                                    (section === 'params' ? PARAM_KEYS : section === 'letterhead' ? LETTERHEAD_KEYS : PAYER_KEYS).map((x) => x.key)
                                )}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#0D7A57', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 16px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                            >
                                <Save size={14} /> Guardar
                            </button>
                        </div>
                    )}
                </>
            )}

            {section === 'puc' && showSensitive && (
                <div style={{ maxHeight: '62vh', overflowY: 'auto', overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: '10px' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.76rem' }}>
                        <thead>
                            <tr>
                                {['Concepto', 'Centro', 'PUC', 'Tipo', 'Tercero'].map((h) => (
                                    <th key={h} style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: 800, padding: '8px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {woMap.map((r) => (
                                <tr key={r.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                    <td style={{ padding: '6px 8px', fontWeight: 700 }}>{r.concept_code}</td>
                                    <td style={{ padding: '6px 8px' }}>{r.cost_center_scope}</td>
                                    <td style={{ padding: '6px 8px' }}>
                                        <input
                                            type="text"
                                            disabled={!canEdit}
                                            defaultValue={r.puc_account}
                                            onBlur={async (e) => {
                                                const next = e.target.value.trim();
                                                if (next && next !== r.puc_account && canEdit) {
                                                    const token = await getToken();
                                                    await fetch('/api/hr/settings', {
                                                        method: 'PATCH',
                                                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                                                        body: JSON.stringify({ section: 'wo_account_map', payload: [{ id: r.id, puc_account: next }] }),
                                                    });
                                                    onNotify(`Cuenta contable ${r.concept_code} actualizada.`, 'success');
                                                }
                                            }}
                                            style={{ width: '90px', padding: '3px 6px', borderRadius: '6px', border: '1px solid #CBD5E1', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                                        />
                                    </td>
                                    <td style={{ padding: '6px 8px' }}>{formatEntrySideLabel(r.entry_type)}</td>
                                    <td style={{ padding: '6px 8px' }}>{formatPucThirdPartyLabel(r.third_party_mode)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {section === 'kiosk' && showSensitive && (
                <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '10px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 800, color: '#0F172A' }}>
                        <span>Estado de la estación biométrica: {hasKioskToken ? 'Vinculada y activa' : 'Pendiente de vincular'}</span>
                        <HrInfoTooltip text={HR_SETTINGS_HELP.hr_biometrics_kiosk_station} label="Ayuda sobre la estación biométrica" />
                    </div>
                    {canEdit && (
                        <button type="button" disabled={saving} onClick={() => void handleRotateToken()} style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#0F172A', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '8px 14px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}>
                            <KeyRound size={14} /> Generar Nuevo Código de Estación
                        </button>
                    )}
                    {newKioskToken && (
                        <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #10B981', borderRadius: '8px', padding: '0.75rem', fontSize: '0.78rem', wordBreak: 'break-all', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <code>{newKioskToken}</code>
                            <button type="button" onClick={() => { navigator.clipboard.writeText(newKioskToken); onNotify('Código copiado.', 'success'); }} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #0D7A57', backgroundColor: '#FFFFFF', cursor: 'pointer', fontWeight: 700 }}>
                                <Copy size={12} /> Copiar
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
