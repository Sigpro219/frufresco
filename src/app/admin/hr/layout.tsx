'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/lib/authContext';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';

export default function HrModuleLayout({ children }: { children: React.ReactNode }) {
    const { user, profile, loading } = useAuth();
    const [rolesConfig, setRolesConfig] = useState<RoleConfigLike[]>([]);
    const [rolesLoaded, setRolesLoaded] = useState(false);

    useEffect(() => {
        let mounted = true;
        if (!user?.id) {
            setRolesLoaded(true);
            return;
        }
        supabase
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle()
            .then(({ data }) => {
                if (!mounted) return;
                if (data?.value) {
                    try {
                        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
                        if (Array.isArray(parsed)) setRolesConfig(parsed as RoleConfigLike[]);
                    } catch {
                        // ignore malformed system_roles
                    }
                }
                setRolesLoaded(true);
            });
        return () => {
            mounted = false;
        };
    }, [user?.id]);

    if (!loading && !user) {
        return (
            <main style={{ minHeight: '75vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC', padding: '1.5rem' }}>
                <div style={{ textAlign: 'center', padding: '2rem', backgroundColor: '#FFFFFF', borderRadius: '16px', border: '1px solid #E2E8F0', maxWidth: '420px' }}>
                    <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0F172A', marginBottom: '0.5rem' }}>Sesión requerida</h2>
                    <p style={{ fontSize: '0.86rem', color: '#475569', marginBottom: '1.25rem' }}>Inicia sesión para acceder al módulo de Talento Humano.</p>
                    <Link href="/login?redirect=/admin/hr" style={{ display: 'inline-block', padding: '9px 18px', borderRadius: '8px', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.85rem', textDecoration: 'none' }}>
                        Ir a Iniciar Sesión
                    </Link>
                </div>
            </main>
        );
    }

    if (loading || !profile || !rolesLoaded) {
        return (
            <main style={{ minHeight: '70vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
                    <AntigravityDotsSpinner size="md" color="primary" label="Validando permisos de Talento Humano" />
                    <span style={{ fontSize: '0.85rem', fontWeight: 600, color: THEME.colors.textSecondary }}>
                        Validando permisos de Talento Humano...
                    </span>
                </div>
            </main>
        );
    }

    const normRole = String(profile.role || '').trim().toLowerCase();
    const hasHrAccess =
        normRole === 'admin' ||
        normRole === 'sys_admin' ||
        checkUserPermission(profile, 'admin.hr.manager', rolesConfig) ||
        checkUserPermission(profile, 'admin.hr.assistant', rolesConfig) ||
        checkUserPermission(profile, 'admin.hr.auditor', rolesConfig);

    if (!hasHrAccess) {
        return (
            <main style={{ minHeight: '75vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC', padding: '1.5rem' }}>
                <div style={{ textAlign: 'center', padding: '2.25rem', backgroundColor: '#FFFFFF', borderRadius: '16px', border: '1px solid #E2E8F0', maxWidth: '460px', boxShadow: '0 10px 25px rgba(15, 23, 42, 0.06)' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '56px', height: '56px', borderRadius: '50%', backgroundColor: '#FEE2E2', color: '#DC2626', marginBottom: '1rem' }}>
                        <ShieldAlert size={30} />
                    </div>
                    <h2 style={{ fontSize: '1.2rem', fontWeight: 800, color: '#0F172A', marginBottom: '0.5rem' }}>
                        Acceso Restringido — Talento Humano
                    </h2>
                    <p style={{ fontSize: '0.88rem', color: '#475569', lineHeight: 1.55, marginBottom: '1.5rem' }}>
                        Tu perfil no tiene asignado ninguno de los roles habilitados para este módulo (Jefe TH, Auxiliar TH o Revisor TH).
                    </p>
                    <Link
                        href="/admin/dashboard"
                        style={{ display: 'inline-block', padding: '9px 18px', borderRadius: '8px', backgroundColor: THEME.colors.primary, color: '#FFFFFF', fontWeight: 700, fontSize: '0.85rem', textDecoration: 'none' }}
                    >
                        Volver al Panel
                    </Link>
                </div>
            </main>
        );
    }

    return <>{children}</>;
}
