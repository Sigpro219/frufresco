'use client';
import { useState, useEffect, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useCart } from '../lib/cartContext';
import { useAuth, checkUserPermission } from '../lib/authContext';
import { supabase } from '@/lib/supabase';
import { logError } from '@/lib/errorUtils';
import { Home, Settings, Package, ShoppingCart, User, LogOut, ChevronDown, Building2, ClipboardList, Truck, DollarSign, ShoppingBag, Briefcase, Users, Archive, Brain, Factory, Menu, X as XIcon, MessageSquare, ShieldCheck, Layers, CheckCircle2, Printer, CalendarDays, Wallet } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import { resolveEffectiveNavItems } from '@/lib/audit/effectiveNav';
import { config } from '@/lib/config';
import { SYNC_METADATA } from '@/lib/sync-status';
import { translations, Locale } from '@/lib/translations';

export default function Navbar() {
    const { totalItems, totalPrice, totalWeight, items } = useCart();
    const { user, profile, availableProfiles, switchProfile, signOut, loading } = useAuth();
    const pathname = usePathname();
    // Cart only visible on shopping-context pages (not admin or ops)
    const isShoppingContext = !pathname?.startsWith('/admin') && !pathname?.startsWith('/ops');
    const normalizedRole = (profile?.role || '').trim().toLowerCase();
    const isExplicitB2B = normalizedRole === 'b2b_client' || normalizedRole === 'client';
    const isExplicitB2C = normalizedRole === 'b2c_client';
    const isStaffUser = Boolean(user && profile && normalizedRole.length > 0 && !isExplicitB2B && !isExplicitB2C);
    const hasB2BAvailableProfile = availableProfiles.some((p) => p.role === 'b2b_client' || p.role === 'client');
    const isB2BPortalUser = Boolean(user && !isStaffUser && (isExplicitB2B || (!isExplicitB2C && (hasB2BAvailableProfile || pathname?.startsWith('/b2b')))));
    const isGuestOrB2C = !user || isExplicitB2C;
    const showB2CCart = isShoppingContext && !pathname?.startsWith('/b2b') && !isB2BPortalUser;
    const rawContactName = (profile?.contact_name || '').trim();
    const rawCompanyName = (profile?.company_name || '').trim();
    const emailHandle = user?.email?.split('@')[0] || '';
    const displayUserLabel = isB2BPortalUser
        ? (rawContactName && rawContactName.toLowerCase() !== rawCompanyName.toLowerCase()
            ? rawContactName
            : (emailHandle || rawCompanyName || 'Cliente B2B'))
        : (rawContactName || rawCompanyName || emailHandle);
    const [b2bEnabled, setB2bEnabled] = useState(false);
    const [dynamicLogo, setDynamicLogo] = useState<string | null>(null);
    const [appName, setAppName] = useState(config.brand.name);
    const [lastSyncDate, setLastSyncDate] = useState(process.env.NEXT_PUBLIC_BUILD_TIME || SYNC_METADATA.lastSync);
    const [themeConfig, setThemeConfig] = useState<{primary: string, secondary: string} | null>(null);
    const [operationsOpen, setOperationsOpen] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [mounted, setMounted] = useState(false);
    const [settingsLoaded, setSettingsLoaded] = useState(false);
    const [roles, setRoles] = useState<Role[]>([]);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const router = useRouter();
    const searchParams = useSearchParams();
    
    const locale = (searchParams.get('lang') === 'en' ? 'en' : 'es') as Locale;
    const t = translations[locale];

    interface Role {
        value: string;
        label: string;
        permissions?: string[];
    }

    useEffect(() => {
        let isMounted = true;
        
        // Chequear configuración al montar
        const checkSettings = async () => {
            try {
                const publicKeys = ['enable_b2b_lead_capture', 'app_logo_url', 'app_name', 'primary_color', 'secondary_color', 'last_core_sync'];
                const keysToFetch = user?.id ? [...publicKeys, 'system_roles'] : publicKeys;
                const { data: settings, error } = await supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', keysToFetch);
                    
                if (!isMounted) return;
                
                if (error) {
                    throw error;
                }
                if (settings) {
                    const b2bObj = settings.find((s: {key: string, value: string}) => s.key === 'enable_b2b_lead_capture');
                    if (b2bObj) setB2bEnabled(b2bObj.value === 'true');

                    const logoObj = settings.find((s: {key: string, value: string}) => s.key === 'app_logo_url');
                    if (logoObj?.value) setDynamicLogo(logoObj.value);

                    const nameObj = settings.find((s: {key: string, value: string}) => s.key === 'app_name');
                    if (nameObj?.value) setAppName(nameObj.value);

                    const rolesObj = settings.find((s: {key: string, value: string}) => s.key === 'system_roles');
                    if (rolesObj?.value) {
                        try { setRoles(JSON.parse(rolesObj.value)); } catch(e) { console.error(e); }
                    }

                    const primaryObj = settings.find((s: {key: string, value: string}) => s.key === 'primary_color');
                    const secondaryObj = settings.find((s: {key: string, value: string}) => s.key === 'secondary_color');
                    const syncObj = settings.find((s: {key: string, value: string}) => s.key === 'last_core_sync');
                    if (syncObj?.value) {
                        const dbDate = new Date(syncObj.value).getTime();
                        const baseCodeDate = process.env.NEXT_PUBLIC_BUILD_TIME || SYNC_METADATA.lastSync;
                        const codeDate = new Date(baseCodeDate).getTime();
                        // Mostramos la fecha más reciente (ya sea por actualización de código o de datos)
                        if (!isNaN(dbDate) && dbDate > codeDate) {
                            setLastSyncDate(syncObj.value);
                        } else {
                            setLastSyncDate(baseCodeDate);
                        }
                    }
                    
                    if (primaryObj?.value || secondaryObj?.value) {
                        setThemeConfig({
                            primary: primaryObj?.value || '#22c55e', // default green
                            secondary: secondaryObj?.value || '#16a34a' // default dark green
                        });
                    }
                }
            } catch (err: unknown) {
                if (!isMounted) return;
                // Settings are non-critical UI enhancements — degrade silently on network errors
                const msg = String((err as Record<string, unknown>)?.message || err || '').toLowerCase();
                const isNetworkError = msg.includes('fetch') || msg.includes('network') || msg.includes('enotfound') || msg.includes('failed');
                if (!isNetworkError) {
                    logError('Navbar checkSettings', err);
                }
                // Network failures just mean we keep the fallback branding — no action needed
            }
        };
        
        checkSettings().finally(() => {
            if (isMounted) {
                setSettingsLoaded(true);
                setMounted(true);
            }
        });

        return () => {
            isMounted = false;
        };
    }, [user?.id]);

    useEffect(() => {
        if (appName && typeof document !== 'undefined') {
            document.title = `${appName} | ${locale === 'es' ? 'Proveedor de Alimentos' : 'Food Provider'}`;
        }
    }, [appName, locale]);

    useEffect(() => {
        // Garantizar que el scroll vertical (eje Y) del documento nunca quede bloqueado
        if (typeof document !== 'undefined') {
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
        }
    }, [mobileOpen, pathname, searchParams]);

    useEffect(() => {
        const handleResize = () => {
            if (window.innerWidth > 768) {
                setMobileOpen(false);
            }
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Persistent Language Logic — Español Canónico por defecto
    const changeLanguage = (newLang: string) => {
        setMobileOpen(false);
        localStorage.setItem('frufresco_lang', newLang);
        const params = new URLSearchParams(searchParams.toString());
        if (newLang === 'es') {
            params.delete('lang');
        } else {
            params.set('lang', newLang);
        }
        const query = params.toString();
        router.push(query ? `${pathname}?${query}` : pathname);
    };

    // Close dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setOperationsOpen(false);
            }
        };

        if (operationsOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [operationsOpen]);

    const effectiveNavIds = new Set(
        resolveEffectiveNavItems(profile, roles).map((item) => item.id)
    );

    const hasPermission = (moduleKey: string) => {
        if (moduleKey === 'hr') return effectiveNavIds.has('admin.hr');
        if (moduleKey === 'commercial') return effectiveNavIds.has('admin.commercial');
        if (moduleKey === 'transport') return effectiveNavIds.has('admin.transport');
        if (moduleKey === 'inventory') return effectiveNavIds.has('admin.commercial.inventory');
        if (moduleKey === 'orders') return effectiveNavIds.has('admin.orders');
        if (moduleKey === 'billing') return effectiveNavIds.has('admin.commercial.billing');
        if (moduleKey === 'portfolio') return effectiveNavIds.has('admin.commercial.portfolio');
        if (moduleKey === 'procurement') return effectiveNavIds.has('admin.procurement');
        if (moduleKey === 'customer_service') return effectiveNavIds.has('admin.customer-service');
        if (moduleKey === 'ops') {
            return Array.from(effectiveNavIds).some((id) => id.startsWith('ops.'));
        }
        // Map legacy short keys checked in Navbar to tree-editor full keys
        let key = moduleKey;
        if (moduleKey === 'dashboard') key = 'admin.dashboard';
        else if (moduleKey === 'maintenance') key = 'admin.transport.maintenance';
        else if (moduleKey === 'command_center') key = 'admin.dashboard';
        else if (moduleKey === 'products.catalog') key = 'admin.products.catalog';
        else if (moduleKey === 'products.master') key = 'admin.products.master';

        return checkUserPermission(profile, key, roles);
    };

    const shouldShowOperations = () => {
        const modules = ['hr', 'inventory', 'commercial', 'transport', 'maintenance', 'command_center', 'orders', 'products.catalog', 'products.master', 'ops', 'billing', 'portfolio', 'procurement', 'customer_service'];
        return modules.some(m => hasPermission(m));
    };

    const dropdownLinkStyle = {
        display: 'flex',
        alignItems: 'center',
        gap: '9px',
        padding: '7px 10px',
        color: '#1E293B',
        fontWeight: '500',
        textDecoration: 'none',
        transition: 'all 0.15s ease',
        fontSize: '0.825rem',
        fontFamily: THEME.typography.fontFamilySecondary,
        borderRadius: '6px',
    };

    const dropdownColumnHeaderStyle = {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 10px 6px',
        fontSize: '0.675rem',
        fontWeight: '700',
        color: '#64748B',
        textTransform: 'uppercase' as const,
        letterSpacing: '0.08em',
        fontFamily: THEME.typography.fontFamilySecondary,
        borderBottom: '1px solid #F1F5F9',
        marginBottom: '4px',
    };

    const dropdownIconStyle = {
        color: THEME.colors.primary,
        flexShrink: 0,
    };

    const handleCatalogClick = (e: React.MouseEvent) => {
        if (pathname === '/') {
            e.preventDefault();
            const catalogEl = document.getElementById('catalog');
            if (catalogEl) {
                catalogEl.scrollIntoView({ behavior: 'smooth' });
            }
            window.dispatchEvent(new CustomEvent('focus-catalog-search'));
            const searchInput = document.getElementById('catalog-search-input') as HTMLInputElement | null;
            if (searchInput) {
                setTimeout(() => {
                    searchInput.focus();
                    const len = searchInput.value.length;
                    searchInput.setSelectionRange(len, len);
                }, 100);
            }
        }
    };

    const isB2BDashboard = pathname === '/b2b/dashboard';

    return (
        <header 
            style={{
                backgroundColor: 'rgba(255, 255, 255, 0.75)',
                borderBottom: '1px solid rgba(0,0,0,0.06)',
                position: pathname === '/b2b/dashboard' ? 'relative' : 'sticky',
                top: 0,
                zIndex: 100,
                backdropFilter: 'blur(24px) saturate(120%)',
                transition: 'all 0.3s ease',
                ...(themeConfig ? {
                    '--primary': themeConfig.primary,
                    '--secondary': themeConfig.secondary,
                    '--accent': `${themeConfig.primary}1A`
                } as any : {})
            }}
        >
            <div className="container navbar-container" style={{
                height: isB2BDashboard ? '58px' : '85px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                maxWidth: '1600px'
            }}>
                {/* LOGO (Arquitectura de Doble Capa: FruFresco en Público vs onFRU en Interno) */}
                <Link className="navbar-brand-link" href={isB2BPortalUser ? '/b2b/dashboard' : (isShoppingContext ? `/${locale === 'en' ? '?lang=en' : ''}` : (pathname?.startsWith('/ops') ? '/ops' : '/admin'))} style={{ display: 'flex', alignItems: 'center', transition: 'transform 0.3s ease', minWidth: 0 }}
                    onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.02)'}
                    onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
                >
                    <div className="navbar-logo-wrap" style={{ 
                        height: isB2BDashboard ? '46px' : '76px', 
                        width: 'auto', 
                        minWidth: '110px', 
                        flexShrink: 0,
                        display: 'flex', 
                        alignItems: 'center', 
                        position: 'relative' 
                    }}>
                        {isShoppingContext ? (
                            <>
                                <img 
                                    className="navbar-logo-img"
                                    src={dynamicLogo || "/logo.png"} 
                                    alt={appName} 
                                    style={{ 
                                        height: isB2BDashboard ? '46px' : '76px', 
                                        width: 'auto', 
                                        filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.05))',
                                        opacity: settingsLoaded ? 1 : 0,
                                        transition: 'opacity 0.2s ease-in-out'
                                    }} 
                                    onError={(e) => {
                                        (e.currentTarget as HTMLImageElement).src = "/logo.png";
                                    }}
                                />
                                {!settingsLoaded && (
                                    <div style={{
                                        position: 'absolute',
                                        left: 0,
                                        height: '20px',
                                        width: '100px',
                                        background: 'linear-gradient(90deg, #f0f0f0 25%, #e0e0e0 50%, #f0f0f0 75%)',
                                        backgroundSize: '200% 100%',
                                        animation: 'skeleton-loading 1.5s infinite',
                                        borderRadius: '4px'
                                    }} />
                                )}
                            </>
                        ) : (
                            /* IMAGOTIPO CANÓNICO onFRU (ENTORNO INTERNO / TORRE DE CONTROL) */
                            <div style={{ display: 'flex', alignItems: 'center', gap: '11px', height: '100%' }}>
                                <img 
                                    src="/logosimbolo.png?v=2" 
                                    alt="onFRU" 
                                    style={{ 
                                        height: '42px', 
                                        width: 'auto', 
                                        filter: 'drop-shadow(0 2px 8px rgba(13, 122, 87, 0.15))',
                                        objectFit: 'contain'
                                    }} 
                                    onError={(e) => {
                                        (e.currentTarget as HTMLImageElement).src = "/logo.png";
                                    }}
                                />
                                <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1 }}>
                                    <div style={{ 
                                        fontSize: '1.45rem', 
                                        letterSpacing: '-0.025em', 
                                        display: 'flex', 
                                        alignItems: 'baseline' 
                                    }}>
                                        <span style={{ fontWeight: 600, color: '#0F172A' }}>on</span>
                                        <span style={{ fontWeight: 900, color: '#0D7A57' }}>FRU</span>
                                    </div>
                                    <span style={{ 
                                        fontSize: '9px', 
                                        fontWeight: 700, 
                                        letterSpacing: '0.18em', 
                                        textTransform: 'uppercase', 
                                        color: '#64748B', 
                                        marginTop: '3px',
                                        whiteSpace: 'nowrap'
                                    }}>
                                        OPERATIONAL SYSTEM
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>
                    {/* Sync Indicator */}
                    <div className="navbar-sync-pill" style={{ 
                        marginLeft: '0.45rem', 
                        display: 'flex', 
                        alignItems: 'center', 
                        gap: '5px',
                        padding: '3px 7px',
                        borderRadius: '8px',
                        backgroundColor: 'rgba(5, 150, 105, 0.08)',
                        color: '#065f46',
                        border: '1px solid rgba(5, 150, 105, 0.2)',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                    }} title={mounted ? `Última sincronización: ${new Date(lastSyncDate).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}` : 'Cargando...'}>
                        <div style={{ 
                            width: '6px', 
                            height: '6px', 
                            borderRadius: '50%', 
                            backgroundColor: '#10B981',
                            position: 'relative',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0
                        }}>
                            <div style={{
                                position: 'absolute',
                                width: '100%',
                                height: '100%',
                                borderRadius: '50%',
                                backgroundColor: '#10B981',
                                opacity: 0.6,
                                animation: 'ping 2s cubic-bezier(0, 0, 0.2, 1) infinite'
                            }} />
                        </div>
                        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.05, gap: '1px' }}>
                            <span className="navbar-sync-date" style={{ fontSize: '0.65rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
                                {mounted ? new Date(lastSyncDate).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' ·') : '...'}
                            </span>
                            <span style={{ fontSize: '0.50rem', fontWeight: 600, opacity: 0.72, letterSpacing: '0.01em' }}>
                                V{process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ? process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA.substring(0, 6).toUpperCase() : SYNC_METADATA.version}
                            </span>
                        </span>
                    </div>
                </Link>

                {/* NAV LINKS */}
                <nav className="nav-desktop" style={{ 
                    display: 'flex', 
                    gap: '2.5rem', 
                    alignItems: 'center',
                    fontFamily: 'var(--font-outfit), sans-serif'
                }}>
                    {/* Visita (Sin login) o B2C Cliente: Restablecer Inicio y Catálogo */}
                    {mounted && isGuestOrB2C && (
                        <>
                            <Link 
                                href={`/${locale === 'en' ? '?lang=en' : ''}`} 
                                className="premium-nav-link" 
                                style={{ fontWeight: '600', fontSize: '1.05rem' }}
                                onClick={(e) => {
                                    if (pathname === '/') {
                                        e.preventDefault();
                                        window.scrollTo({ top: 0, behavior: 'smooth' });
                                    }
                                }}
                            >
                                {t.navHome}
                            </Link>
                            <Link 
                                href={`/${locale === 'en' ? '?lang=en' : ''}#catalog`} 
                                className="premium-nav-link" 
                                style={{ fontWeight: '600', fontSize: '1.05rem' }}
                                onClick={handleCatalogClick}
                            >
                                {t.navCatalog}
                            </Link>
                        </>
                    )}

                    {/* Clientes (B2B Institucional) — solo como retorno si sale de /b2b/dashboard */}
                    {mounted && isB2BPortalUser && pathname !== '/b2b/dashboard' && (
                        <>
                            <Link href="/b2b/dashboard" className="premium-nav-link" style={{ fontWeight: '700', color: 'var(--primary)', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Building2 size={18} strokeWidth={2} /> Mi Portal Institucional
                            </Link>
                        </>
                    )}

                    {/* Empleado FruFresco (Admin/Employee) */}
                    {mounted && isStaffUser && (
                        <>
                            <Link href="/" className="premium-nav-link" style={{ fontWeight: '600', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <Home size={18} strokeWidth={2} /> {t.navHome}
                            </Link>
                            <Link 
                                href={`/${locale === 'en' ? '?lang=en' : ''}#catalog`} 
                                className="premium-nav-link" 
                                style={{ fontWeight: '600', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '6px' }}
                                onClick={handleCatalogClick}
                            >
                                <ShoppingBag size={18} strokeWidth={2} /> {t.navCatalog || 'Catálogo'}
                            </Link>
                            
                            {/* Dropdown Operaciones */}
                            {shouldShowOperations() && (
                                <div ref={dropdownRef} style={{ position: 'relative', display: 'inline-block' }}>
                                    <span 
                                        onClick={() => setOperationsOpen(!operationsOpen)}
                                        style={{ 
                                            fontWeight: '800', 
                                            color: '#334155', 
                                            cursor: 'pointer', 
                                            display: 'flex', 
                                            alignItems: 'center', 
                                            gap: '6px',
                                            padding: '8px 12px',
                                            borderRadius: 'var(--radius-md)',
                                            backgroundColor: operationsOpen ? '#F1F5F9' : 'transparent',
                                            transition: 'background-color 0.2s',
                                            fontSize: '1.05rem'
                                        }}
                                    >
                                        <Package size={18} strokeWidth={2.5} /> {t.navOperations} <ChevronDown size={16} strokeWidth={3} style={{ transform: operationsOpen ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.2s' }} />
                                    </span>
                                    {operationsOpen && (
                                        <div 
                                            className="custom-scrollbar"
                                            style={{
                                                position: 'absolute',
                                                top: '100%',
                                                right: 0,
                                                marginTop: '6px',
                                                backgroundColor: 'white',
                                                border: '1px solid #E2E8F0',
                                                borderRadius: '12px',
                                                boxShadow: '0 20px 25px -5px rgba(15, 23, 42, 0.12), 0 8px 10px -6px rgba(15, 23, 42, 0.06)',
                                                width: '560px',
                                                maxWidth: 'calc(100vw - 24px)',
                                                maxHeight: 'calc(100dvh - 100px)',
                                                overflowY: 'auto',
                                                overscrollBehavior: 'contain',
                                                zIndex: 1000,
                                                padding: '12px',
                                            }}
                                        >
                                            <div style={{
                                                display: 'grid',
                                                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                                                gap: '12px'
                                            }}>
                                                {/* COLUMNA 1: OPERACIÓN & LOGÍSTICA */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                                    <div style={dropdownColumnHeaderStyle}>
                                                        <Truck size={13} style={{ color: '#0D7A57' }} />
                                                        <span>Operación & Logística</span>
                                                    </div>

                                                    {hasPermission('orders') && (
                                                        <Link href="/admin/orders/loading"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <ClipboardList size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navOrders}
                                                        </Link>
                                                    )}
                                                    {hasPermission('orders') && (
                                                        <Link href="/admin/orders/contingency-reconciliation"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <CheckCircle2 size={15} strokeWidth={1.5} style={dropdownIconStyle} /> Conciliación Post-Despacho
                                                        </Link>
                                                    )}
                                                    {hasPermission('orders') && (
                                                        <Link href="/admin/orders/contingency-print?mode=remissions"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Printer size={15} strokeWidth={1.5} style={dropdownIconStyle} color="#0D7A57" /> Previsualización Impresión
                                                        </Link>
                                                    )}
                                                    {hasPermission('transport') && (
                                                        <Link href="/admin/transport"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Truck size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navTransport}
                                                        </Link>
                                                    )}
                                                    {hasPermission('inventory') && (
                                                        <Link href="/admin/commercial/inventory"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Archive size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navInventory}
                                                        </Link>
                                                    )}
                                                    {hasPermission('procurement') && (
                                                        <Link href="/admin/procurement"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <ShoppingBag size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navProcurement}
                                                        </Link>
                                                    )}
                                                    {(hasPermission('ops') || hasPermission('transport')) && (
                                                        <Link href="/ops"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Factory size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navOpsPortal}
                                                        </Link>
                                                    )}
                                                </div>

                                                {/* COLUMNA 2: GESTIÓN & ADMINISTRACIÓN */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', borderLeft: '1px solid #F1F5F9', paddingLeft: '12px' }}>
                                                    <div style={dropdownColumnHeaderStyle}>
                                                        <Building2 size={13} style={{ color: '#0D7A57' }} />
                                                        <span>Gestión & Administración</span>
                                                    </div>

                                                    {hasPermission('dashboard') && (
                                                        <Link href="/admin/dashboard"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Settings size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navAdmin}
                                                        </Link>
                                                    )}
                                                    {hasPermission('billing') && (
                                                        <Link href="/admin/commercial/billing"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <DollarSign size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navBilling}
                                                        </Link>
                                                    )}
                                                    {hasPermission('portfolio') && (
                                                        <Link href="/admin/commercial/portfolio"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Wallet size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navPortfolio}
                                                        </Link>
                                                    )}
                                                    {hasPermission('commercial') && (
                                                        <Link href="/admin/commercial"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Briefcase size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navCommercial}
                                                        </Link>
                                                    )}
                                                    {hasPermission('commercial') && (
                                                        <Link href="/admin/commercial?tab=daily-monitor"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <CalendarDays size={15} strokeWidth={1.5} style={dropdownIconStyle} color="#0D7A57" /> Monitor Diario BI (Despacho)
                                                        </Link>
                                                    )}
                                                    {hasPermission('customer_service') && (
                                                        <Link href="/admin/customer-service"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <ShieldCheck size={15} strokeWidth={1.5} style={dropdownIconStyle} color="#0D7A57" /> {t.navCustomerService}
                                                        </Link>
                                                    )}
                                                    {hasPermission('hr') && (
                                                        <Link href="/admin/hr"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Users size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navHR}
                                                        </Link>
                                                    )}
                                                    {hasPermission('products.catalog') && (
                                                        <Link href="/admin/products"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <ShoppingBag size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navCatalogWeb}
                                                        </Link>
                                                    )}
                                                    {hasPermission('products.master') && (
                                                        <Link href="/admin/master/products"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Package size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navMasterSku}
                                                        </Link>
                                                    )}
                                                    {hasPermission('dashboard') && (
                                                        <Link href="/admin/strategy"
                                                            onClick={() => setOperationsOpen(false)}
                                                            style={dropdownLinkStyle}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                            <Brain size={15} strokeWidth={1.5} style={dropdownIconStyle} /> {t.navStrategy}
                                                        </Link>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </nav>

                {/* MOBILE ACTIONS WRAPPER (CART PILL + HAMBURGER) */}
                <div className="nav-mobile-actions" style={{ display: 'none', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    {showB2CCart && (
                        <Link href="/checkout" style={{ textDecoration: 'none' }}>
                            <button style={{
                                border: '1px solid rgba(0,0,0,0.08)',
                                backgroundColor: 'white',
                                borderRadius: '9999px',
                                padding: '8px 12px',
                                minHeight: '44px',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                cursor: 'pointer',
                                boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
                                whiteSpace: 'nowrap'
                            }}>
                                <ShoppingCart size={17} color="var(--primary)" strokeWidth={2} />
                                <span style={{ fontWeight: '800', color: 'var(--primary)', fontSize: '0.82rem' }}>
                                    {mounted ? `$${totalPrice.toLocaleString('es-CO')}` : '$0'}
                                </span>
                            </button>
                        </Link>
                    )}
                    <button
                        className="nav-hamburger"
                        onClick={() => setMobileOpen(o => !o)}
                        aria-label="Menú"
                        aria-expanded={mobileOpen}
                        style={{
                            background: 'none',
                            border: `1px solid ${THEME.colors.border}`,
                            borderRadius: THEME.radius.md,
                            padding: '10px',
                            minWidth: '44px',
                            minHeight: '44px',
                            cursor: 'pointer',
                            color: THEME.colors.textMain,
                            alignItems: 'center',
                            justifyContent: 'center',
                            display: 'flex',
                            flexShrink: 0
                        }}
                    >
                        {mobileOpen ? <XIcon size={22} strokeWidth={1.5} /> : <Menu size={22} strokeWidth={1.5} />}
                    </button>
                </div>

                <div className="nav-right-actions" style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', minWidth: 0 }}>
                    {showB2CCart && (
                    <div className="cart-container" style={{ position: 'relative' }}>
                        <Link href="/checkout">
                            <button className="btn" style={{ 
                                border: '1px solid rgba(0,0,0,0.06)', 
                                backgroundColor: 'white',
                                borderRadius: 'var(--radius-full)',
                                padding: '0.6rem 1.2rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                boxShadow: '0 2px 10px rgba(0,0,0,0.02)',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease',
                                fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif'
                            }}>
                                <ShoppingCart size={20} color="var(--primary)" strokeWidth={2} /> 
                                <span style={{ fontWeight: '700', color: 'var(--primary)', fontSize: '0.95rem' }}>
                                    {mounted ? `$${totalPrice.toLocaleString('es-CO')}` : '$0'}
                                </span>
                            </button>
                        </Link>
                        {mounted && items.length > 0 && (
                            <div className="cart-tooltip" style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px',
                                padding: '12px 16px',
                                minWidth: '180px',
                                textAlign: 'left'
                            }}>
                                <div>
                                    <div style={{ fontSize: '0.65rem', color: '#94A3B8', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Refs. Únicas</div>
                                    <div style={{ fontSize: '0.9rem', fontWeight: '700', color: 'var(--text-main)' }}>{items.length} {items.length === 1 ? 'referencia' : 'referencias'}</div>
                                </div>
                                <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '6px' }}>
                                    <div style={{ fontSize: '0.65rem', color: '#94A3B8', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Peso Total</div>
                                    <div style={{ fontSize: '0.9rem', fontWeight: '700', color: 'var(--text-main)' }}>{parseFloat(totalWeight.toFixed(2)).toString().replace('.', ',')} Kg</div>
                                </div>
                                <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '6px' }}>
                                    <div style={{ fontSize: '0.65rem', color: '#94A3B8', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Total Estimado</div>
                                    <div style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--primary)' }}>
                                        ${totalPrice.toLocaleString('es-CO')}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                    )}

                    {/* Language Toggle */}
                    <div style={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        backgroundColor: 'rgba(0,0,0,0.03)', 
                        padding: '4px', 
                        borderRadius: 'var(--radius-full)',
                        border: '1px solid rgba(0,0,0,0.05)',
                        fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif'
                    }}>
                        <button 
                            onClick={() => changeLanguage('es')}
                            style={{
                                padding: '4px 10px',
                                borderRadius: 'var(--radius-full)',
                                border: 'none',
                                cursor: 'pointer',
                                fontSize: '0.75rem',
                                fontWeight: '700',
                                fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif',
                                backgroundColor: locale === 'es' ? 'white' : 'transparent',
                                color: locale === 'es' ? 'var(--primary)' : '#94A3B8',
                                boxShadow: locale === 'es' ? '0 2px 4px rgba(0,0,0,0.05)' : 'none',
                                transition: 'all 0.2s'
                            }}
                        >ES</button>
                        <button 
                            onClick={() => changeLanguage('en')}
                            style={{
                                padding: '4px 10px',
                                borderRadius: 'var(--radius-full)',
                                border: 'none',
                                cursor: 'pointer',
                                fontSize: '0.75rem',
                                fontWeight: '700',
                                fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif',
                                backgroundColor: locale === 'en' ? 'white' : 'transparent',
                                color: locale === 'en' ? 'var(--primary)' : '#94A3B8',
                                boxShadow: locale === 'en' ? '0 2px 4px rgba(0,0,0,0.05)' : 'none',
                                transition: 'all 0.2s'
                            }}
                        >EN</button>
                    </div>

                    {mounted && !loading && (
                        user ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                                {/* Selector rápido de perfil/espacio si tiene múltiples identidades */}
                                {availableProfiles && availableProfiles.length > 1 && (
                                    <div style={{ position: 'relative', minWidth: 0 }}>
                                        <select
                                            value={profile?.id || ''}
                                            onChange={(e) => {
                                                const selectedId = e.target.value;
                                                const target = availableProfiles.find(p => p.id === selectedId);
                                                switchProfile(selectedId);
                                                if (target?.role === 'b2b_client' || target?.role === 'b2c_client' || target?.role === 'client') {
                                                    router.push('/b2b/dashboard');
                                                } else {
                                                    router.push('/admin/dashboard');
                                                }
                                            }}
                                            style={{
                                                maxWidth: '200px',
                                                padding: '0.45rem 1.8rem 0.45rem 0.8rem',
                                                borderRadius: 'var(--radius-full)',
                                                border: '1.5px solid #0D7A57',
                                                backgroundColor: '#F0FDF4',
                                                color: '#065F46',
                                                fontSize: '0.78rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                outline: 'none',
                                                textOverflow: 'ellipsis',
                                                fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif'
                                            }}
                                            title="Cambiar entre tu rol de colaborador y tu cuenta de cliente"
                                        >
                                            {availableProfiles.map(p => {
                                                const isClient = p.role === 'b2b_client' || p.role === 'b2c_client' || p.role === 'client';
                                                const label = isClient 
                                                    ? `${p.company_name || 'Cliente B2B'}`
                                                    : `${p.role || 'Colaborador'}`;
                                                return (
                                                    <option key={p.id} value={p.id}>
                                                        {label}
                                                    </option>
                                                );
                                            })}
                                        </select>
                                    </div>
                                )}

                                <div
                                    title={user.email || displayUserLabel}
                                    style={{ 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    gap: '8px', 
                                    minWidth: 0,
                                    backgroundColor: 'white', 
                                    padding: '0.5rem 1rem', 
                                    borderRadius: 'var(--radius-full)',
                                    border: '1px solid rgba(0,0,0,0.06)',
                                    boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
                                    fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif'
                                }}>
                                    <User size={16} color="var(--primary)" style={{ flexShrink: 0 }} />
                                    <span style={{
                                        fontSize: '0.88rem',
                                        fontWeight: '600',
                                        color: 'var(--text-main)',
                                        maxWidth: '180px',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                    }}>
                                        {displayUserLabel}
                                    </span>
                                </div>
                                <button
                                    onClick={() => signOut()}
                                    className="btn"
                                    style={{ 
                                        padding: '0.55rem 1.05rem', 
                                        fontSize: '0.88rem', 
                                        border: '1px solid #fee2e2', 
                                        backgroundColor: '#fff1f1',
                                        color: '#ef4444',
                                        cursor: 'pointer',
                                        fontWeight: '700',
                                        fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif',
                                        borderRadius: 'var(--radius-full)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        flexShrink: 0,
                                        whiteSpace: 'nowrap',
                                        transition: 'all 0.2s'
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#fecaca'}
                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#fff1f1'}
                                >
                                    <LogOut size={16} /> {t.navSignOut}
                                </button>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', fontFamily: THEME.typography.fontFamilySecondary || 'var(--font-inter), sans-serif' }}>
                                <Link href="/login">
                                    <button className="btn btn-primary" style={{ border: 'none', backgroundColor: 'var(--primary)', color: 'white', fontWeight: '700', borderRadius: 'var(--radius-full)', padding: '0.6rem 1.2rem', cursor: 'pointer', transition: 'all 0.2s' }}>
                                        {t.navLogin}
                                    </button>
                                </Link>
                            </div>
                        )
                    )}
                </div>
            </div>
            <style jsx global>{`
                .premium-nav-link {
                    position: relative;
                    color: var(--text-main);
                    text-decoration: none;
                    transition: color 0.3s ease;
                }
                .premium-nav-link::after {
                    content: '';
                    position: absolute;
                    width: 100%;
                    transform: scaleX(0);
                    height: 1.5px;
                    bottom: -6px;
                    left: 0;
                    background-color: var(--primary, #22c55e);
                    transform-origin: bottom center;
                    transition: transform 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94);
                }
                .premium-nav-link:hover {
                    color: var(--primary) !important;
                }
                .premium-nav-link:hover::after {
                    transform: scaleX(1);
                }
                .cart-container:hover .cart-tooltip {
                    opacity: 1;
                    transform: translateY(0);
                    pointer-events: auto;
                }
                .cart-tooltip {
                    position: absolute;
                    top: calc(100% + 14px);
                    right: 0;
                    background: white;
                    border: 1px solid rgba(0,0,0,0.06);
                    border-radius: 16px;
                    padding: 1rem 1.2rem;
                    box-shadow: 0 20px 40px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.05);
                    opacity: 0;
                    transform: translateY(10px);
                    pointer-events: none;
                    transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
                    min-width: 150px;
                    text-align: right;
                    z-index: 110;
                }
                .cart-tooltip::after {
                    content: '';
                    position: absolute;
                    top: -6px;
                    right: 28px;
                    width: 12px;
                    height: 12px;
                    background: white;
                    border-left: 1px solid rgba(0,0,0,0.06);
                    border-top: 1px solid rgba(0,0,0,0.06);
                    transform: rotate(45deg);
                }
                @keyframes skeleton-loading {
                    0% { background-position: 200% 0; }
                    100% { background-position: -200% 0; }
                }
                @keyframes ping {
                    75%, 100% {
                        transform: scale(2);
                        opacity: 0;
                    }
                }

                
                /* ── Tablet / Compact Desktop (1024px - 1320px) ── */
                @media (max-width: 1320px) {
                    .premium-nav-link { 
                        font-size: 0.82rem !important; 
                        padding: 4px 6px !important; 
                        gap: 3px !important; 
                    }
                    .nav-desktop { 
                        gap: 0.4rem !important; 
                    }
                    .nav-right-actions { 
                        gap: 0.35rem !important; 
                    }
                    .nav-right-actions .btn { 
                        padding: 0.35rem 0.65rem !important; 
                        font-size: 0.78rem !important; 
                    }
                }

                /* ── Responsive ── */
                @media (max-width: 768px) {
                    .nav-desktop { display: none !important; }
                    .nav-right-actions { display: none !important; }
                    .nav-mobile-actions { display: flex !important; flex-shrink: 0; }
                    .navbar-container { height: 64px !important; padding: 0 12px !important; gap: 8px !important; }
                    .navbar-brand-link { min-width: 0; flex: 1 1 auto; overflow: hidden; }
                    .navbar-logo-wrap { height: 44px !important; min-width: 0 !important; }
                    .navbar-logo-img { height: 44px !important; max-width: 120px; object-fit: contain; }
                    .navbar-sync-pill { padding: 2px 5px !important; margin-left: 0.25rem !important; }
                }
                @media (min-width: 769px) {
                    .nav-mobile-menu { display: none !important; }
                    .nav-mobile-actions { display: none !important; }
                }

                /* Mobile menu items */
                .mobile-nav-link {
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    min-height: 44px;
                    box-sizing: border-box;
                    padding: 12px 20px;
                    color: #1A231E;
                    font-size: 0.95rem;
                    font-weight: 500;
                    text-decoration: none;
                    border-bottom: 1px solid #E5E7EB;
                    transition: background 0.15s;
                    font-family: var(--font-inter), sans-serif;
                }
                .mobile-nav-link:hover { background: #F4F7F6; }
                .mobile-nav-section {
                    font-size: 0.6rem;
                    font-weight: 700;
                    letter-spacing: 0.08em;
                    text-transform: uppercase;
                    color: #64748B;
                    padding: 14px 20px 6px;
                    font-family: var(--font-inter), sans-serif;
                }
            `}</style>
            {/* ── MOBILE MENU PANEL ── */}
                <div
                    className="nav-mobile-menu"
                    aria-hidden={!mobileOpen}
                    style={{
                        position: 'absolute',
                        top: '100%',
                        left: 0,
                        right: 0,
                        backgroundColor: 'white',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        boxShadow: THEME.shadow.lg,
                        zIndex: 200,
                        maxHeight: 'calc(100dvh - 64px)',
                        overflowY: 'auto',
                        overscrollBehavior: 'contain',
                        transform: mobileOpen ? 'translateY(0)' : 'translateY(-8px)',
                        opacity: mobileOpen ? 1 : 0,
                        visibility: mobileOpen ? 'visible' : 'hidden',
                        pointerEvents: mobileOpen ? 'auto' : 'none',
                        transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease, visibility 200ms ease',
                    }}
                >
                    {/* User info */}
                    {mounted && user && (
                        <div title={user.email || displayUserLabel} style={{ padding: '14px 20px', display: 'flex', alignItems: 'center', gap: '10px', borderBottom: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background }}>
                            <User size={16} color={THEME.colors.primary} />
                            <span style={{ fontWeight: '600', fontSize: '0.9rem', color: THEME.colors.textMain }}>{displayUserLabel}</span>
                        </div>
                    )}

                    {/* Selector de Idioma / Language Toggle Móvil */}
                    <div style={{ padding: '10px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: `1px solid ${THEME.colors.border}`, backgroundColor: '#F8FAFC' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#64748B' }}>
                            {locale === 'en' ? 'Language / Idioma:' : 'Idioma / Language:'}
                        </span>
                        <div style={{ display: 'flex', gap: '4px', backgroundColor: '#E2E8F0', padding: '3px', borderRadius: '9999px' }}>
                            <button
                                onClick={() => changeLanguage('es')}
                                style={{
                                    padding: '8px 14px',
                                    minHeight: '44px',
                                    minWidth: '44px',
                                    borderRadius: '9999px',
                                    border: 'none',
                                    cursor: 'pointer',
                                    fontSize: '0.8rem',
                                    fontWeight: '800',
                                    backgroundColor: locale === 'es' ? 'white' : 'transparent',
                                    color: locale === 'es' ? 'var(--primary)' : '#64748B',
                                    boxShadow: locale === 'es' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                                }}
                            >ES</button>
                            <button
                                onClick={() => changeLanguage('en')}
                                style={{
                                    padding: '8px 14px',
                                    minHeight: '44px',
                                    minWidth: '44px',
                                    borderRadius: '9999px',
                                    border: 'none',
                                    cursor: 'pointer',
                                    fontSize: '0.8rem',
                                    fontWeight: '800',
                                    backgroundColor: locale === 'en' ? 'white' : 'transparent',
                                    color: locale === 'en' ? 'var(--primary)' : '#64748B',
                                    boxShadow: locale === 'en' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'
                                }}
                            >EN</button>
                        </div>
                    </div>

                    {/* Enlaces de navegación general */}
                    {mounted && (
                        <>
                            {(isGuestOrB2C || isStaffUser) && (
                                <>
                                    <Link 
                                        href={`/${locale === 'en' ? '?lang=en' : ''}`} 
                                        className="mobile-nav-link" 
                                        onClick={(e) => {
                                            setMobileOpen(false);
                                            if (pathname === '/') {
                                                e.preventDefault();
                                                window.scrollTo({ top: 0, behavior: 'smooth' });
                                            }
                                        }}
                                    >
                                        <Home size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navHome}
                                    </Link>
                                    <Link 
                                        href={`/${locale === 'en' ? '?lang=en' : ''}#catalog`} 
                                        className="mobile-nav-link" 
                                        onClick={(e) => {
                                            setMobileOpen(false);
                                            handleCatalogClick(e);
                                        }}
                                    >
                                        <Package size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navCatalog}
                                    </Link>
                                </>
                            )}
                            {showB2CCart && (
                                <Link 
                                    href="/checkout" 
                                    className="mobile-nav-link" 
                                    onClick={() => setMobileOpen(false)}
                                    style={{ fontWeight: '600', color: 'var(--primary)' }}
                                >
                                    <ShoppingCart size={16} strokeWidth={1.5} color={THEME.colors.primary} /> 
                                    <span>{(t as any).cart || 'Carrito'} {items.length > 0 ? `(${items.length} refs · $${totalPrice.toLocaleString('es-CO')})` : '($0)'}</span>
                                </Link>
                            )}
                        </>
                    )}

                    {/* Navigation links for admin/employee */}
                    {mounted && isStaffUser && (
                        <>
                            <div className="mobile-nav-section">{t.navAdministration}</div>
                            {hasPermission('dashboard') && (
                                <Link href="/admin/dashboard" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Settings size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navAdmin}
                                </Link>
                            )}
                            {(hasPermission('orders') || hasPermission('commercial')) && (
                                <Link href="/admin/orders/loading" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <ClipboardList size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navOrders}
                                </Link>
                            )}
                            {hasPermission('orders') && (
                                <Link href="/admin/orders/contingency-reconciliation" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <CheckCircle2 size={16} strokeWidth={1.5} color={THEME.colors.primary} /> Conciliación Post-Despacho
                                </Link>
                            )}
                            {hasPermission('orders') && (
                                <Link href="/admin/orders/contingency-print?mode=remissions" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Printer size={16} strokeWidth={1.5} color="#0D7A57" /> Previsualización Impresión
                                </Link>
                            )}
                            {hasPermission('transport') && (
                                <Link href="/admin/transport" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Truck size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navTransport}
                                </Link>
                            )}
                            {hasPermission('billing') && (
                                <Link href="/admin/commercial/billing" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <DollarSign size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navBilling}
                                </Link>
                            )}
                            {hasPermission('portfolio') && (
                                <Link href="/admin/commercial/portfolio" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Wallet size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navPortfolio}
                                </Link>
                            )}
                            {hasPermission('commercial') && (
                                <>
                                    <Link href="/admin/procurement" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                        <ShoppingBag size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navProcurement}
                                    </Link>
                                    <Link href="/admin/commercial" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                        <Briefcase size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navCommercial}
                                    </Link>
                                </>
                            )}
                            {hasPermission('customer_service') && (
                                <Link href="/admin/customer-service" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <ShieldCheck size={16} strokeWidth={1.5} color="#0D7A57" /> {t.navCustomerService}
                                </Link>
                            )}
                            {hasPermission('hr') && (
                                <Link href="/admin/hr" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Users size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navHR}
                                </Link>
                            )}
                            {hasPermission('inventory') && (
                                <Link href="/admin/commercial/inventory" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Archive size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navInventory}
                                </Link>
                            )}
                            {hasPermission('products.catalog') && (
                                <Link href="/admin/products" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <ShoppingBag size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navCatalogWeb}
                                </Link>
                            )}
                            {hasPermission('products.master') && (
                                <Link href="/admin/master/products" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Package size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navMasterSku}
                                </Link>
                            )}
                            {hasPermission('dashboard') && (
                                <Link href="/admin/strategy" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Brain size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navStrategy}
                                </Link>
                            )}
                            {(hasPermission('ops') || hasPermission('transport')) && (
                                <Link href="/ops" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                    <Factory size={16} strokeWidth={1.5} color={THEME.colors.primary} /> {t.navOpsPortal}
                                </Link>
                            )}
                        </>
                    )}

                    {/* B2B client links — solo como retorno si sale de /b2b/dashboard */}
                    {mounted && isB2BPortalUser && pathname !== '/b2b/dashboard' && (
                        <>
                            <Link href="/b2b/dashboard" className="mobile-nav-link" onClick={() => setMobileOpen(false)}>
                                <Home size={16} strokeWidth={1.5} color={THEME.colors.primary} /> Mi Portal Institucional
                            </Link>
                        </>
                    )}

                    {/* Auth actions */}
                    <div style={{ 
                        padding: '16px 20px 40px 20px', 
                        display: 'flex', 
                        gap: '12px', 
                        borderTop: `2px solid ${THEME.colors.border}`,
                        backgroundColor: 'white'
                    }}>
                        {mounted && user ? (
                            <button
                                onClick={() => { signOut(); setMobileOpen(false); }}
                                style={{ flex: 1, minHeight: '44px', padding: '10px 14px', border: '1px solid #fee2e2', backgroundColor: '#fff1f1', color: '#ef4444', borderRadius: THEME.radius.md, fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                            >
                                <LogOut size={16} /> {t.navSignOut}
                            </button>
                        ) : (
                            <>
                                <Link href="/login" style={{ flex: 1 }} onClick={() => setMobileOpen(false)}>
                                    <button style={{ width: '100%', minHeight: '44px', padding: '10px 14px', border: `1px solid ${THEME.colors.border}`, backgroundColor: 'white', color: THEME.colors.textMain, borderRadius: THEME.radius.md, fontWeight: '600', cursor: 'pointer' }}>{t.navLogin}</button>
                                </Link>
                                <Link href="/register" style={{ flex: 1 }} onClick={() => setMobileOpen(false)}>
                                    <button style={{ width: '100%', minHeight: '44px', padding: '10px 14px', border: 'none', backgroundColor: THEME.colors.primary, color: 'white', borderRadius: THEME.radius.md, fontWeight: '700', cursor: 'pointer' }}>{t.navRegister}</button>
                                </Link>
                            </>
                        )}
                    </div>
                </div>
        </header>
    );
}
