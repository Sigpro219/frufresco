'use client';

import { useAuth } from '@/lib/authContext';
import { useRouter, usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { THEME } from '@/lib/adminTheme';
import { ShieldAlert } from 'lucide-react';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import { supabase } from '@/lib/supabase';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import { parseSystemRolesSetting } from '@/lib/audit/governancePolicy';
import {
    BILLING_VIEW_KEYS,
    PORTFOLIO_VIEW_KEYS,
    checkBillingPermission,
} from '@/lib/billing/billingPermissions';

const ADMIN_ROUTE_PERM_GUARDS: Array<{ prefix: string; perm?: string; anyPerms?: readonly string[] }> = [
    { prefix: '/admin/commercial/billing/print-credit', anyPerms: ['admin.commercial.billing.portfolio.dossiers.view', 'admin.commercial.billing.portfolio.ledger.view'] },
    { prefix: '/admin/commercial/billing/print', anyPerms: ['admin.commercial.billing.invoicing.operations.view', 'admin.commercial.billing.portfolio.ledger.view'] },
    { prefix: '/admin/commercial/portfolio', anyPerms: PORTFOLIO_VIEW_KEYS },
    { prefix: '/admin/commercial/billing', anyPerms: BILLING_VIEW_KEYS },
    { prefix: '/admin/logistics/staging-spaces', perm: 'admin.logistics.staging-spaces.view' },
    { prefix: '/admin/orders/contingency-reconciliation', perm: 'admin.orders.contingency' },
    { prefix: '/admin/commercial/pipeline', perm: 'admin.commercial.pipeline' },
    { prefix: '/admin/commercial/settings', perm: 'admin.commercial.settings' },
    { prefix: '/admin/customer-service/novedades', perm: 'admin.customer-service.novedades' },
    { prefix: '/admin/customer-service/rca', perm: 'admin.customer-service.rca' },
    { prefix: '/admin/customer-service/rnc', perm: 'admin.customer-service.rnc' },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    const { user, profile, loading } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const [isMounted, setIsMounted] = useState(false);
    const [rolesConfig, setRolesConfig] = useState<RoleConfigLike[] | null>(null);
    const [searchString, setSearchString] = useState('');

    useEffect(() => {
        setIsMounted(true);
    }, []);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            setSearchString(window.location.search || '');
        }
    }, [pathname, isMounted]);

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

    useEffect(() => {
        if (!loading && isMounted) {
            // Wait for profile if user is authenticated but profile is not loaded yet
            if (user && !profile) {
                return;
            }
            if (!user && !profile) {
                if (typeof window !== 'undefined' && (window.location.hash.includes('access_token') || window.location.search.includes('code='))) {
                    return;
                }
                const redirectParam = pathname ? `?redirect=${encodeURIComponent(pathname)}` : '';
                window.location.href = `/login${redirectParam}`;
                return;
            }
            if (profile) {
                const isStaff = profile.role && profile.role !== 'b2b_client' && profile.role !== 'b2c_client' && profile.role !== 'client';
                if (!isStaff) {
                    if (profile.role === 'b2b_client') {
                        window.location.href = '/b2b/dashboard';
                    } else {
                        window.location.href = '/login';
                    }
                }
            }
        }
    }, [loading, user, profile, isMounted, pathname]);

    const isBillingBasePath = pathname === '/admin/commercial/billing';
    const searchParams = new URLSearchParams(searchString);
    const isAssignPriceCommercial =
        isBillingBasePath &&
        rolesConfig !== null &&
        profile !== null &&
        searchParams.get('assign_price') === '1' &&
        (checkUserPermission(profile, 'admin.commercial.agreements', rolesConfig) ||
            checkUserPermission(profile, 'admin.commercial.cost-matrix', rolesConfig));

    const hasBillingAccess =
        rolesConfig !== null &&
        profile !== null &&
        (BILLING_VIEW_KEYS.some((k) => checkBillingPermission(profile, k, rolesConfig)) || isAssignPriceCommercial);

    const hasPortfolioAccess =
        rolesConfig !== null &&
        profile !== null &&
        PORTFOLIO_VIEW_KEYS.some((k) => checkBillingPermission(profile, k, rolesConfig));

    const shouldRedirectToPortfolio =
        isBillingBasePath &&
        rolesConfig !== null &&
        profile !== null &&
        ((searchParams.get('tab') === 'portfolio' && hasPortfolioAccess) ||
            (!hasBillingAccess && hasPortfolioAccess));

    useEffect(() => {
        if (isMounted && profile && rolesConfig !== null && shouldRedirectToPortfolio) {
            router.replace('/admin/commercial/portfolio');
        }
    }, [isMounted, profile, rolesConfig, shouldRedirectToPortfolio, router]);

    if (!isMounted || loading || !profile) {
        return (
            <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                    <AntigravityDotsSpinner size="lg" color="primary" label="Verificando credenciales" />
                    <span style={{ color: THEME.colors.textSecondary, fontSize: '0.85rem', fontWeight: '600' }}>Verificando credenciales...</span>
                    
                    <button 
                        type="button"
                        onClick={() => {
                            if (typeof window !== 'undefined') {
                                localStorage.clear();
                                window.location.href = '/login';
                            }
                        }}
                        style={{
                            marginTop: '0.5rem',
                            backgroundColor: 'transparent',
                            border: '1px solid #CBD5E1',
                            color: '#64748B',
                            borderRadius: '8px',
                            padding: '5px 12px',
                            fontSize: '0.78rem',
                            fontWeight: '700',
                            cursor: 'pointer'
                        }}
                    >
                        ¿Tarda mucho? Iniciar sesión de nuevo
                    </button>
                </div>
            </main>
        );
    }

    // Check if user is staff before rendering children
    const isStaff = profile.role && profile.role !== 'b2b_client' && profile.role !== 'b2c_client' && profile.role !== 'client';
    const matchedRouteGuard = pathname
        ? ADMIN_ROUTE_PERM_GUARDS.find((g) => pathname.startsWith(g.prefix))
        : undefined;

    if ((matchedRouteGuard && rolesConfig === null) || shouldRedirectToPortfolio) {
        return (
            <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                    <AntigravityDotsSpinner size="lg" color="primary" label="Verificando permisos" />
                    <span style={{ color: THEME.colors.textSecondary, fontSize: '0.85rem', fontWeight: '600' }}>
                        {shouldRedirectToPortfolio ? 'Redirigiendo a Cartera...' : 'Verificando permisos de módulo...'}
                    </span>
                </div>
            </main>
        );
    }

    const evalGuardPerm = (key: string) =>
        key.startsWith('admin.commercial.billing.')
            ? checkBillingPermission(profile, key, rolesConfig || [])
            : checkUserPermission(profile, key, rolesConfig || []);

    const hasRouteAccess = !matchedRouteGuard
        ? true
        : isBillingBasePath
            ? hasBillingAccess
            : matchedRouteGuard.anyPerms
                ? matchedRouteGuard.anyPerms.some(evalGuardPerm)
                : matchedRouteGuard.perm
                    ? evalGuardPerm(matchedRouteGuard.perm)
                    : true;

    if (!isStaff || !hasRouteAccess) {
        return (
            <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
                <div style={{ textAlign: 'center', padding: '2.5rem', backgroundColor: 'white', borderRadius: '16px', border: '1px solid #E2E8F0', maxWidth: '420px', boxShadow: '0 10px 25px rgba(0,0,0,0.05)' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '56px', height: '56px', borderRadius: '50%', backgroundColor: '#FEE2E2', color: '#EF4444', marginBottom: '1rem' }}>
                        <ShieldAlert size={32} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: '800', color: '#0F172A', marginBottom: '0.5rem' }}>Acceso Restringido</h2>
                    <p style={{ fontSize: '0.85rem', color: '#64748B', lineHeight: '1.5', marginBottom: '1.5rem' }}>
                        Tu cuenta actual no cuenta con permisos administrativos para ingresar a este módulo.
                    </p>
                    <button 
                        type="button"
                        onClick={() => {
                            localStorage.clear();
                            window.location.href = '/login';
                        }} 
                        style={{ padding: '9px 18px', borderRadius: '8px', border: 'none', backgroundColor: THEME.colors.primary, color: 'white', fontWeight: 'bold', fontSize: '0.85rem', cursor: 'pointer' }}
                    >
                        Iniciar con otra cuenta
                    </button>
                </div>
            </main>
        );
    }

    return <>{children}</>;
}
