'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertCircle,
    BookOpen,
    CheckCircle2,
    Eye,
    FileSignature,
    FileText,
    RefreshCw,
    Search,
    ShieldAlert,
    Wallet,
    X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { THEME } from '@/lib/adminTheme';
import { parseSystemRolesSetting } from '@/lib/audit/governancePolicy';
import type { RoleConfigLike } from '@/lib/auth/permissionUtils';
import {
    PORTFOLIO_SUBPROCESS_KEYS,
    checkBillingPermission,
} from '@/lib/billing/billingPermissions';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import PortfolioSubmodule from '@/components/admin/billing/PortfolioSubmodule';
import PortfolioInvoicesView from '@/components/admin/portfolio/PortfolioInvoicesView';
import PortfolioDossiersSubmodule from '@/components/admin/portfolio/PortfolioDossiersSubmodule';
import PortfolioCreditPolicyTab from '@/components/admin/portfolio/PortfolioCreditPolicyTab';

type PortfolioTabId = 'ledger' | 'dossiers' | 'credit_policy';

export default function PortfolioPage() {
    const { profile, loading: authLoading } = useAuth();
    const [toasts, setToasts] = useState<Array<{ id: string; type: 'success' | 'error' | 'warning' | 'info'; message: string }>>([]);

    const showToast = useCallback((toast: { type: 'success' | 'error' | 'warning' | 'info'; message: string }) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setToasts((prev) => [...prev, { id, ...toast }]);
        setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 4500);
    }, []);

    const [rolesConfig, setRolesConfig] = useState<RoleConfigLike[] | null>(null);
    const [activeTab, setActiveTab] = useState<PortfolioTabId>('ledger');
    const [ledgerSubView, setLedgerSubView] = useState<'ledger' | 'invoices'>('ledger');
    const [searchQuery, setSearchQuery] = useState('');
    const [refreshSignal, setRefreshSignal] = useState(0);

    const dockRef = useRef<HTMLDivElement | null>(null);
    const [dockHeight, setDockHeight] = useState(72);

    useEffect(() => {
        let active = true;
        const loadRoles = async () => {
            const { data } = await supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'system_roles')
                .maybeSingle();
            if (active) {
                setRolesConfig(parseSystemRolesSetting(data?.value));
            }
        };
        void loadRoles();
        return () => {
            active = false;
        };
    }, []);

    const perms = useMemo(() => {
        if (!profile || rolesConfig === null) {
            return {
                canViewLedger: false,
                canEditLedger: false,
                canViewDossiers: false,
                canEditDossiers: false,
                canViewCreditPolicy: false,
                canEditCreditPolicy: false,
            };
        }
        return {
            canViewLedger: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.view`, rolesConfig),
            canEditLedger: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.ledger}.edit`, rolesConfig),
            canViewDossiers: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.dossiers}.view`, rolesConfig),
            canEditDossiers: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.dossiers}.edit`, rolesConfig),
            canViewCreditPolicy: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.view`, rolesConfig),
            canEditCreditPolicy: checkBillingPermission(profile, `${PORTFOLIO_SUBPROCESS_KEYS.creditPolicy}.edit`, rolesConfig),
        };
    }, [profile, rolesConfig]);

    useEffect(() => {
        if (rolesConfig === null || !profile) return;
        const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const reqTab = params?.get('tab') as PortfolioTabId | null;

        const allowedTabs: PortfolioTabId[] = [];
        if (perms.canViewLedger) allowedTabs.push('ledger');
        if (perms.canViewDossiers) allowedTabs.push('dossiers');
        if (perms.canViewCreditPolicy) allowedTabs.push('credit_policy');

        if (reqTab && allowedTabs.includes(reqTab)) {
            setActiveTab(reqTab);
        } else if (allowedTabs.length > 0 && !allowedTabs.includes(activeTab)) {
            setActiveTab(allowedTabs[0]);
        }
    }, [rolesConfig, profile, perms, activeTab]);

    useEffect(() => {
        const el = dockRef.current;
        if (!el) return;
        const measure = () => {
            setDockHeight(Math.round(el.getBoundingClientRect().height));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [activeTab, ledgerSubView, perms]);

    if (authLoading || rolesConfig === null) {
        return (
            <main style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.85rem' }}>
                    <AntigravityDotsSpinner size="lg" color="primary" label="Cargando Cartera" />
                    <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#475569' }}>Cargando módulo de Cartera & Crédito...</span>
                </div>
            </main>
        );
    }

    const activeCanEdit =
        activeTab === 'ledger'
            ? perms.canEditLedger
            : activeTab === 'dossiers'
              ? perms.canEditDossiers
              : perms.canEditCreditPolicy;

    const handleTabSwitch = (nextTab: PortfolioTabId) => {
        setActiveTab(nextTab);
        if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.set('tab', nextTab);
            window.history.replaceState({}, '', url.toString());
        }
    };

    return (
        <main style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', paddingBottom: '3rem' }}>
            {toasts.length > 0 && (
                <div style={{ position: 'fixed', top: '20px', right: '24px', zIndex: 99999, display: 'flex', flexDirection: 'column', gap: '8px', maxWidth: '400px' }}>
                    {toasts.map((t) => (
                        <div
                            key={t.id}
                            style={{
                                padding: '0.75rem 1rem',
                                borderRadius: '10px',
                                backgroundColor: t.type === 'success' ? '#ECFDF5' : t.type === 'error' ? '#FEF2F2' : t.type === 'warning' ? '#FFFBEB' : '#EFF6FF',
                                border: `1px solid ${t.type === 'success' ? '#A7F3D0' : t.type === 'error' ? '#FECACA' : t.type === 'warning' ? '#FDE68A' : '#BFDBFE'}`,
                                color: t.type === 'success' ? '#065F46' : t.type === 'error' ? '#991B1B' : t.type === 'warning' ? '#92400E' : '#1E40AF',
                                boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                            }}
                        >
                            {t.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                            <span style={{ flex: 1 }}>{t.message}</span>
                            <button type="button" onClick={() => setToasts((p) => p.filter((x) => x.id !== t.id))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
                                <X size={13} />
                            </button>
                        </div>
                    ))}
                </div>
            )}
            <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '0 1rem' }}>
                {/* Nivel 2 Sticky Dock (0px gap bajo Navbar 85px) */}
                <div
                    ref={dockRef}
                    style={{
                        position: 'sticky',
                        top: '85px',
                        zIndex: 40,
                        backgroundColor: 'rgba(248, 250, 252, 0.96)',
                        backdropFilter: 'blur(12px)',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        padding: '0.55rem 0',
                        marginBottom: '0.85rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.45rem',
                    }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        {/* Izquierda: Identidad & Tabs de Cartera */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.88rem', fontWeight: 900, color: '#0F172A', paddingRight: '0.4rem', borderRight: '1px solid #CBD5E1' }}>
                                <Wallet size={16} color="#0D7A57" /> Cartera & Crédito
                            </span>

                            <div style={{ display: 'inline-flex', gap: '3px', backgroundColor: '#E2E8F0', padding: '2px', borderRadius: '7px' }}>
                                {perms.canViewLedger && (
                                    <button
                                        type="button"
                                        onClick={() => handleTabSwitch('ledger')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            padding: '0.28rem 0.65rem',
                                            borderRadius: '5px',
                                            border: 'none',
                                            backgroundColor: activeTab === 'ledger' ? '#0D7A57' : 'transparent',
                                            color: activeTab === 'ledger' ? '#FFFFFF' : '#475569',
                                            fontSize: '0.74rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <BookOpen size={13} /> Libro Mayor & Recaudos
                                    </button>
                                )}
                                {perms.canViewDossiers && (
                                    <button
                                        type="button"
                                        onClick={() => handleTabSwitch('dossiers')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            padding: '0.28rem 0.65rem',
                                            borderRadius: '5px',
                                            border: 'none',
                                            backgroundColor: activeTab === 'dossiers' ? '#0D7A57' : 'transparent',
                                            color: activeTab === 'dossiers' ? '#FFFFFF' : '#475569',
                                            fontSize: '0.74rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <FileSignature size={13} /> Fichas B2B & Cupos
                                    </button>
                                )}
                                {perms.canViewCreditPolicy && (
                                    <button
                                        type="button"
                                        onClick={() => handleTabSwitch('credit_policy')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            padding: '0.28rem 0.65rem',
                                            borderRadius: '5px',
                                            border: 'none',
                                            backgroundColor: activeTab === 'credit_policy' ? '#0D7A57' : 'transparent',
                                            color: activeTab === 'credit_policy' ? '#FFFFFF' : '#475569',
                                            fontSize: '0.74rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <ShieldAlert size={13} /> Política Mora y Cupo B2B
                                    </button>
                                )}
                            </div>

                            {!activeCanEdit && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '999px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', color: '#475569', fontSize: '0.7rem', fontWeight: 700 }}>
                                    <Eye size={11} /> Solo consulta
                                </span>
                            )}
                        </div>

                        {/* Derecha: Subselector Libro Mayor + Buscador + Refrescar */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            {activeTab === 'ledger' && (
                                <div style={{ display: 'inline-flex', gap: '3px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', padding: '2px', borderRadius: '7px' }}>
                                    <button
                                        type="button"
                                        onClick={() => setLedgerSubView('ledger')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '0.24rem 0.55rem',
                                            borderRadius: '5px',
                                            border: 'none',
                                            backgroundColor: ledgerSubView === 'ledger' ? '#0F172A' : 'transparent',
                                            color: ledgerSubView === 'ledger' ? '#FFFFFF' : '#475569',
                                            fontSize: '0.72rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <BookOpen size={12} /> Por Cliente / Recaudos
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLedgerSubView('invoices')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '0.24rem 0.55rem',
                                            borderRadius: '5px',
                                            border: 'none',
                                            backgroundColor: ledgerSubView === 'invoices' ? '#0F172A' : 'transparent',
                                            color: ledgerSubView === 'invoices' ? '#FFFFFF' : '#475569',
                                            fontSize: '0.72rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <FileText size={12} /> Detalle por Factura & Edades
                                    </button>
                                </div>
                            )}

                            {(activeTab === 'dossiers' || (activeTab === 'ledger' && ledgerSubView === 'invoices')) && (
                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                    <Search size={14} color="#64748B" style={{ position: 'absolute', left: '10px', pointerEvents: 'none' }} />
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder="Buscar por cliente, NIT o #factura..."
                                        style={{
                                            padding: '0.32rem 1.8rem 0.32rem 1.9rem',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            backgroundColor: '#FFFFFF',
                                            fontSize: '0.75rem',
                                            color: '#0F172A',
                                            width: '240px',
                                        }}
                                    />
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchQuery('')}
                                            style={{ position: 'absolute', right: '6px', background: 'none', border: 'none', cursor: 'pointer', color: '#64748B', display: 'flex' }}
                                        >
                                            <X size={13} />
                                        </button>
                                    )}
                                </div>
                            )}

                            <button
                                type="button"
                                onClick={() => setRefreshSignal((s) => s + 1)}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.32rem 0.65rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    color: '#334155',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                }}
                            >
                                <RefreshCw size={12} /> Actualizar
                            </button>
                        </div>
                    </div>
                </div>

                {/* Contenido del Submódulo Activo */}
                {activeTab === 'ledger' && perms.canViewLedger && (
                    ledgerSubView === 'ledger' ? (
                        <PortfolioSubmodule
                            key={`ledger-${refreshSignal}`}
                            canEdit={perms.canEditLedger}
                            stickyTopPx={85 + dockHeight}
                            onPaymentChanged={() => setRefreshSignal((s) => s + 1)}
                        />
                    ) : (
                        <PortfolioInvoicesView
                            canEdit={perms.canEditLedger}
                            searchQuery={searchQuery}
                            stickyTopPx={85 + dockHeight}
                            refreshSignal={refreshSignal}
                            onGoToLedger={(msg) => {
                                setLedgerSubView('ledger');
                                if (msg) showToast({ type: 'info', message: msg });
                            }}
                        />
                    )
                )}

                {activeTab === 'dossiers' && perms.canViewDossiers && (
                    <PortfolioDossiersSubmodule
                        canEdit={perms.canEditDossiers}
                        searchQuery={searchQuery}
                        stickyTopPx={85 + dockHeight}
                        refreshSignal={refreshSignal}
                        onToast={showToast}
                    />
                )}

                {activeTab === 'credit_policy' && perms.canViewCreditPolicy && (
                    <PortfolioCreditPolicyTab
                        canEdit={perms.canEditCreditPolicy}
                        onToast={showToast}
                    />
                )}
            </div>
        </main>
    );
}
