'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Toast from '@/components/Toast';
import { useAuth } from '@/lib/authContext';
import GeofencingManager from '@/components/admin/GeofencingManager';
import StrategyControlTower from '@/components/admin/StrategyControlTower';
import { MapPin, BarChart3 } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';

type Tab = 'control_tower' | 'geofencing';

interface AppSetting {
    key: string;
    value: string;
    description: string;
}

export default function AdminStrategyPage() {
    const [activeTab, setActiveTab] = useState<Tab>('control_tower');
    const { profile } = useAuth();
    const [settings, setSettings] = useState<AppSetting[]>([]);
    const [saving, setSaving] = useState(false);

    const fetchData = async () => {
        try {
            const { data } = await supabase.from('app_settings').select('*');
            if (data) setSettings(data as AppSetting[]);
        } catch (err) {
            console.error('Error fetching strategy settings:', err);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const handleSaveGeofence = async (key: string, poly: string) => {
        setSaving(true);
        try {
            const { error } = await supabase
                .from('app_settings')
                .upsert(
                    { key, value: poly, updated_at: new Date().toISOString() },
                    { onConflict: 'key' }
                );
            
            if (!error) {
                (window as Window & { showToast?: (m: string, s: 'success'|'error') => void }).showToast?.('Geocerca guardada con éxito ', 'success');
                await fetchData();
                return true;
            }
            return false;
        } finally {
            setSaving(false);
        }
    };

    return (
        <main style={{ minHeight: '100vh', backgroundColor: THEME.colors.background, fontFamily: THEME.typography?.fontFamilyMain || 'var(--font-outfit), sans-serif', color: THEME.colors.textMain }}>
            <Toast />
            <div style={{ maxWidth: '100%', margin: '0 auto', padding: '0.85rem 1.5rem 1.5rem' }}>
                
                {/* ── TOP HEADER & STRATEGY KPIS ── */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '1rem' }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: THEME.colors.primary, boxShadow: `0 0 8px ${THEME.colors.primary}80` }}></div>
                            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: THEME.colors.primary, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                                EXPANSIÓN COMERCIAL &bull; INTELIGENCIA DE DATOS
                            </span>
                            <span style={{ fontSize: '0.65rem', fontWeight: '700', color: THEME.colors.textSecondary, backgroundColor: THEME.colors.primaryLight, padding: '0.15rem 0.45rem', borderRadius: '6px' }}>
                                Cobertura &amp; Algoritmos
                            </span>
                        </div>
                        <h1 style={{ fontSize: '1.75rem', fontWeight: '900', color: THEME.colors.textMain, letterSpacing: '-0.02em', margin: 0, lineHeight: 1.1 }}>
                            Centro Estratégico
                        </h1>
                    </div>

                    {/* Strategy KPI Card */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 240px)', gap: '0.75rem' }}>
                        {(() => {
                            const b2cPolyStr = settings.find(s => s.key === 'geofence_b2c_poly')?.value;
                            const b2bPolyStr = settings.find(s => s.key === 'geofence_b2b_poly')?.value;
                            const activePolys = (b2cPolyStr ? 1 : 0) + (b2bPolyStr ? 1 : 0);

                            return (
                                <StrategyKPICard 
                                    title="ZONAS ACTIVAS" 
                                    value={`${activePolys} Geocercas`} 
                                    icon={<MapPin size={17} strokeWidth={2} />} 
                                    color={THEME.colors.primary} 
                                    subtitle="B2B &amp; B2C Cobertura" 
                                />
                            );
                        })()}
                    </div>
                </div>

                {/* ── SEGMENTED NAVIGATION CONTROL BAR ── */}
                <div style={{ 
                    backgroundColor: THEME.colors.surface, 
                    padding: '0.35rem 0.6rem', 
                    borderRadius: THEME.radius.lg, 
                    boxShadow: THEME.shadow.sm, 
                    border: `1px solid ${THEME.colors.border}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '0.85rem',
                    gap: '0.75rem'
                }}>
                    <div style={{ display: 'flex', gap: '0.35rem', overflowX: 'auto', scrollbarWidth: 'none' }}>
                        {[
                            { id: 'control_tower', label: 'Torre de Control (BI)', icon: <BarChart3 size={14} strokeWidth={2.2} /> },
                            { id: 'geofencing', label: 'Geocercas & Cobertura', icon: <MapPin size={14} strokeWidth={2} /> }
                        ].map((t) => {
                            const isActive = activeTab === t.id;
                            return (
                                <button 
                                    key={t.id}
                                    onClick={() => setActiveTab(t.id as any)}
                                    style={{
                                        display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.45rem 0.9rem', borderRadius: '8px', border: 'none',
                                        backgroundColor: isActive ? THEME.colors.primary : 'transparent',
                                        color: isActive ? '#FFFFFF' : THEME.colors.textSecondary,
                                        fontSize: '0.76rem', fontWeight: '800', cursor: 'pointer', transition: 'all 0.18s cubic-bezier(0.4, 0, 0.2, 1)',
                                        boxShadow: isActive ? '0 2px 6px rgba(13, 122, 87, 0.25)' : 'none',
                                        whiteSpace: 'nowrap'
                                    }}
                                    onMouseEnter={(e) => {
                                        if (!isActive) {
                                             e.currentTarget.style.backgroundColor = THEME.colors.primaryLight;
                                            e.currentTarget.style.color = THEME.colors.textMain;
                                        }
                                    }}
                                    onMouseLeave={(e) => {
                                        if (!isActive) {
                                            e.currentTarget.style.backgroundColor = 'transparent';
                                            e.currentTarget.style.color = THEME.colors.textSecondary;
                                        }
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>{t.icon}</span>
                                    {t.label}
                                </button>
                            );
                        })}
                    </div>

                    <span style={{ fontSize: '0.72rem', fontWeight: '700', color: THEME.colors.textSecondary, paddingRight: '0.5rem' }}>
                        FruFresco Intelligence Engine
                    </span>
                </div>

                {/* ── MAIN CONTENT WORKSPACE ── */}
                <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}`, padding: '1.25rem', minHeight: '620px', boxShadow: THEME.shadow.sm }}>
                    {activeTab === 'control_tower' && <StrategyControlTower />}
                    {activeTab === 'geofencing' && (
                        <GeofencingManager settings={settings} onSave={handleSaveGeofence} saving={saving} canEdit={profile?.role === 'sys_admin'} />
                    )}
                </div>
            </div>
        </main>
    );
}

function StrategyKPICard({ title, value, icon, color, subtitle }: any) {
    return (
        <div style={{
            backgroundColor: THEME.colors.surface,
            padding: '0.75rem 0.9rem',
            borderRadius: THEME.radius.lg,
            border: `1px solid ${THEME.colors.border}`,
            boxShadow: THEME.shadow.sm,
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
        }} onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-1px)';
            e.currentTarget.style.boxShadow = THEME.shadow.md;
            e.currentTarget.style.borderColor = `${color}40`;
        }} onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
            e.currentTarget.style.boxShadow = THEME.shadow.sm;
            e.currentTarget.style.borderColor = THEME.colors.border;
        }}>
            <div style={{ backgroundColor: `${color}14`, width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: color, flexShrink: 0 }}>
                {icon}
            </div>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.62rem', fontWeight: '800', color: THEME.colors.textSecondary, letterSpacing: '0.04em', textTransform: 'uppercase', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
                <div style={{ fontSize: '1.15rem', fontWeight: '900', color: THEME.colors.textMain, lineHeight: 1.1, margin: '1px 0' }}>{value}</div>
                <div style={{ fontSize: '0.62rem', color: THEME.colors.textSecondary, fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{subtitle}</div>
            </div>
        </div>
    );
}
