'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Activity, KeyRound, ArrowLeft, HelpCircle, Users, Building2 } from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { THEME } from '@/lib/adminTheme';
import {
    canManageSystemGovernance,
    canViewAuditCenter,
    parseSystemRolesSetting,
    type SystemRoleConfig,
} from '@/lib/audit/governancePolicy';
import { GovernanceTooltip } from '@/components/admin/audit/GovernanceTooltip';
import { ActivityTab } from '@/components/admin/audit/ActivityTab';
import { HealthAndAlertsTab } from '@/components/admin/audit/HealthAndAlertsTab';
import { ExceptionsTab } from '@/components/admin/audit/ExceptionsTab';
import { UsersAndPermissionsTab } from '@/components/admin/audit/UsersAndPermissionsTab';
import { SitesGovernanceTab } from '@/components/admin/audit/SitesGovernanceTab';
import {
    GovernanceAiCopilot,
    dispatchGovernanceCopilotPrefill,
} from '@/components/admin/audit/GovernanceAiCopilot';

type GovernanceTabId = 'activity' | 'exceptions' | 'users' | 'sites' | 'health';

export default function GovernanceControlCenterPage() {
    const { profile, loading: authLoading } = useAuth();
    const router = useRouter();

    const [activeTab, setActiveTab] = useState<GovernanceTabId>('activity');
    const [systemRoles, setSystemRoles] = useState<SystemRoleConfig[]>([]);
    const [rolesLoaded, setRolesLoaded] = useState(false);
    const [navHeight, setNavHeight] = useState(86);
    const [level1Height, setLevel1Height] = useState(56);
    const [showActivityGuide, setShowActivityGuide] = useState(false);
    const level1Ref = useRef<HTMLDivElement | null>(null);

    const handleInvestigateCase = (prompt: string) => {
        dispatchGovernanceCopilotPrefill(prompt);
    };

    useEffect(() => {
        const headerEl = document.querySelector('header');
        if (!headerEl) return;
        const updateNav = () => {
            const h = Math.round(headerEl.getBoundingClientRect().height);
            if (h > 0) setNavHeight(h);
        };
        updateNav();
        const ro = new ResizeObserver(updateNav);
        ro.observe(headerEl);
        return () => ro.disconnect();
    }, [authLoading, rolesLoaded]);

    useEffect(() => {
        const el = level1Ref.current;
        if (!el) return;
        const updateL1 = () => {
            const h = Math.round(el.getBoundingClientRect().height);
            if (h > 0) setLevel1Height(h);
        };
        updateL1();
        const ro = new ResizeObserver(updateL1);
        ro.observe(el);
        return () => ro.disconnect();
    }, [authLoading, rolesLoaded, activeTab]);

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
        if (!canManage && (activeTab === 'exceptions' || activeTab === 'users' || activeTab === 'sites')) {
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
                  {
                      id: 'users' as GovernanceTabId,
                      label: 'Usuarios y Permisos',
                      icon: <Users size={16} />,
                      tooltip: 'Administra colaboradores, roles plantilla, permisos de lectura/escritura por módulo y restablecimiento de contraseñas.',
                      restricted: true,
                  },
                  {
                      id: 'sites' as GovernanceTabId,
                      label: 'Sedes & Plantas',
                      icon: <Building2 size={16} />,
                      tooltip: 'Catálogo maestro de sedes administrativas, bodegas y plantas que gobierna Talento Humano, Inventario y Compras.',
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
                padding: '14px 20px 48px 20px',
                fontFamily: THEME.typography.fontFamilyMain,
            }}
        >
            <div style={{ maxWidth: '1600px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* Header compacto */}
                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.xl,
                        padding: '12px 18px',
                        boxShadow: THEME.shadow.sm,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '10px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                        <Link
                            href="/admin"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                color: THEME.colors.textSecondary,
                                textDecoration: 'none',
                                fontSize: '0.8rem',
                                fontWeight: 700,
                            }}
                        >
                            <ArrowLeft size={14} />
                            Volver al Panel
                        </Link>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <h1 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 900, color: THEME.colors.textMain }}>
                                Centro de Control y Gobernanza
                            </h1>
                            <GovernanceTooltip
                                placement="bottom"
                                text="Espacio de supervisión en lenguaje cotidiano para revisar movimientos de operación, vigilar la salud del sistema, aprobar permisos especiales e investigar casos."
                            />
                        </div>
                        <span style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                            Supervisión operativa en lenguaje claro, sin código técnico.
                        </span>
                    </div>

                    <div
                        style={{
                            padding: '6px 12px',
                            borderRadius: THEME.radius.md,
                            backgroundColor: THEME.colors.primaryLight,
                            color: THEME.colors.primary,
                            fontSize: '0.78rem',
                            fontWeight: 800,
                        }}
                    >
                        {canManage ? 'Perfil: Dirección de Gobernanza' : 'Perfil: Consulta Operativa'}
                    </div>
                </div>

                {/* Nivel 1 Sticky: Navegación de Pestañas */}
                <div
                    ref={level1Ref}
                    role="tablist"
                    aria-label="Secciones de Gobernanza"
                    style={{
                        position: 'sticky',
                        top: `${navHeight}px`,
                        zIndex: 35,
                        backgroundColor: '#FFFFFF',
                        border: `1px solid ${THEME.colors.border}`,
                        borderBottom: '1px solid #CBD5E1',
                        borderRadius: THEME.radius.lg,
                        padding: '10px 14px',
                        overflow: 'visible',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                    }}
                >
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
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
                                            padding: '8px 14px',
                                            borderRadius: THEME.radius.md,
                                            border: isActive
                                                ? `1px solid ${THEME.colors.primary}`
                                                : `1px solid ${THEME.colors.border}`,
                                            backgroundColor: isActive ? THEME.colors.primary : '#FFFFFF',
                                            color: isActive ? '#FFFFFF' : THEME.colors.textMain,
                                            fontWeight: 700,
                                            fontSize: '0.84rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {tab.icon}
                                        {tab.label}
                                    </button>
                                    <GovernanceTooltip placement="bottom" text={tab.tooltip} />
                                </div>
                            );
                        })}
                    </div>

                    {activeTab === 'activity' && (
                        <button
                            type="button"
                            onClick={() => setShowActivityGuide((v) => !v)}
                            aria-label="¿Para qué sirve esta pestaña?"
                            aria-expanded={showActivityGuide}
                            title="¿Para qué sirve esta pestaña?"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: '32px',
                                height: '32px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${showActivityGuide ? THEME.colors.primary : THEME.colors.borderActive}`,
                                backgroundColor: showActivityGuide ? THEME.colors.primaryLight : '#FFFFFF',
                                color: showActivityGuide ? THEME.colors.primary : THEME.colors.textSecondary,
                                cursor: 'pointer',
                            }}
                        >
                            <HelpCircle size={16} />
                        </button>
                    )}
                </div>

                {/* Contenido Activo */}
                {activeTab === 'activity' && (
                    <ActivityTab
                        canManageGovernance={canManage}
                        onInvestigate={canManage ? handleInvestigateCase : undefined}
                        stickyOffsetTop={navHeight + level1Height}
                        showGuide={showActivityGuide}
                    />
                )}
                {activeTab === 'health' && (
                    <HealthAndAlertsTab
                        canManageGovernance={canManage}
                        onInvestigate={canManage ? handleInvestigateCase : undefined}
                    />
                )}
                {activeTab === 'exceptions' && canManage && <ExceptionsTab />}
                {activeTab === 'users' && canManage && (
                    <UsersAndPermissionsTab
                        currentUserId={profile.id}
                        stickyOffsetTop={navHeight + level1Height}
                    />
                )}
                {activeTab === 'sites' && canManage && <SitesGovernanceTab />}
            </div>

            {canManage && <GovernanceAiCopilot />}
        </div>
    );
}
