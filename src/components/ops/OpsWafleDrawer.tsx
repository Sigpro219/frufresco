'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Home, LayoutGrid, Moon, Sun, X } from 'lucide-react';

export interface OpsWafleItem {
    href: string;
    label: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number; style?: React.CSSProperties }>;
}

interface OpsWafleDrawerProps {
    open: boolean;
    onClose: () => void;
    items: OpsWafleItem[];
    pathname: string | null;
    isDarkMode: boolean;
    onToggleDarkMode: () => void;
}

export function OpsWafleDrawer({
    open,
    onClose,
    items,
    pathname,
    isDarkMode,
    onToggleDarkMode,
}: OpsWafleDrawerProps) {
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, onClose]);

    if (!open) return null;

    return (
        <div
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-label="Navegación de Módulos OPS"
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(2, 6, 23, 0.72)',
                backdropFilter: 'blur(4px)',
                WebkitBackdropFilter: 'blur(4px)',
                zIndex: 1100,
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
            }}
            className="ops-wafle-backdrop"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="ops-wafle-panel"
                style={{
                    width: '100%',
                    maxWidth: '560px',
                    maxHeight: '85vh',
                    backgroundColor: 'var(--ops-surface)',
                    borderTop: '1px solid var(--ops-border)',
                    borderLeft: '1px solid var(--ops-border)',
                    borderRight: '1px solid var(--ops-border)',
                    borderTopLeftRadius: '20px',
                    borderTopRightRadius: '20px',
                    padding: '16px',
                    paddingBottom: 'calc(18px + env(safe-area-inset-bottom, 0px))',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px',
                    boxShadow: '0 -16px 40px rgba(0, 0, 0, 0.45)',
                    overflowY: 'auto',
                }}
            >
                {/* Cabecera del Sheet */}
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        paddingBottom: '10px',
                        borderBottom: '1px solid var(--ops-border)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <LayoutGrid size={18} style={{ color: 'var(--ops-primary)' }} />
                        <span
                            style={{
                                fontSize: '0.95rem',
                                fontWeight: 900,
                                letterSpacing: '0.04em',
                                color: 'var(--ops-text)',
                            }}
                        >
                            MÓDULOS OPERATIVOS
                        </span>
                    </div>
                    <button
                        onClick={onClose}
                        aria-label="Cerrar menú"
                        style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '10px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text-secondary)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Grid 2-3 Columnas por RBAC */}
                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(136px, 1fr))',
                        gap: '10px',
                    }}
                >
                    {items.map((item) => {
                        const Icon = item.icon;
                        const isActive =
                            item.href === '/ops'
                                ? pathname === '/ops'
                                : Boolean(pathname?.startsWith(item.href));

                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                onClick={onClose}
                                style={{
                                    textDecoration: 'none',
                                    minHeight: '64px',
                                    padding: '10px 12px',
                                    borderRadius: '12px',
                                    backgroundColor: isActive ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
                                    border: `1.5px solid ${isActive ? 'var(--ops-primary)' : 'var(--ops-border)'}`,
                                    color: isActive ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '6px',
                                    textAlign: 'center',
                                }}
                            >
                                <Icon
                                    size={22}
                                    strokeWidth={isActive ? 2.4 : 1.9}
                                    style={{
                                        color: isActive ? 'var(--ops-primary)' : 'var(--ops-text-secondary)',
                                    }}
                                />
                                <span
                                    style={{
                                        fontSize: '0.78rem',
                                        fontWeight: isActive ? 900 : 800,
                                        letterSpacing: '0.03em',
                                    }}
                                >
                                    {item.label}
                                </span>
                            </Link>
                        );
                    })}
                </div>

                {/* Pie de Utilidades: Día/Noche + Volver al Sitio */}
                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '10px',
                        paddingTop: '10px',
                        borderTop: '1px solid var(--ops-border)',
                    }}
                >
                    <button
                        onClick={onToggleDarkMode}
                        style={{
                            minHeight: '48px',
                            borderRadius: '12px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.82rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                        }}
                    >
                        {isDarkMode ? (
                            <>
                                <Sun size={16} style={{ color: '#F59E0B' }} /> Modo Claro
                            </>
                        ) : (
                            <>
                                <Moon size={16} style={{ color: 'var(--ops-primary)' }} /> Modo Oscuro
                            </>
                        )}
                    </button>

                    <Link
                        href="/"
                        onClick={onClose}
                        style={{
                            minHeight: '48px',
                            borderRadius: '12px',
                            border: '1px solid var(--ops-primary)',
                            backgroundColor: 'var(--ops-pill-done-bg)',
                            color: 'var(--ops-pill-done-text)',
                            fontSize: '0.82rem',
                            fontWeight: 800,
                            textDecoration: 'none',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                        }}
                    >
                        <Home size={16} /> Volver al Sitio
                    </Link>
                </div>
            </div>

            <style>{`
                @media (min-width: 768px) {
                    .ops-wafle-backdrop {
                        align-items: center !important;
                        padding: 16px;
                    }
                    .ops-wafle-panel {
                        border-radius: 20px !important;
                        border: 1px solid var(--ops-border) !important;
                    }
                }
            `}</style>
        </div>
    );
}
