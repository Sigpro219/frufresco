'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Activity, KeyRound, ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { THEME } from '@/lib/adminTheme';
import {
    canManageSystemGovernance,
    canViewAuditCenter,
    parseSystemRolesSetting,
    type SystemRoleConfig,
} from '@/lib/audit/governanceAuth';
import { GovernanceTooltip } from '@/components/admin/audit/GovernanceTooltip';
import { ActivityTab } from '@/components/admin/audit/ActivityTab';
import { HealthAndAlertsTab } from '@/components/admin/audit/HealthAndAlertsTab';
import { ExceptionsTab } from '@/components/admin/audit/ExceptionsTab';
import { GovernanceAiCopilot, type GovernanceCopilotPrefill } from '@/components/admin/audit/GovernanceAiCopilot';

type GovernanceTabId = 'activity' | 'exceptions' | 'health';

export default function GovernanceControlCenterPage() {
    const { profile, loading: authLoading } = useAuth();
    const router = useRouter();

    const [activeTab, setActiveTab] = useState<GovernanceTabId>('activity');
    const [systemRoles, setSystemRoles] = useState<SystemRoleConfig[]>([]);
    const [rolesLoaded, setRolesLoaded] = useState(false);
    const [copilotRequest, setCopilotRequest] = useState<GovernanceCopilotPrefill | null>(null);

    const handleInvestigateCase = (prompt: string) => {
        setCopilotRequest({ prompt, nonce: Date.now() });
    };

    useEffect(() => {
        let mounted = true;
        const loadRoles = async () => {
            try {
                const { data } = await supabase
                    .from('app_settings')
                    .select('value')
                    .eq('key', 'system_roles')
                    .maybeSingle();
                if (mounted) {
                    setSystemRoles(parseSystemRolesSetting(data?.value));
                }
            } catch {
                if (mounted) setSystemRoles([]);
            } finally {
                if (mounted) setRolesLoaded(true);
            }
        };
        loadRoles();
        return () => {
            mounted = false;
        };
    }, []);

    const canView = canViewAuditCenter(profile, systemRoles);
    const canManage = canManageSystemGovernance(profile, systemRoles);

    useEffect(() => {
        if (!authLoading && rolesLoaded) {
            if (!profile || !canView) {
                router.push('/admin');
            }
        }
    }, [authLoading, rolesLoaded, profile, canView, router]);

    useEffect(() => {
        if (!canManage && activeTab === 'exceptions') {
            setActiveTab('activity');
        }
    }, [canManage, activeTab]);

    if (authLoading || !rolesLoaded) {
        return (
            <div style={{ minHeight: '100vh', backgroundColor: THEME.colors.background, padding: '40px', textAlign: 'center', color: THEME.colors.textSecondary }}>
                Cargando Centro de Control y Gobernanza...
            </div>
        );
    }

    if (!profile || !canView) {
        return null;
    }

    const tabs: Array<{
        id: GovernanceTabId;
        label: string;
        icon: React.ReactNode;
        tooltip: string;
        restricted?: boolean;
    }> = [
        {
            id: 'activity',
            label: 'Actividad de Operación',
            icon: <Activity size={16} />,
            tooltip: 'Muestra en lenguaje claro quién realizó cada cambio importante en pedidos, precios, clientes y facturación.',
        },
        ...(canManage
            ? [
                  {
                      id: 'exceptions' as GovernanceTabId,
                      label: 'Permisos Especiales',
                      icon: <KeyRound size={16} />,
                      tooltip: 'Aquí apruebas o rechazas solicitudes del equipo cuando necesitan hacer una operación por fuera de la regla normal.',
                      restricted: true,
                  },
              ]
            : []),
        {
            id: 'health',
            label: 'Salud y Alertas del Sistema',
            icon: <ShieldCheck size={16} />,
            tooltip: 'Revisa el semáforo de los 5 servicios clave del sistema y las alertas detectadas en operación.',
        },
    ];

    return (
        <div
            style={{
                minHeight: '100vh',
                backgroundColor: THEME.colors.background,
                padding: '24px 20px 48px 20px',
                fontFamily: THEME.typography.fontFamilyMain,
            }}
        >
            <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                {/* Header */}
                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.xl,
                        padding: '20px 24px',
                        boxShadow: THEME.shadow.sm,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '14px',
                    }}
                >
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <Link
                                href="/admin"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    color: THEME.colors.textSecondary,
                                    textDecoration: 'none',
                                    fontSize: '0.82rem',
                                    fontWeight: 700,
                                }}
                            >
                                <ArrowLeft size={15} />
                                Volver al Panel
                            </Link>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                            <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 900, color: THEME.colors.textMain }}>
                                Centro de Control y Gobernanza
                            </h1>
                            <GovernanceTooltip text="Espacio de supervisión en lenguaje cotidiano para revisar movimientos de operación, vigilar la salud del sistema, aprobar permisos especiales e investigar casos." />
                        </div>
                        <p style={{ margin: '4px 0 0 0', fontSize: '0.86rem', color: THEME.colors.textSecondary }}>
                            Supervisión operativa en lenguaje claro, sin código técnico.
                        </p>
                    </div>

                    <div
                        style={{
                            padding: '8px 14px',
                            borderRadius: THEME.radius.md,
                            backgroundColor: THEME.colors.primaryLight,
                            color: THEME.colors.primary,
                            fontSize: '0.8rem',
                            fontWeight: 800,
                        }}
                    >
                        {canManage ? 'Perfil: Dirección de Gobernanza' : 'Perfil: Consulta Operativa'}
                    </div>
                </div>

                {/* Navegación de Pestañas */}
                <div
                    role="tablist"
                    aria-label="Secciones de Gobernanza"
                    style={{
                        display: 'flex',
                        gap: '8px',
                        flexWrap: 'wrap',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        paddingBottom: '8px',
                    }}
                >
                    {tabs.map((tab) => {
                        const isActive = activeTab === tab.id;
                        return (
                            <div
                                key={tab.id}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            >
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={isActive}
                                    onClick={() => setActiveTab(tab.id)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        padding: '10px 16px',
                                        borderRadius: THEME.radius.md,
                                        border: isActive
                                            ? `1px solid ${THEME.colors.primary}`
                                            : `1px solid ${THEME.colors.border}`,
                                        backgroundColor: isActive ? THEME.colors.primary : '#FFFFFF',
                                        color: isActive ? '#FFFFFF' : THEME.colors.textMain,
                                        fontWeight: 700,
                                        fontSize: '0.86rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    {tab.icon}
                                    {tab.label}
                                </button>
                                <GovernanceTooltip text={tab.tooltip} />
                            </div>
                        );
                    })}
                </div>

                {/* Contenido Activo */}
                {activeTab === 'activity' && (
                    <ActivityTab
                        canManageGovernance={canManage}
                        onInvestigate={canManage ? handleInvestigateCase : undefined}
                    />
                )}
                {activeTab === 'health' && (
                    <HealthAndAlertsTab
                        canManageGovernance={canManage}
                        onInvestigate={canManage ? handleInvestigateCase : undefined}
                    />
                )}
                {activeTab === 'exceptions' && canManage && <ExceptionsTab />}
            </div>

            {canManage && <GovernanceAiCopilot prefillCase={copilotRequest} />}
        </div>
    );
}
