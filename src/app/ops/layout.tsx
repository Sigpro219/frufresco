'use client';

import { ReactNode, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth, checkUserPermission } from '@/lib/authContext';
import { isOperationalStaffProfile } from '@/lib/ops/operationalShift';
import { 
  ShoppingBag, 
  ShoppingCart, 
  Scale, 
  Package, 
  Monitor, 
  Truck, 
  Home,
  Sun,
  Moon,
  ClipboardCheck,
  Layers,
  RotateCcw
} from 'lucide-react';

export const getOpsThemeVars = (dark: boolean): Record<string, string> => (
    dark
        ? {
            '--ops-bg': '#0a111c',
            '--ops-surface': '#121d2d',
            '--ops-text': '#F9FAFB',
            '--ops-text-secondary': '#CBD5E1',
            '--ops-text-muted': '#8295a5',
            '--ops-border': '#22354c',
            '--ops-primary': '#10B981',
            '--ops-hud-bg': '#070B12',
            '--ops-chip-bg': '#111927',
            '--ops-progress-track': '#1E293B',
            '--ops-card-pending-bg': '#0F2138',
            '--ops-card-pending-border': 'rgba(56, 189, 248, 0.55)',
            '--ops-card-pending-accent': '#0EA5E9',
            '--ops-card-partial-bg': 'rgba(245, 158, 11, 0.14)',
            '--ops-card-partial-border': 'rgba(245, 158, 11, 0.65)',
            '--ops-card-partial-accent': '#F59E0B',
            '--ops-card-done-bg': '#070B12',
            '--ops-card-done-border': '#1E293B',
            '--ops-card-done-accent': '#334155',
            '--ops-card-danger-bg': 'rgba(239, 68, 68, 0.16)',
            '--ops-card-danger-border': 'rgba(239, 68, 68, 0.65)',
            '--ops-pill-pending-bg': 'rgba(14, 165, 233, 0.22)',
            '--ops-pill-pending-text': '#7DD3FC',
            '--ops-pill-partial-bg': 'rgba(245, 158, 11, 0.24)',
            '--ops-pill-partial-text': '#FDE68A',
            '--ops-pill-done-bg': 'rgba(16, 185, 129, 0.22)',
            '--ops-pill-done-text': '#6EE7B7',
            '--ops-text-demand': '#BAE6FD',
            '--ops-text-stock': '#34D399',
            '--ops-badge-danger-text': '#FCA5A5',
            '--ops-badge-warn-text': '#FDE047',
        }
        : {
            '--ops-bg': '#F3F4F6',
            '--ops-surface': '#FFFFFF',
            '--ops-text': '#0F172A',
            '--ops-text-secondary': '#334155',
            '--ops-text-muted': '#64748B',
            '--ops-border': '#CBD5E1',
            '--ops-primary': '#059669',
            '--ops-hud-bg': '#FFFFFF',
            '--ops-chip-bg': '#F8FAFC',
            '--ops-progress-track': '#E2E8F0',
            '--ops-card-pending-bg': '#F0F9FF',
            '--ops-card-pending-border': '#7DD3FC',
            '--ops-card-pending-accent': '#0284C7',
            '--ops-card-partial-bg': '#FFFBEB',
            '--ops-card-partial-border': '#FCD34D',
            '--ops-card-partial-accent': '#D97706',
            '--ops-card-done-bg': '#F8FAFC',
            '--ops-card-done-border': '#E2E8F0',
            '--ops-card-done-accent': '#94A3B8',
            '--ops-card-danger-bg': '#FEF2F2',
            '--ops-card-danger-border': '#FCA5A5',
            '--ops-pill-pending-bg': '#E0F2FE',
            '--ops-pill-pending-text': '#0369A1',
            '--ops-pill-partial-bg': '#FEF3C7',
            '--ops-pill-partial-text': '#B45309',
            '--ops-pill-done-bg': '#D1FAE5',
            '--ops-pill-done-text': '#065F46',
            '--ops-text-demand': '#0369A1',
            '--ops-text-stock': '#047857',
            '--ops-badge-danger-text': '#B91C1C',
            '--ops-badge-warn-text': '#A16207',
        }
);

export default function OpsLayout({ children }: { children: ReactNode }) {
    const { profile, loading } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const [isMounted, setIsMounted] = useState(false);
    const [isDarkMode, setIsDarkMode] = useState(true);
    const [dynamicLogosymbol, setDynamicLogosymbol] = useState<string | null>(null);
    const [appShortName, setAppShortName] = useState('FRUFRESCO');
    const [roles, setRoles] = useState<any[]>([]);

    useEffect(() => {
        setIsMounted(true);
        document.title = 'onFRU OPS | Torre de Control';
        try {
            const saved = localStorage.getItem('ops_theme');
            if (saved !== null) {
                setIsDarkMode(saved === 'dark');
            }
        } catch (e) {
            // ignore
        }
    }, []);

    useEffect(() => {
        try {
            localStorage.setItem('ops_theme', isDarkMode ? 'dark' : 'light');
        } catch (e) {}

        const root = document.documentElement;
        if (isDarkMode) root.classList.add('dark');
        else root.classList.remove('dark');

        const themeVars = getOpsThemeVars(isDarkMode);
        Object.entries(themeVars).forEach(([k, v]) => {
            root.style.setProperty(k, v);
        });
    }, [isDarkMode]);

    useEffect(() => {
        if (!loading && isMounted) {
            if (!profile) {
                router.push('/');
            } else {
                const isStaff = isOperationalStaffProfile(profile);
                if (!isStaff) {
                    if (profile.role === 'b2b_client') {
                        router.push('/b2b/dashboard');
                    } else {
                        router.push('/');
                    }
                }
            }
        }
    }, [loading, profile, router]);

    useEffect(() => {
        let isSubscribed = true;
        const fetchLogosymbol = async () => {
            const { data, error } = await supabase
                .from('app_settings')
                .select('key, value')
                .in('key', ['app_logosymbol_url', 'app_short_name', 'system_roles']);
            
            if (isSubscribed && !error && data) {
                const logo = data.find(s => s.key === 'app_logosymbol_url')?.value;
                if (logo) setDynamicLogosymbol(logo);

                const shortName = data.find(s => s.key === 'app_short_name')?.value;
                if (shortName) setAppShortName(shortName.toUpperCase());

                const rolesObj = data.find(s => s.key === 'system_roles')?.value;
                if (rolesObj) {
                    try {
                        setRoles(JSON.parse(rolesObj));
                    } catch (e) {
                        console.error('Error parsing system_roles in OpsLayout:', e);
                    }
                }
            }
        };
        fetchLogosymbol();
        return () => { isSubscribed = false; };
    }, []);

    if (!isMounted || loading || !profile) {
        return (
            <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#0a111c', color: '#F9FAFB' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                    <div style={{ 
                        border: '3px solid rgba(16, 185, 129, 0.2)', 
                        borderTop: '3px solid #10B981', 
                        borderRadius: '50%', 
                        width: '36px', 
                        height: '36px', 
                        animation: 'spin 1s linear infinite' 
                    }} />
                    <span style={{ color: '#8295a5', fontSize: '0.85rem', fontWeight: '600' }}>Verificando credenciales...</span>
                </div>
                <style dangerouslySetInnerHTML={{ __html: `
                    @keyframes spin { to { transform: rotate(360deg); } }
                ` }} />
            </main>
        );
    }

    // Check if user is staff before rendering operations content
    const isStaff = isOperationalStaffProfile(profile);
    if (!isStaff) {
        return null;
    }

    const hasPermission = (moduleKey: string) => {
        return checkUserPermission(profile, moduleKey, roles);
    };

    const canAccessOpsRoute = (() => {
        if (!pathname || pathname === '/ops') return true;
        if (pathname.startsWith('/ops/compras') || pathname.startsWith('/ops/control-caja')) {
            return hasPermission('ops.compras') || hasPermission('admin.orders');
        }
        if (pathname.startsWith('/ops/recogida')) {
            return hasPermission('ops.recogida') || hasPermission('admin.orders');
        }
        if (pathname.startsWith('/ops/recepcion')) {
            return hasPermission('ops.recepcion') || hasPermission('admin.orders');
        }
        if (pathname.startsWith('/ops/picking/dashboard')) {
            return hasPermission('ops.picking.dashboard') || hasPermission('ops.picking') || hasPermission('admin.orders');
        }
        if (pathname.startsWith('/ops/picking')) {
            return hasPermission('ops.picking.terminal') || hasPermission('ops.picking') || hasPermission('admin.orders');
        }
        if (pathname.startsWith('/ops/driver')) {
            return hasPermission('ops.driver') || hasPermission('admin.transport.view');
        }
        if (pathname.startsWith('/ops/rectificacion') || pathname.startsWith('/ops/devoluciones') || pathname.startsWith('/ops/procesados') || pathname.startsWith('/ops/inventory')) {
            return hasPermission('ops.recepcion') || hasPermission('ops.picking') || hasPermission('ops.picking.terminal') || hasPermission('admin.orders') || hasPermission('admin.transport.edit');
        }
        return true;
    })();

    const isFieldExecutionRoute =
        Boolean(pathname?.startsWith('/ops/compras')) ||
        Boolean(pathname?.startsWith('/ops/recogida')) ||
        Boolean(pathname?.startsWith('/ops/recepcion'));

    const isPickingDashboardRoute = Boolean(pathname?.startsWith('/ops/picking/dashboard'));

    return (
        <div 
            className={`ops-theme-wrapper ${isDarkMode ? 'dark' : 'light'}`} 
            style={{
                minHeight: '100vh',
                height: isPickingDashboardRoute ? '100vh' : undefined,
                display: isPickingDashboardRoute ? 'flex' : undefined,
                flexDirection: isPickingDashboardRoute ? 'column' : undefined,
                overflow: isPickingDashboardRoute ? 'hidden' : undefined,
                fontFamily: 'system-ui, -apple-system, sans-serif',
                transition: 'background-color 0.3s, color 0.3s',
                backgroundColor: 'var(--ops-bg)',
                color: 'var(--ops-text)',
                ...(getOpsThemeVars(isDarkMode) as any),
            }}
        >
            <style>{`
                @media (max-width: 767px) {
                    .ops-field-hide-mobile-header {
                        display: none !important;
                    }
                }
            `}</style>
            {/* Simple Top Bar */}
            {!isPickingDashboardRoute && <header
                id="ops-main-header"
                className={isFieldExecutionRoute ? 'ops-field-hide-mobile-header' : undefined}
                style={{
                backgroundColor: 'var(--ops-surface)',
                padding: '0.75rem 1rem',
                borderBottom: '1px solid var(--ops-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                position: 'sticky',
                top: 0,
                zIndex: 100
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                        width: '36px',
                        height: '36px',
                        background: 'linear-gradient(180deg, #FFFFFF 0%, #F1F5F9 100%)',
                        borderRadius: '9px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.8)',
                        border: '1px solid rgba(255, 255, 255, 0.4)',
                        padding: '4px',
                        flexShrink: 0
                    }}>
                        <img 
                            src={dynamicLogosymbol || "/logosimbolo.png?v=2"} 
                            alt="onFRU" 
                            style={{ height: '100%', width: 'auto', objectFit: 'contain' }} 
                            onError={(e) => { (e.currentTarget as HTMLImageElement).src = "/logosimbolo.png?v=2"; }}
                        />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <div style={{ fontSize: '1.25rem', letterSpacing: '-0.025em', display: 'flex', alignItems: 'baseline' }}>
                                <span style={{ fontWeight: 600, color: 'var(--ops-text, #FFFFFF)' }}>on</span>
                                <span style={{ color: 'var(--ops-primary, #10B981)', fontWeight: 900 }}>FRU</span>
                            </div>
                            <span style={{ 
                                fontSize: '11px', 
                                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                fontWeight: 800, 
                                letterSpacing: '0.1em',
                                color: '#34D399',
                                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                                border: '1px solid rgba(16, 185, 129, 0.35)',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                lineHeight: 1
                            }}>
                                OPS
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', marginTop: '3px' }}>
                            <span style={{
                                width: '6px',
                                height: '6px',
                                borderRadius: '50%',
                                backgroundColor: '#10B981',
                                display: 'inline-block',
                                marginRight: '5px',
                                boxShadow: '0 0 6px #10B981'
                            }} />
                            <span style={{ 
                                fontSize: '11px', 
                                fontWeight: 700, 
                                letterSpacing: '0.2em', 
                                color: 'var(--ops-text-muted, #94A3B8)', 
                                textTransform: 'uppercase' 
                            }}>
                                Torre de Control
                            </span>
                        </div>
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <Link href="/">
                        <button style={{
                            backgroundColor: 'rgba(16, 185, 129, 0.1)',
                            border: '1px solid var(--ops-primary)',
                            color: 'var(--ops-primary)',
                            padding: '6px 12px',
                            borderRadius: '8px',
                            fontSize: '0.75rem',
                            fontWeight: 'bold',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                        }}>
                            <Home size={14} /> <span className="desktop-text">Volver al Sitio</span><span className="mobile-text">Volver</span>
                        </button>
                    </Link>
                    <button
                        onClick={() => setIsDarkMode(!isDarkMode)}
                        style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: '6px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--ops-text)'
                        }}
                        title={isDarkMode ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
                    >
                        {isDarkMode ? <Sun size={18} style={{ color: '#F59E0B' }} /> : <Moon size={18} style={{ color: 'var(--ops-primary)' }} />}
                    </button>
                    <div className="hide-mobile" style={{ fontSize: '0.75rem', color: 'var(--ops-text-muted)' }}>
                        V1.0
                    </div>
                </div>
            </header>}

            <main style={{ paddingBottom: isPickingDashboardRoute ? '0px' : '90px', flex: isPickingDashboardRoute ? 1 : undefined, display: isPickingDashboardRoute ? 'flex' : undefined, flexDirection: isPickingDashboardRoute ? 'column' : undefined, overflow: isPickingDashboardRoute ? 'hidden' : undefined }}>
                {canAccessOpsRoute ? children : (
                    <div style={{ maxWidth: '480px', margin: '4rem auto', padding: '2rem', borderRadius: '20px', backgroundColor: 'var(--ops-surface)', border: '1px solid var(--ops-border)', textAlign: 'center' }}>
                        <h2 style={{ margin: '0 0 0.5rem 0', fontSize: '1.2rem', fontWeight: 800, color: '#EF4444' }}>Acceso Restringido (RBAC)</h2>
                        <p style={{ fontSize: '0.85rem', color: 'var(--ops-text-muted)', marginBottom: '1.25rem' }}>
                            Tu perfil operativo no tiene permiso asignado para este módulo ({pathname}).
                        </p>
                        <Link href="/ops" style={{ display: 'inline-block', padding: '0.65rem 1.25rem', borderRadius: '10px', backgroundColor: 'var(--ops-primary)', color: '#FFFFFF', fontWeight: 700, fontSize: '0.85rem', textDecoration: 'none' }}>
                            Volver al Portal /ops
                        </Link>
                    </div>
                )}
            </main>

            {/* Bottom Navigation for Mobile Speed */}
            {!isPickingDashboardRoute && <nav id="ops-main-footer" style={{
                position: 'fixed',
                bottom: 0,
                left: 0,
                right: 0,
                backgroundColor: 'var(--ops-surface)',
                backdropFilter: 'blur(12px)',
                WebkitBackdropFilter: 'blur(12px)',
                borderTop: '1px solid var(--ops-border)',
                display: 'flex',
                justifyContent: 'space-between',
                gap: '4px',
                overflowX: 'auto',
                scrollbarWidth: 'none',
                padding: '0.45rem 0.5rem',
                paddingBottom: 'calc(0.45rem + env(safe-area-inset-bottom, 0px))',
                zIndex: 100,
                boxShadow: '0 -4px 30px rgba(0,0,0,0.15)'
            }}>
                {hasPermission('ops.compras') && <NavItem href="/ops/compras" icon={ShoppingBag} label="COMPRAS" />}
                {hasPermission('ops.recogida') && <NavItem href="/ops/recogida" icon={ShoppingCart} label="RECOGIDA" />}
                {hasPermission('ops.recepcion') && <NavItem href="/ops/recepcion" icon={Scale} label="RECEPCIÓN" />}
                {hasPermission('ops.picking.terminal') && <NavItem href="/ops/picking" icon={Package} label="ALISTAR" />}
                {hasPermission('ops.picking.dashboard') && <NavItem href="/ops/picking/dashboard" icon={Monitor} label="TABLERO" />}
                {(hasPermission('ops.recepcion') || hasPermission('ops.picking') || hasPermission('admin.orders')) && <NavItem href="/ops/procesados" icon={Layers} label="PROCESADOS" />}
                {(hasPermission('ops.recepcion') || hasPermission('ops.picking') || hasPermission('admin.orders') || hasPermission('admin.transport.edit')) && <NavItem href="/ops/devoluciones" icon={RotateCcw} label="RETORNOS" />}
                {(hasPermission('ops.recepcion') || hasPermission('ops.picking') || hasPermission('ops.picking.terminal') || hasPermission('admin.orders') || hasPermission('admin.transport.edit')) && <NavItem href="/ops/rectificacion" icon={ClipboardCheck} label="RECTIFICAR" />}
                {hasPermission('ops.driver') && <NavItem href="/ops/driver" icon={Truck} label="TRANSPORTE" />}
                <NavItem href="/ops" icon={Home} label="INICIO" />
            </nav>}
            <style jsx global>{`
                :root {
                    ${Object.entries(getOpsThemeVars(isDarkMode)).map(([k, v]) => `${k}: ${v};`).join('\n                    ')}
                }
                body {
                    margin: 0;
                    padding: 0;
                    overscroll-behavior: none;
                    background-color: var(--ops-bg);
                    color: var(--ops-text);
                    transition: background-color 0.3s, color 0.3s;
                }
                /* Sleek Custom Scrollbar for Ops Portal */
                ::-webkit-scrollbar {
                    width: 6px;
                    height: 6px;
                }
                ::-webkit-scrollbar-track {
                    background: var(--ops-bg);
                }
                ::-webkit-scrollbar-thumb {
                    background: var(--ops-border);
                    border-radius: 4px;
                    transition: background 0.2s;
                }
                ::-webkit-scrollbar-thumb:hover {
                    background: var(--ops-text-muted);
                }
                .btn-op {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 1rem;
                    border-radius: 12px;
                    border: none;
                    font-weight: 800;
                    font-size: 1rem;
                    cursor: pointer;
                    transition: transform 0.1s active;
                }
                .btn-op:active {
                    transform: scale(0.96);
                }
                .card-op {
                    background-color: var(--ops-surface);
                    border: 1px solid var(--ops-border);
                    border-radius: 16px;
                    padding: 1rem;
                    margin-bottom: 1rem;
                    color: var(--ops-text);
                }
                
                /* EFECO MACBOOK DOCK TRANSITIONS */
                .ops-nav-item {
                    transform-origin: bottom center;
                }
                .ops-nav-item:hover {
                    transform: scale(1.28) translateY(-6px) !important;
                }
                .ops-nav-item:hover .icon-wrapper {
                    color: var(--ops-primary) !important;
                }
                
                @media (max-width: 480px) {
                    .desktop-text { display: none !important; }
                    .mobile-text { display: inline !important; }
                    .hide-mobile { display: none !important; }
                }
                @media (min-width: 481px) {
                    .desktop-text { display: inline !important; }
                    .mobile-text { display: none !important; }
                }
            `}</style>
        </div>
    );
}

function NavItem({ href, icon: Icon, label }: { href: string, icon: any, label: string }) {
    const pathname = usePathname();
    const isActive = href === '/ops' ? pathname === '/ops' : pathname.startsWith(href);
    
    return (
        <Link href={href} className="ops-nav-item" style={{ 
            textAlign: 'center', 
            textDecoration: 'none', 
            color: isActive ? 'var(--ops-primary)' : 'var(--ops-text-muted)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '4px',
            flex: '1 0 auto',
            minWidth: '68px',
            padding: '0 4px',
            position: 'relative',
            transition: 'transform 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275), color 0.2s',
            transformOrigin: 'bottom center',
            paddingBottom: '0px'
        }}>
            <div className="icon-wrapper" style={{ 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center',
                transition: 'all 0.25s ease-in-out',
                backgroundColor: isActive ? 'rgba(16, 185, 129, 0.15)' : 'transparent',
                padding: isActive ? '6px 16px' : '6px 12px',
                borderRadius: '12px',
                boxShadow: isActive ? '0 2px 10px rgba(16, 185, 129, 0.15), inset 0 0 0 1px rgba(16, 185, 129, 0.25)' : 'none'
            }}>
                <Icon size={isActive ? 22 : 20} strokeWidth={isActive ? 2.2 : 1.8} style={{
                    filter: isActive ? 'drop-shadow(0 0 8px rgba(16, 185, 129, 0.45))' : 'none',
                    transition: 'all 0.2s',
                    color: isActive ? 'var(--ops-primary)' : 'inherit'
                }} />
            </div>
            <div style={{ 
                fontSize: '0.72rem', 
                fontWeight: isActive ? '900' : '700', 
                letterSpacing: '0.03em', 
                marginTop: '1px',
                whiteSpace: 'nowrap',
                color: isActive ? 'var(--ops-primary)' : 'var(--ops-text-muted)',
                transition: 'color 0.2s',
                textShadow: isActive ? '0 0 8px rgba(16, 185, 129, 0.2)' : 'none'
            }}>{label}</div>
        </Link>
    );
}
