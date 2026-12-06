'use client';

import React, { useState, useEffect } from 'react';
import { Sliders, Save, CheckCircle2, Info } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { DEFAULT_PAYROLL_PARAMS } from '@/lib/hr/payrollEngine';

interface Props {
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
    onSaved?: (params: {
        smlv: number;
        transportAllowance: number;
        healthPct: number;
        pensionPct: number;
        purchaseCapPct: number;
    }) => void;
}

export default function HrPayrollSettingsTab({ onNotify, onSaved }: Props) {
    const [smlv, setSmlv] = useState(String(DEFAULT_PAYROLL_PARAMS.smlv));
    const [transportAllowance, setTransportAllowance] = useState(String(DEFAULT_PAYROLL_PARAMS.transportAllowance));
    const [healthPct, setHealthPct] = useState(String(DEFAULT_PAYROLL_PARAMS.healthPct));
    const [pensionPct, setPensionPct] = useState(String(DEFAULT_PAYROLL_PARAMS.pensionPct));
    const [purchaseCapPct, setPurchaseCapPct] = useState(String(DEFAULT_PAYROLL_PARAMS.purchaseCapPct));
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        (async () => {
            setLoading(true);
            try {
                const { data } = await supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', [
                        'hr_payroll_smlv',
                        'hr_payroll_transport_allowance',
                        'hr_payroll_health_employee_pct',
                        'hr_payroll_pension_employee_pct',
                        'hr_payroll_purchase_cap_pct',
                    ]);
                const map = new Map<string, string>();
                (data || []).forEach((r: any) => map.set(r.key, String(r.value || '')));
                if (map.get('hr_payroll_smlv')) setSmlv(map.get('hr_payroll_smlv')!);
                if (map.get('hr_payroll_transport_allowance')) setTransportAllowance(map.get('hr_payroll_transport_allowance')!);
                if (map.get('hr_payroll_health_employee_pct')) setHealthPct(map.get('hr_payroll_health_employee_pct')!);
                if (map.get('hr_payroll_pension_employee_pct')) setPensionPct(map.get('hr_payroll_pension_employee_pct')!);
                if (map.get('hr_payroll_purchase_cap_pct')) setPurchaseCapPct(map.get('hr_payroll_purchase_cap_pct')!);
            } finally {
                setLoading(false);
            }
        })();
    }, []);

    const handleSave = async () => {
        setSaving(true);
        try {
            const payload = [
                { key: 'hr_payroll_smlv', value: String(Number(smlv) || DEFAULT_PAYROLL_PARAMS.smlv), description: 'Salario Mínimo Legal Vigente (COP)' },
                { key: 'hr_payroll_transport_allowance', value: String(Number(transportAllowance) || DEFAULT_PAYROLL_PARAMS.transportAllowance), description: 'Auxilio de Transporte mensual (COP)' },
                { key: 'hr_payroll_health_employee_pct', value: String(Number(healthPct) || DEFAULT_PAYROLL_PARAMS.healthPct), description: 'Aporte Salud empleado (%)' },
                { key: 'hr_payroll_pension_employee_pct', value: String(Number(pensionPct) || DEFAULT_PAYROLL_PARAMS.pensionPct), description: 'Aporte Pensión empleado (%)' },
                { key: 'hr_payroll_purchase_cap_pct', value: String(Number(purchaseCapPct) || DEFAULT_PAYROLL_PARAMS.purchaseCapPct), description: 'Tope máximo mensual de compras por nómina (%)' },
            ];
            const { error } = await supabase.from('app_settings').upsert(payload, { onConflict: 'key' });
            if (error) throw error;
            onNotify('Parámetros laborales y tope mensual actualizados.', 'success');
            onSaved?.({
                smlv: Number(smlv) || DEFAULT_PAYROLL_PARAMS.smlv,
                transportAllowance: Number(transportAllowance) || DEFAULT_PAYROLL_PARAMS.transportAllowance,
                healthPct: Number(healthPct) || DEFAULT_PAYROLL_PARAMS.healthPct,
                pensionPct: Number(pensionPct) || DEFAULT_PAYROLL_PARAMS.pensionPct,
                purchaseCapPct: Number(purchaseCapPct) || DEFAULT_PAYROLL_PARAMS.purchaseCapPct,
            });
        } catch (err: any) {
            onNotify(err?.message || 'Error guardando parámetros laborales.', 'error');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>Cargando parámetros laborales...</div>;
    }

    const fieldStyle: React.CSSProperties = {
        width: '100%', padding: '0.6rem 0.85rem', borderRadius: '8px', border: '1px solid #CBD5E1',
        fontSize: '0.88rem', fontWeight: '700', color: '#0F172A', boxSizing: 'border-box'
    };

    return (
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1.25rem', maxWidth: '860px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.5rem' }}>
                <Sliders size={18} color="#0D7A57" />
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: '800', color: '#0F172A' }}>
                    Parámetros Legales de Nómina y Tope de Compras
                </h3>
            </div>
            <p style={{ margin: '0 0 1.25rem 0', fontSize: '0.8rem', color: '#64748B' }}>
                Estas variables alimentan el cálculo del cupo mensual de compras (Landing 5% + Segundas) y la liquidación quincenal en los desprendibles Golden Print.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
                <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#334155', marginBottom: '5px' }}>
                        Salario Mínimo Legal Vigente (SMLV COP)
                    </label>
                    <input type="number" value={smlv} onChange={(e) => setSmlv(e.target.value)} style={fieldStyle} />
                </div>
                <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#334155', marginBottom: '5px' }}>
                        Auxilio de Transporte Mensual (COP)
                    </label>
                    <input type="number" value={transportAllowance} onChange={(e) => setTransportAllowance(e.target.value)} style={fieldStyle} />
                </div>
                <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#334155', marginBottom: '5px' }}>
                        Tope Mensual Compras por Nómina (%)
                    </label>
                    <input type="number" min="1" max="100" value={purchaseCapPct} onChange={(e) => setPurchaseCapPct(e.target.value)} style={fieldStyle} />
                </div>
                <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#334155', marginBottom: '5px' }}>
                        Aporte Salud Empleado (% IBC)
                    </label>
                    <input type="number" step="0.1" value={healthPct} onChange={(e) => setHealthPct(e.target.value)} style={fieldStyle} />
                </div>
                <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#334155', marginBottom: '5px' }}>
                        Aporte Pensión Empleado (% IBC)
                    </label>
                    <input type="number" step="0.1" value={pensionPct} onChange={(e) => setPensionPct(e.target.value)} style={fieldStyle} />
                </div>
            </div>

            <div style={{
                marginTop: '1.15rem', padding: '0.75rem 1rem', borderRadius: '10px', backgroundColor: '#F8FAFC',
                border: '1px solid #E2E8F0', fontSize: '0.76rem', color: '#475569', display: 'flex', alignItems: 'center', gap: '8px'
            }}>
                <Info size={15} color="#1D4ED8" />
                <span>
                    Si un colaborador tiene <code>base_salary = $0</code> en su ficha, el sistema aplica como respaldo el <strong>{purchaseCapPct}% de 1 SMLV</strong> (${Math.round((Number(smlv) || DEFAULT_PAYROLL_PARAMS.smlv) * ((Number(purchaseCapPct) || 30) / 100)).toLocaleString('es-CO')} COP).
                </span>
            </div>

            <div style={{ marginTop: '1.25rem', display: 'flex', justifyContent: 'flex-end' }}>
                <button
                    type="button"
                    disabled={saving}
                    onClick={handleSave}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '0.65rem 1.25rem',
                        borderRadius: '10px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF',
                        fontWeight: '800', fontSize: '0.84rem', cursor: 'pointer'
                    }}
                >
                    {saving ? <Save size={15} /> : <CheckCircle2 size={15} />}
                    <span>{saving ? 'Guardando...' : 'Guardar Parámetros'}</span>
                </button>
            </div>
        </div>
    );
}
