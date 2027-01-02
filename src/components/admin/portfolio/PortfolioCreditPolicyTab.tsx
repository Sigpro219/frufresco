'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, Save, ShieldAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface PortfolioCreditPolicyTabProps {
    canEdit: boolean;
    onToast?: (toast: { type: 'success' | 'error' | 'warning' | 'info'; message: string }) => void;
}

export default function PortfolioCreditPolicyTab({ canEdit, onToast }: PortfolioCreditPolicyTabProps) {
    const [mode, setMode] = useState<'alert' | 'block'>('alert');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const loadPolicy = useCallback(async () => {
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'billing_credit_guard_mode')
                .maybeSingle();
            if (error) throw error;
            setMode(String(data?.value || '').toLowerCase() === 'block' ? 'block' : 'alert');
        } catch (err) {
            console.error('Error loading billing_credit_guard_mode:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadPolicy();
    }, [loadPolicy]);

    const handleSave = async () => {
        if (!canEdit || saving) return;
        setSaving(true);
        try {
            const { error } = await supabase.from('app_settings').upsert(
                {
                    key: 'billing_credit_guard_mode',
                    value: mode,
                    description: 'Política de control de mora y cupo B2B (alert | block)',
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'key' }
            );
            if (error) throw error;
            onToast?.({ type: 'success', message: 'Política de Mora y Cupo B2B actualizada.' });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error guardando política de crédito';
            onToast?.({ type: 'error', message: msg });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div style={{ maxWidth: '820px', margin: '0 auto', backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', padding: '1.35rem', boxShadow: '0 2px 8px rgba(0,0,0,0.03)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.85rem', marginBottom: '1.15rem' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <h2 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                            <ShieldAlert size={17} color="#0D7A57" /> Control Mora y Cupo B2B
                        </h2>
                        {!canEdit && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '999px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', color: '#475569', fontSize: '0.7rem', fontWeight: 700 }}>
                                <Eye size={11} /> Solo consulta
                            </span>
                        )}
                    </div>
                    <p style={{ margin: '3px 0 0 0', fontSize: '0.75rem', color: '#64748B' }}>
                        Define el comportamiento automático en toma de pedidos cuando un cliente B2B supera su cupo aprobado o presenta facturas vencidas.
                    </p>
                </div>

                {canEdit && (
                    <button
                        type="button"
                        disabled={loading || saving}
                        onClick={() => void handleSave()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '0.45rem 1rem',
                            borderRadius: '8px',
                            border: 'none',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.78rem',
                            cursor: loading || saving ? 'not-allowed' : 'pointer',
                        }}
                    >
                        <Save size={14} /> {saving ? 'Guardando...' : 'Guardar Política'}
                    </button>
                )}
            </div>

            {loading ? (
                <div style={{ padding: '1.5rem', textAlign: 'center', fontSize: '0.82rem', color: '#64748B' }}>
                    Cargando configuración de política...
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.9rem' }}>
                    <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setMode('alert')}
                        style={{
                            textAlign: 'left',
                            padding: '1rem',
                            borderRadius: '12px',
                            border: mode === 'alert' ? '2px solid #0D7A57' : '1px solid #CBD5E1',
                            backgroundColor: mode === 'alert' ? '#ECFDF5' : '#FFFFFF',
                            cursor: canEdit ? 'pointer' : 'not-allowed',
                            opacity: !canEdit && mode !== 'alert' ? 0.65 : 1,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 900, color: mode === 'alert' ? '#065F46' : '#0F172A' }}>
                            <CheckCircle2 size={16} color={mode === 'alert' ? '#0D7A57' : '#64748B'} />
                            Alerta preventiva (permite continuar)
                        </div>
                        <p style={{ margin: '6px 0 0 0', fontSize: '0.74rem', color: '#475569', lineHeight: 1.45 }}>
                            Muestra advertencia de mora o exceso de cupo al equipo comercial/operativo, pero permite radicar el pedido.
                        </p>
                    </button>

                    <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setMode('block')}
                        style={{
                            textAlign: 'left',
                            padding: '1rem',
                            borderRadius: '12px',
                            border: mode === 'block' ? '2px solid #DC2626' : '1px solid #CBD5E1',
                            backgroundColor: mode === 'block' ? '#FEF2F2' : '#FFFFFF',
                            cursor: canEdit ? 'pointer' : 'not-allowed',
                            opacity: !canEdit && mode !== 'block' ? 0.65 : 1,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 900, color: mode === 'block' ? '#991B1B' : '#0F172A' }}>
                            <AlertTriangle size={16} color={mode === 'block' ? '#DC2626' : '#64748B'} />
                            Bloqueo duro por mora / cupo
                        </div>
                        <p style={{ margin: '6px 0 0 0', fontSize: '0.74rem', color: '#475569', lineHeight: 1.45 }}>
                            Bloquea la creación o confirmación de nuevos pedidos B2B cuando exista mora vencida o cupo agotado hasta recibir recaudo.
                        </p>
                    </button>
                </div>
            )}
        </div>
    );
}
