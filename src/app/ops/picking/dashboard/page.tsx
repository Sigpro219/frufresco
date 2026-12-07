'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
    Activity,
    ArrowLeft,
    CheckCircle2,
    Eye,
    EyeOff,
    Filter,
    LayoutGrid,
    Moon,
    Palette,
    Sun,
    Tv,
} from 'lucide-react';
import { useAuth, checkUserPermission } from '@/lib/authContext';
import { getOpsThemeVars } from '@/app/ops/layout';
import { usePickingBoardData } from '@/hooks/usePickingBoardData';
import { isBogotaNightShift, PickingCellTeamConfig, TeamColorKey } from '@/lib/ops/pickingBoardEngine';
import { BogotaClock } from './components/BogotaClock';
import { PickingFidsView } from './components/PickingFidsView';
import { PickingKpisView } from './components/PickingKpisView';
import { TeamConfigModal } from './components/TeamConfigModal';

type ThemePreference = 'auto' | 'dark' | 'light';

function PickingDashboardInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { profile } = useAuth();

    const viewParam = searchParams.get('view') === 'kpis' ? 'kpis' : 'fids';
    const isKiosk = searchParams.get('kiosk') === '1';
    const explicitDate = searchParams.get('date');

    const {
        loading,
        isConnected,
        savingTeamConfig,
        teamConfig,
        systemRoles,
        snapshot,
        saveTeamConfig,
        confirmRelaySupport,
        clearRelaySupport,
    } = usePickingBoardData(explicitDate);

    const [showCompleted, setShowCompleted] = useState(false);
    const [showTeamModal, setShowTeamModal] = useState(false);
    const [themeMode, setThemeMode] = useState<ThemePreference>('dark');
    const [isBoardDark, setIsBoardDark] = useState(true);
    const [toastMsg, setToastMsg] = useState<string | null>(null);

    // Filtro de células con flag explícito para "Ninguna" (resuelve bug anterior)
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
    const [noneSelected, setNoneSelected] = useState(false);
    const popoverRef = useRef<HTMLDivElement>(null);

    const canEditTeams = useMemo(() => {
        if (!profile) return false;
        return (
            checkUserPermission(profile, 'ops.picking.dashboard', systemRoles) ||
            checkUserPermission(profile, 'ops.picking', systemRoles) ||
            checkUserPermission(profile, 'admin.orders', systemRoles)
        );
    }, [profile, systemRoles]);

    // Cargar preferencias locales
    useEffect(() => {
        try {
            const savedCats = localStorage.getItem('picking_dashboard_selected_categories');
            if (savedCats !== null) {
                const parsed = JSON.parse(savedCats);
                if (Array.isArray(parsed)) {
                    setSelectedCategories(parsed);
                    setNoneSelected(parsed.length === 0 && localStorage.getItem('picking_dashboard_none_selected') === '1');
                }
            }
            const savedTheme = localStorage.getItem('picking_dashboard_theme_mode') as ThemePreference | null;
            if (savedTheme === 'auto' || savedTheme === 'dark' || savedTheme === 'light') {
                setThemeMode(savedTheme);
            }
        } catch {
            // ignore
        }
    }, []);

    // Tema aislado del tablero TV (Dark-First, sin alterar ops_theme global)
    useEffect(() => {
        const computeDark = () => (themeMode === 'auto' ? isBogotaNightShift() : themeMode === 'dark');
        setIsBoardDark(computeDark());
        if (themeMode !== 'auto') return;
        const timer = setInterval(() => setIsBoardDark(computeDark()), 60000);
        return () => clearInterval(timer);
    }, [themeMode]);

    // Click fuera del popover de células
    useEffect(() => {
        const onDocMouseDown = (ev: MouseEvent) => {
            if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
                setIsDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', onDocMouseDown);
        return () => document.removeEventListener('mousedown', onDocMouseDown);
    }, []);

    const showToast = (msg: string) => {
        setToastMsg(msg);
        setTimeout(() => {
            setToastMsg((curr) => (curr === msg ? null : curr));
        }, 4000);
    };

    const cycleTheme = () => {
        const next: ThemePreference = themeMode === 'auto' ? 'dark' : themeMode === 'dark' ? 'light' : 'auto';
        setThemeMode(next);
        try {
            localStorage.setItem('picking_dashboard_theme_mode', next);
        } catch {
            // ignore
        }
    };

    const switchView = (nextView: 'fids' | 'kpis') => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('view', nextView);
        router.replace(`/ops/picking/dashboard?${params.toString()}`);
    };

    const handleCategoryToggle = (cellName: string) => {
        setNoneSelected(false);
        localStorage.removeItem('picking_dashboard_none_selected');
        setSelectedCategories((prev) => {
            const next = prev.includes(cellName) ? prev.filter((c) => c !== cellName) : [...prev, cellName];
            localStorage.setItem('picking_dashboard_selected_categories', JSON.stringify(next));
            return next;
        });
    };

    const handleSelectAllCategories = () => {
        setNoneSelected(false);
        setSelectedCategories([]);
        localStorage.removeItem('picking_dashboard_selected_categories');
        localStorage.removeItem('picking_dashboard_none_selected');
    };

    const handleSelectNoneCategories = () => {
        setNoneSelected(true);
        setSelectedCategories([]);
        localStorage.setItem('picking_dashboard_selected_categories', JSON.stringify([]));
        localStorage.setItem('picking_dashboard_none_selected', '1');
    };

    const handleSaveTeams = async (nextConfig: PickingCellTeamConfig) => {
        const res = await saveTeamConfig(nextConfig);
        if (res.ok) {
            setShowTeamModal(false);
            showToast('Equipos por color sincronizados en vivo.');
        } else {
            showToast(`No se pudo guardar: ${res.error || 'revisa permisos'}`);
        }
    };

    const handleConfirmRelay = async (colorKey: TeamColorKey, cellName: string) => {
        const res = await confirmRelaySupport(colorKey, cellName);
        if (res.ok) showToast(`Apoyo confirmado hacia ${cellName.replace('ALISTAMIENTO ', '')}`);
        else showToast(`Error asignando apoyo: ${res.error}`);
    };

    const handleClearRelay = async (colorKey: TeamColorKey, cellName: string) => {
        const res = await clearRelaySupport(colorKey, cellName);
        if (res.ok) showToast(`Apoyo finalizado en ${cellName.replace('ALISTAMIENTO ', '')}`);
    };

    const localThemeVars = useMemo(() => getOpsThemeVars(isBoardDark), [isBoardDark]);

    if (loading) {
        return (
            <div
                style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'var(--ops-bg)',
                    color: 'var(--ops-text)',
                    fontSize: '1.35rem',
                    fontWeight: 900,
                    letterSpacing: '0.08em',
                    ...(localThemeVars as any),
                }}
            >
                CARGANDO TABLERO DE PICKING...
            </div>
        );
    }

    const { globalStats } = snapshot;

    return (
        <div
            style={{
                flex: 1,
                height: '100vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                backgroundColor: 'var(--ops-bg)',
                color: 'var(--ops-text)',
                ...(localThemeVars as any),
            }}
        >
            {/* BARRA SUPERIOR ÚNICA (52px) */}
            <header
                style={{
                    height: '52px',
                    flexShrink: 0,
                    backgroundColor: 'var(--ops-hud-bg)',
                    borderBottom: '1px solid var(--ops-border)',
                    padding: '0 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    zIndex: 60,
                }}
            >
                {/* IZQUIERDA: SALIDA DISCRETA + MARCA + EN VIVO */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {!isKiosk && (
                        <button
                            onClick={() => router.push('/ops')}
                            title="Volver al Portal /ops"
                            style={{
                                padding: '5px 8px',
                                borderRadius: '8px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-chip-bg)',
                                color: 'var(--ops-text-secondary)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '0.75rem',
                                fontWeight: 800,
                            }}
                        >
                            <ArrowLeft size={14} /> OPS
                        </button>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '1.05rem', fontWeight: 900, color: 'var(--ops-primary)' }}>
                            onFRU
                        </span>
                        <span style={{ color: 'var(--ops-border)' }}>|</span>
                        <span style={{ fontSize: '0.95rem', fontWeight: 900, letterSpacing: '0.04em' }}>
                            {viewParam === 'kpis' ? 'TORRE KPIs PICKING' : 'TABLERO FIDS PICKING'}
                        </span>
                    </div>
                    <div
                        style={{
                            padding: '3px 9px',
                            borderRadius: '999px',
                            backgroundColor: isConnected ? 'var(--ops-pill-done-bg)' : 'var(--ops-card-danger-bg)',
                            border: `1px solid ${
                                isConnected ? 'var(--ops-primary)' : 'var(--ops-card-danger-border)'
                            }`,
                            color: isConnected ? 'var(--ops-pill-done-text)' : 'var(--ops-badge-danger-text)',
                            fontSize: '0.72rem',
                            fontWeight: 900,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                        }}
                    >
                        <span
                            style={{
                                width: '7px',
                                height: '7px',
                                borderRadius: '50%',
                                backgroundColor: isConnected ? 'var(--ops-primary)' : '#EF4444',
                            }}
                        />
                        {isConnected ? 'EN VIVO' : 'RECONECTANDO'}
                    </div>
                </div>

                {/* CENTRO: PROGRESO GLOBAL */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div
                        style={{
                            width: '150px',
                            height: '10px',
                            backgroundColor: 'var(--ops-progress-track)',
                            borderRadius: '999px',
                            overflow: 'hidden',
                            display: 'flex',
                        }}
                    >
                        <div
                            style={{
                                width: `${globalStats.percentComplete}%`,
                                backgroundColor: 'var(--ops-primary)',
                                height: '100%',
                                transition: 'width 0.35s ease',
                            }}
                        />
                        <div
                            style={{
                                width: `${globalStats.percentPartial}%`,
                                backgroundColor: '#F59E0B',
                                height: '100%',
                                transition: 'width 0.35s ease',
                            }}
                        />
                    </div>
                    <span
                        style={{
                            fontSize: '1.25rem',
                            fontWeight: 900,
                            fontVariantNumeric: 'tabular-nums',
                            color:
                                globalStats.globalPercent === 100
                                    ? 'var(--ops-text-stock)'
                                    : 'var(--ops-pill-partial-text)',
                        }}
                    >
                        {globalStats.globalPercent}%
                    </span>
                </div>

                {/* DERECHA: RELOJ AISLADO + SWITCH FIDS/KPIs + FILTROS + EQUIPOS + TEMA */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <BogotaClock />

                    {/* SELECTOR DE VISTA TV 1 / TV 2 */}
                    <div
                        style={{
                            display: 'inline-flex',
                            padding: '2px',
                            borderRadius: '8px',
                            backgroundColor: 'var(--ops-chip-bg)',
                            border: '1px solid var(--ops-border)',
                        }}
                    >
                        <button
                            onClick={() => switchView('fids')}
                            style={{
                                padding: '4px 10px',
                                borderRadius: '6px',
                                border: 'none',
                                backgroundColor: viewParam === 'fids' ? 'var(--ops-primary)' : 'transparent',
                                color: viewParam === 'fids' ? '#FFFFFF' : 'var(--ops-text-secondary)',
                                fontSize: '0.75rem',
                                fontWeight: 900,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                            }}
                        >
                            <Tv size={13} /> FIDS
                        </button>
                        <button
                            onClick={() => switchView('kpis')}
                            style={{
                                padding: '4px 10px',
                                borderRadius: '6px',
                                border: 'none',
                                backgroundColor: viewParam === 'kpis' ? 'var(--ops-primary)' : 'transparent',
                                color: viewParam === 'kpis' ? '#FFFFFF' : 'var(--ops-text-secondary)',
                                fontSize: '0.75rem',
                                fontWeight: 900,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                            }}
                        >
                            <Activity size={13} /> KPIs
                        </button>
                    </div>

                    {/* FILTRO CÉLULAS Y MOSTRAR COMPLETADOS (SOLO FIDS) */}
                    {viewParam === 'fids' && (
                        <>
                            <button
                                onClick={() => setShowCompleted((s) => !s)}
                                title="Mostrar u ocultar pedidos/productos al 100%"
                                style={{
                                    padding: '5px 9px',
                                    borderRadius: '8px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: showCompleted ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
                                    color: showCompleted ? 'var(--ops-pill-done-text)' : 'var(--ops-text-secondary)',
                                    fontSize: '0.74rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                }}
                            >
                                {showCompleted ? <Eye size={13} /> : <EyeOff size={13} />}
                                {showCompleted ? '100% Visibles' : 'Solo Pendientes'}
                            </button>

                            <div style={{ position: 'relative' }} ref={popoverRef}>
                                <button
                                    onClick={() => setIsDropdownOpen((o) => !o)}
                                    style={{
                                        padding: '5px 9px',
                                        borderRadius: '8px',
                                        border: '1px solid var(--ops-border)',
                                        backgroundColor: isDropdownOpen ? 'var(--ops-primary)' : 'var(--ops-chip-bg)',
                                        color: isDropdownOpen ? '#FFFFFF' : 'var(--ops-text)',
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                    }}
                                >
                                    <Filter size={13} />
                                    {noneSelected
                                        ? 'Células: 0'
                                        : selectedCategories.length === 0
                                          ? 'Células: Todas'
                                          : `Células: ${selectedCategories.length}`}
                                </button>

                                {isDropdownOpen && (
                                    <div
                                        style={{
                                            position: 'absolute',
                                            top: '100%',
                                            right: 0,
                                            marginTop: '6px',
                                            width: '290px',
                                            maxHeight: '420px',
                                            overflowY: 'auto',
                                            backgroundColor: 'var(--ops-surface)',
                                            border: '1px solid var(--ops-border)',
                                            borderRadius: '12px',
                                            padding: '10px',
                                            zIndex: 120,
                                            boxShadow: '0 12px 30px rgba(0,0,0,0.4)',
                                        }}
                                    >
                                        <div
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                paddingBottom: '8px',
                                                marginBottom: '8px',
                                                borderBottom: '1px solid var(--ops-border)',
                                            }}
                                        >
                                            <button
                                                onClick={handleSelectAllCategories}
                                                style={{
                                                    background: 'transparent',
                                                    border: 'none',
                                                    color: 'var(--ops-text-stock)',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 900,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                Todas (Reset)
                                            </button>
                                            <button
                                                onClick={handleSelectNoneCategories}
                                                style={{
                                                    background: 'transparent',
                                                    border: 'none',
                                                    color: 'var(--ops-badge-danger-text)',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 900,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                Ninguna
                                            </button>
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            {snapshot.cells.map((cell) => {
                                                const checked =
                                                    !noneSelected &&
                                                    (selectedCategories.length === 0 ||
                                                        selectedCategories.includes(cell.cellName));
                                                return (
                                                    <label
                                                        key={cell.cellName}
                                                        style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '8px',
                                                            padding: '5px 6px',
                                                            borderRadius: '6px',
                                                            cursor: 'pointer',
                                                            fontSize: '0.76rem',
                                                            fontWeight: 700,
                                                            color: checked
                                                                ? 'var(--ops-text)'
                                                                : 'var(--ops-text-muted)',
                                                        }}
                                                    >
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => handleCategoryToggle(cell.cellName)}
                                                                style={{ accentColor: 'var(--ops-primary)' }}
                                                            />
                                                            {cell.cellName.replace('ALISTAMIENTO ', '')}
                                                        </span>
                                                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                                                            {cell.percent}%
                                                        </span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {/* BOTÓN CONFIGURAR EQUIPOS POR COLOR (OCULTO EN KIOSK) */}
                    {!isKiosk && canEditTeams && (
                        <button
                            onClick={() => setShowTeamModal(true)}
                            style={{
                                padding: '5px 9px',
                                borderRadius: '8px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-chip-bg)',
                                color: 'var(--ops-text)',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                            }}
                        >
                            <Palette size={13} style={{ color: 'var(--ops-primary)' }} /> Equipos
                        </button>
                    )}

                    {/* TOGGLE TEMA AUTO / NOCHE / DÍA */}
                    <button
                        onClick={cycleTheme}
                        title="Cambiar modo de color (Auto Bogotá / Noche / Día)"
                        style={{
                            padding: '5px 9px',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                        }}
                    >
                        {themeMode === 'auto' ? (
                            <LayoutGrid size={13} style={{ color: 'var(--ops-primary)' }} />
                        ) : themeMode === 'dark' ? (
                            <Moon size={13} style={{ color: '#F59E0B' }} />
                        ) : (
                            <Sun size={13} style={{ color: '#D97706' }} />
                        )}
                        {themeMode === 'auto' ? 'Auto' : themeMode === 'dark' ? 'Noche' : 'Día'}
                    </button>
                </div>
            </header>

            {/* CONTENIDO DUAL-SCREEN */}
            {viewParam === 'kpis' ? (
                <PickingKpisView
                    snapshot={snapshot}
                    isKiosk={isKiosk}
                    canEditTeams={canEditTeams}
                    savingTeamConfig={savingTeamConfig}
                    onConfirmRelay={handleConfirmRelay}
                    onClearRelay={handleClearRelay}
                />
            ) : (
                <PickingFidsView
                    snapshot={snapshot}
                    selectedCategories={selectedCategories}
                    noneSelected={noneSelected}
                    showCompleted={showCompleted}
                    onSelectCellInfo={showToast}
                    onResetCategories={handleSelectAllCategories}
                />
            )}

            {/* TOAST NO BLOQUEANTE (CERO window.alert) */}
            {toastMsg && (
                <div
                    style={{
                        position: 'fixed',
                        bottom: '54px',
                        right: '18px',
                        padding: '10px 14px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--ops-hud-bg)',
                        border: '1px solid var(--ops-primary)',
                        color: 'var(--ops-text)',
                        fontSize: '0.84rem',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        zIndex: 900,
                        boxShadow: '0 10px 25px rgba(0,0,0,0.4)',
                    }}
                >
                    <CheckCircle2 size={16} style={{ color: 'var(--ops-primary)' }} />
                    <span>{toastMsg}</span>
                </div>
            )}

            {showTeamModal && (
                <TeamConfigModal
                    config={teamConfig}
                    saving={savingTeamConfig}
                    onClose={() => setShowTeamModal(false)}
                    onSave={handleSaveTeams}
                />
            )}
        </div>
    );
}

export default function PickingDashboardPage() {
    return (
        <Suspense
            fallback={
                <div
                    style={{
                        height: '100vh',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: 'var(--ops-bg)',
                        color: 'var(--ops-text)',
                        fontWeight: 900,
                    }}
                >
                    INICIALIZANDO...
                </div>
            }
        >
            <PickingDashboardInner />
        </Suspense>
    );
}
