'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { Users, CalendarClock, ShoppingBag, Calculator, Settings, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/authContext';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import type { HrEffectiveRole } from '@/components/hr/HrCollaboratorDrawer';
import type { OperacionSubtab } from '@/components/hr/HrOperacionTab';
import type { BeneficiosSubtab } from '@/components/hr/HrBeneficiosTab';
import type { NominaSubtab } from '@/components/hr/HrNominaTab';
import type { ConfigSubtab } from '@/components/hr/HrConfigTab';

const HrEquipoTab = dynamic(() => import('@/components/hr/HrEquipoTab'), { ssr: false });
const HrOperacionTab = dynamic(() => import('@/components/hr/HrOperacionTab'), { ssr: false });
const HrBeneficiosTab = dynamic(() => import('@/components/hr/HrBeneficiosTab'), { ssr: false });
const HrNominaTab = dynamic(() => import('@/components/hr/HrNominaTab'), { ssr: false });
const HrConfigTab = dynamic(() => import('@/components/hr/HrConfigTab'), { ssr: false });

type MasterTab = 'equipo' | 'operacion' | 'beneficios' | 'nomina' | 'config';

function HrShellContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { user, profile } = useAuth();
    const [rolesConfig, setRolesConfig] = useState<RoleConfigLike[]>([]);
    const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'warning' } | null>(null);

    const activeTab = (searchParams.get('tab') as MasterTab) || 'equipo';
    const activeSub = searchParams.get('sub') || '';

    useEffect(() => {
        if (!user?.id) return;
        supabase
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle()
            .then(({ data }) => {
                if (data?.value) {
                    try {
                        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
                        if (Array.isArray(parsed)) setRolesConfig(parsed as RoleConfigLike[]);
                    } catch {}
                }
            });
    }, [user?.id]);

    const normRole = String(profile?.role || '').trim().toLowerCase();
    const hrRole: HrEffectiveRole =
        normRole === 'admin' || normRole === 'sys_admin'
            ? 'admin'
            : checkUserPermission(profile, 'admin.hr.manager', rolesConfig)
                ? 'manager'
                : checkUserPermission(profile, 'admin.hr.assistant', rolesConfig)
                    ? 'assistant'
                    : 'auditor';

    const onNotify = useCallback((msg: string, type: 'success' | 'error' | 'warning' = 'success') => {
        setToast({ msg, type });
        setTimeout(() => setToast(null), 5000);
    }, []);

    const navigateTab = useCallback(
        (tab: MasterTab, sub?: string) => {
            const params = new URLSearchParams();
            params.set('tab', tab);
            if (sub) params.set('sub', sub);
            router.replace(`/admin/hr?${params.toString()}`, { scroll: false });
        },
        [router]
    );

    const masterTabs: Array<{ id: MasterTab; label: string; defaultSub?: string; icon: React.ReactNode }> = [
        { id: 'equipo', label: 'Equipo 360°', icon: <Users size={15} /> },
        { id: 'operacion', label: 'Operación Diaria', defaultSub: 'asistencia', icon: <CalendarClock size={15} /> },
        { id: 'beneficios', label: 'Beneficios & QR', defaultSub: 'qr', icon: <ShoppingBag size={15} /> },
        { id: 'nomina', label: 'Nómina & Pagos', defaultSub: 'quincena', icon: <Calculator size={15} /> },
        { id: 'config', label: 'Gobierno & Config', defaultSub: 'parametros', icon: <Settings size={15} /> },
    ];

    return (
        <main style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', padding: '1rem 1.25rem 3rem 1.25rem' }}>
            <div style={{ maxWidth: '1600px', margin: '0 auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.9rem' }}>
                    <div>
                        <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A' }}>
                            Talento Humano, Nómina & Cumplimiento
                        </h1>
                        <div style={{ fontSize: '0.78rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                            <ShieldCheck size={14} color={THEME.colors.primary} />
                            Rol activo: <b>{hrRole.toUpperCase()}</b> · Escenario 695
                        </div>
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {masterTabs.map((t) => (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => navigateTab(t.id, t.defaultSub)}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '8px 14px',
                                    borderRadius: '10px',
                                    fontSize: '0.82rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    border: activeTab === t.id ? 'none' : '1px solid #CBD5E1',
                                    backgroundColor: activeTab === t.id ? THEME.colors.primary : '#FFFFFF',
                                    color: activeTab === t.id ? '#FFFFFF' : '#334155',
                                }}
                            >
                                {t.icon} {t.label}
                            </button>
                        ))}
                    </div>
                </div>

                {toast && (
                    <div
                        style={{
                            marginBottom: '0.9rem',
                            padding: '10px 14px',
                            borderRadius: '10px',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            backgroundColor: toast.type === 'error' ? '#FEE2E2' : toast.type === 'warning' ? '#FEF3C7' : '#DCFCE7',
                            color: toast.type === 'error' ? '#991B1B' : toast.type === 'warning' ? '#92400E' : '#166534',
                            border: `1px solid ${toast.type === 'error' ? '#FECACA' : toast.type === 'warning' ? '#FDE68A' : '#BBF7D0'}`,
                        }}
                    >
                        {toast.msg}
                    </div>
                )}

                {activeTab === 'equipo' && <HrEquipoTab hrRole={hrRole} onNotify={onNotify} />}
                {activeTab === 'operacion' && (
                    <HrOperacionTab
                        hrRole={hrRole}
                        subtab={(activeSub as OperacionSubtab) || 'asistencia'}
                        onChangeSubtab={(s) => navigateTab('operacion', s)}
                        onNotify={onNotify}
                    />
                )}
                {activeTab === 'beneficios' && (
                    <HrBeneficiosTab
                        hrRole={hrRole}
                        subtab={(activeSub as BeneficiosSubtab) || 'qr'}
                        onChangeSubtab={(s) => navigateTab('beneficios', s)}
                        onNotify={onNotify}
                    />
                )}
                {activeTab === 'nomina' && (
                    <HrNominaTab
                        hrRole={hrRole}
                        subtab={(activeSub as NominaSubtab) || 'quincena'}
                        onChangeSubtab={(s) => navigateTab('nomina', s)}
                        onNotify={onNotify}
                    />
                )}
                {activeTab === 'config' && (
                    <HrConfigTab
                        hrRole={hrRole}
                        subtab={(activeSub as ConfigSubtab) || 'parametros'}
                        onChangeSubtab={(s) => navigateTab('config', s)}
                        onNotify={onNotify}
                    />
                )}
            </div>
        </main>
    );
}

export default function AdminHrPage() {
    return (
        <Suspense fallback={<div style={{ padding: '2rem', textAlign: 'center', color: '#64748B' }}>Cargando Talento Humano...</div>}>
            <HrShellContent />
        </Suspense>
    );
}
