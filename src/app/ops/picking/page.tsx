'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Calendar, CheckCircle2, Layers, Monitor, RefreshCw, Users } from 'lucide-react';
import { useAuth } from '@/lib/authContext';
import { ALL_CANONICAL_CELLS, TEAM_COLOR_PALETTE } from '@/lib/ops/pickingBoardEngine';
import { normalizeOperationalCell } from '@/lib/ops/operationalCells';
import OpsMobileHudBar from '@/components/ops/OpsMobileHudBar';
import OpsMenuSheet, { type OpsMenuAction } from '@/components/ops/OpsMenuSheet';
import OpsAndonStrip from '@/components/ops/OpsAndonStrip';
import { useOpsAndonAlerts } from '@/hooks/useOpsAndonAlerts';
import {
    usePickingCockpitData,
    type CockpitItem,
    type CockpitTeamFilter,
    type CockpitTrayKey,
} from '@/hooks/usePickingCockpitData';
import PickingTrayList from './components/PickingTrayList';
import PickingConfirmPanel from './components/PickingConfirmPanel';
import PickingAdjustDrawer from './components/PickingAdjustDrawer';
import TruckRiskStrip from './components/TruckRiskStrip';

const TEAM_STORAGE_KEY = 'picking_cockpit_team_v1';

export default function PickingCockpitPage() {
    const router = useRouter();
    const { profile } = useAuth();

    const [selectedTeam, setSelectedTeam] = useState<CockpitTeamFilter>('TODOS');
    const [selectedCell, setSelectedCell] = useState<string>('TODAS');
    const [activeTray, setActiveTray] = useState<CockpitTrayKey>('ready');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
    const [drawerItem, setDrawerItem] = useState<CockpitItem | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);

    useEffect(() => {
        try {
            const saved = window.localStorage.getItem(TEAM_STORAGE_KEY) as CockpitTeamFilter | null;
            if (saved) setSelectedTeam(saved);
        } catch {
            // ignore storage errors
        }
    }, []);

    const handleSelectTeam = (team: CockpitTeamFilter) => {
        setSelectedTeam(team);
        setSelectedCell('TODAS');
        try {
            window.localStorage.setItem(TEAM_STORAGE_KEY, team);
        } catch {
            // ignore storage errors
        }
    };

    const {
        targetOpDate,
        setTargetOpDate,
        loading,
        savingId,
        visibleItems,
        colorTeams,
        truckOrder,
        unassignedCells,
        isCellAllowed,
        truckRiskReport,
        relayRecommendations,
        toasts,
        loadData,
        confirmPickItem,
    } = usePickingCockpitData({
        userCustomPermissions: profile?.custom_permissions || [],
        userRole: String(profile?.role || '').toLowerCase(),
        selectedCell,
        selectedTeam,
    });

    const allowedTeams = useMemo(() => {
        return colorTeams.filter((t) => {
            const teamCells = [...t.primaryCells, ...t.supportCells];
            return teamCells.some((c) => isCellAllowed(normalizeOperationalCell(c)));
        });
    }, [colorTeams, isCellAllowed]);

    const allowedUnassignedCells = useMemo(() => {
        return unassignedCells.filter((c) => isCellAllowed(normalizeOperationalCell(c)));
    }, [unassignedCells, isCellAllowed]);

    useEffect(() => {
        if (colorTeams.length === 0 || selectedTeam === 'TODOS') return;
        if (selectedTeam === 'SIN_EQUIPO') {
            if (allowedUnassignedCells.length === 0) handleSelectTeam('TODOS');
            return;
        }
        const match = allowedTeams.find((t) => t.colorKey === selectedTeam);
        if (!match || match.status === 'IDLE') {
            handleSelectTeam('TODOS');
        }
    }, [colorTeams, allowedTeams, allowedUnassignedCells, selectedTeam]);

    const {
        alerts: andonAlerts,
        urgentSeverityByProduct,
        resolveOrSnooze: resolveOrSnoozeAndon,
        triggerManualAndon,
    } = useOpsAndonAlerts('picking', targetOpDate);

    const trayCounts = useMemo(() => {
        let ready = 0;
        let missing = 0;
        let completed = 0;
        for (const it of visibleItems) {
            if (it.tray === 'ready') ready++;
            else if (it.tray === 'missing') missing++;
            else completed++;
        }
        return { ready, missing, completed };
    }, [visibleItems]);

    const filteredItems = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return visibleItems.filter((it) => {
            if (it.tray !== activeTray) return false;
            if (!q) return true;
            return (
                it.productName.toLowerCase().includes(q) ||
                String(it.accountingId || '').includes(q) ||
                it.branchName.toLowerCase().includes(q) ||
                it.spaceLabel.toLowerCase().includes(q) ||
                it.truckKey.toLowerCase().includes(q)
            );
        });
    }, [visibleItems, activeTray, searchQuery]);

    const selectedItem = useMemo(() => {
        if (filteredItems.length === 0) return null;
        return filteredItems.find((i) => i.id === selectedItemId) || filteredItems[0];
    }, [filteredItems, selectedItemId]);

    const totalCount = visibleItems.length;
    const completedCount = trayCounts.completed;

    const menuActions: OpsMenuAction[] = [
        {
            id: 'refresh',
            label: 'Actualizar cola en vivo',
            sublabel: `Fecha operativa ${targetOpDate}`,
            icon: <RefreshCw size={18} />,
            onClick: () => {
                setMenuOpen(false);
                loadData();
            },
        },
        {
            id: 'tv-board',
            label: 'Abrir Tablero TV (FIDS)',
            sublabel: 'Monitoreo de planta en vivo',
            icon: <Monitor size={18} />,
            onClick: () => {
                setMenuOpen(false);
                router.push('/ops/picking/dashboard');
            },
        },
    ];

    const handleOneTapConfirm = async (item: CockpitItem) => {
        return confirmPickItem({
            item,
            pickedQuantity: item.quantity,
            qualityStatus: 'green',
        });
    };

    return (
        <div
            style={{
                minHeight: '100vh',
                backgroundColor: 'var(--ops-bg)',
                color: 'var(--ops-text)',
                paddingBottom: '2rem',
            }}
        >
            <style>{`
                .picking-cockpit-grid {
                    display: grid;
                    grid-template-columns: 1fr;
                    gap: 1rem;
                }
                @media (min-width: 768px) {
                    .picking-cockpit-grid {
                        grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
                        align-items: start;
                    }
                    .picking-cockpit-sticky-panel {
                        position: sticky;
                        top: 4.5rem;
                    }
                }
            `}</style>

            <OpsMobileHudBar
                primaryLabel={
                    selectedTeam === 'TODOS'
                        ? (selectedCell === 'TODAS' ? 'COCKPIT' : selectedCell.replace('ALISTAMIENTO ', ''))
                        : selectedTeam === 'SIN_EQUIPO'
                          ? 'SIN EQUIPO'
                          : (allowedTeams.find((t) => t.colorKey === selectedTeam)?.label || 'EQUIPO').toUpperCase()
                }
                primaryValue={`${trayCounts.ready} listos`}
                primaryAccent={trayCounts.missing > 0 ? 'amber' : 'green'}
                secondaryTelemetry={`${trayCounts.missing} sin stock`}
                completed={completedCount}
                total={totalCount}
                onOpenMenu={() => setMenuOpen(true)}
                menuBadgeCount={trayCounts.missing}
                rightAction={
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <Calendar size={14} style={{ color: 'var(--ops-text-muted)' }} />
                        <input
                            type="date"
                            value={targetOpDate}
                            onChange={(e) => {
                                if (e.target.value) setTargetOpDate(e.target.value);
                            }}
                            style={{
                                minHeight: '36px',
                                borderRadius: '8px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-surface)',
                                color: 'var(--ops-text)',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                padding: '0 0.4rem',
                            }}
                        />
                    </div>
                }
            />

            <main style={{ maxWidth: '1320px', margin: '0 auto', padding: '0.9rem 1rem' }}>
                {loading && visibleItems.length === 0 ? (
                    <div
                        style={{
                            borderRadius: '16px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-surface)',
                            padding: '2.5rem',
                            textAlign: 'center',
                            fontWeight: 700,
                            color: 'var(--ops-text-muted)',
                        }}
                    >
                        Cargando órdenes de alistamiento ({targetOpDate})...
                    </div>
                ) : (
                    <>
                        {/* Barra de Equipos (espejo de datos del Tablero Aeropuerto) */}
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '0.45rem',
                                paddingBottom: '0.65rem',
                                marginBottom: '0.35rem',
                            }}
                        >
                            <button
                                type="button"
                                onClick={() => handleSelectTeam('TODOS')}
                                style={{
                                    minHeight: '42px',
                                    padding: '0.35rem 0.85rem',
                                    borderRadius: '999px',
                                    border: selectedTeam === 'TODOS' ? '2px solid var(--ops-accent, #10B981)' : '1px solid var(--ops-border)',
                                    backgroundColor: selectedTeam === 'TODOS' ? 'rgba(16,185,129,0.16)' : 'var(--ops-surface)',
                                    color: 'var(--ops-text)',
                                    fontSize: '0.8rem',
                                    fontWeight: 900,
                                    whiteSpace: 'nowrap',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.4rem',
                                }}
                            >
                                <Users size={14} /> Todos
                            </button>
                            {allowedTeams.map((team) => {
                                const pal = TEAM_COLOR_PALETTE[team.colorKey];
                                const isActive = selectedTeam === team.colorKey;
                                return (
                                    <button
                                        key={team.colorKey}
                                        type="button"
                                        onClick={() => handleSelectTeam(team.colorKey)}
                                        style={{
                                            minHeight: '42px',
                                            padding: '0.35rem 0.85rem',
                                            borderRadius: '999px',
                                            border: isActive ? `2px solid ${pal.accent}` : '1px solid var(--ops-border)',
                                            backgroundColor: isActive ? pal.softBg : 'var(--ops-surface)',
                                            color: isActive ? pal.badgeText : 'var(--ops-text)',
                                            fontSize: '0.8rem',
                                            fontWeight: 900,
                                            whiteSpace: 'nowrap',
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '0.45rem',
                                            fontVariantNumeric: 'tabular-nums',
                                        }}
                                    >
                                        <span
                                            style={{
                                                width: '9px',
                                                height: '9px',
                                                borderRadius: '999px',
                                                backgroundColor: pal.accent,
                                                flexShrink: 0,
                                            }}
                                        />
                                        <span>{team.label}</span>
                                        <span
                                            style={{
                                                padding: '0.1rem 0.42rem',
                                                borderRadius: '999px',
                                                backgroundColor: isActive ? pal.accent : 'var(--ops-bg)',
                                                color: isActive ? '#0F172A' : 'var(--ops-text-muted)',
                                                fontSize: '0.72rem',
                                                fontWeight: 900,
                                            }}
                                        >
                                            {team.percent}%
                                        </span>
                                    </button>
                                );
                            })}
                            {allowedUnassignedCells.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => handleSelectTeam('SIN_EQUIPO')}
                                    style={{
                                        minHeight: '42px',
                                        padding: '0.35rem 0.85rem',
                                        borderRadius: '999px',
                                        border: selectedTeam === 'SIN_EQUIPO' ? '2px solid #F59E0B' : '1px solid var(--ops-border)',
                                        backgroundColor: selectedTeam === 'SIN_EQUIPO' ? 'rgba(245,158,11,0.16)' : 'var(--ops-surface)',
                                        color: 'var(--ops-text)',
                                        fontSize: '0.8rem',
                                        fontWeight: 900,
                                        whiteSpace: 'nowrap',
                                        cursor: 'pointer',
                                    }}
                                >
                                    Sin Equipo ({allowedUnassignedCells.length})
                                </button>
                            )}
                        </div>
                        <OpsAndonStrip
                            alerts={andonAlerts}
                            onResolveOrSnooze={resolveOrSnoozeAndon}
                            compact
                        />
                        <TruckRiskStrip
                            report={truckRiskReport}
                            onTriggerManualAndon={triggerManualAndon}
                        />
                        <div
                            className="picking-cockpit-grid"
                            style={{
                                gap: '0.85rem',
                            }}
                        >
                        <PickingTrayList
                            activeTray={activeTray}
                            onSelectTray={setActiveTray}
                            searchQuery={searchQuery}
                            onSearchChange={setSearchQuery}
                            counts={trayCounts}
                            items={filteredItems}
                            truckOrder={truckOrder}
                            selectedItemId={selectedItem?.id || null}
                            onSelectItem={(it) => setSelectedItemId(it.id)}
                            relayRecommendations={relayRecommendations}
                            urgentSeverityByProduct={urgentSeverityByProduct}
                        />

                        <div className="picking-cockpit-sticky-panel">
                            <PickingConfirmPanel
                                item={selectedItem}
                                saving={Boolean(selectedItem && savingId === selectedItem.id)}
                                onOneTapConfirm={handleOneTapConfirm}
                                onOpenAdjustDrawer={(it) => setDrawerItem(it)}
                            />
                        </div>
                    </div>
                    </>
                )}
            </main>

            <PickingAdjustDrawer
                item={drawerItem}
                saving={Boolean(drawerItem && savingId === drawerItem.id)}
                onClose={() => setDrawerItem(null)}
                onConfirm={confirmPickItem}
            />

            <OpsMenuSheet
                isOpen={menuOpen}
                title="Cockpit de Alistamiento"
                onClose={() => setMenuOpen(false)}
                topSlot={
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', fontWeight: 800, color: 'var(--ops-text-muted)' }}>
                            <Layers size={15} />
                            <span>Célula Operativa</span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                            {['TODAS', ...ALL_CANONICAL_CELLS].map((cell) => {
                                const active = selectedCell === cell;
                                return (
                                    <button
                                        key={cell}
                                        type="button"
                                        onClick={() => {
                                            setSelectedCell(cell);
                                            setMenuOpen(false);
                                        }}
                                        style={{
                                            minHeight: '38px',
                                            padding: '0.3rem 0.65rem',
                                            borderRadius: '10px',
                                            border: active ? '2px solid var(--ops-accent, #10B981)' : '1px solid var(--ops-border)',
                                            backgroundColor: active ? 'var(--ops-card-pending-bg)' : 'var(--ops-bg)',
                                            color: 'var(--ops-text)',
                                            fontSize: '0.75rem',
                                            fontWeight: 800,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {cell === 'TODAS' ? 'TODAS' : cell.replace('ALISTAMIENTO ', '')}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                }
                actions={menuActions}
            />

            {/* Toasts no bloqueantes */}
            <div
                style={{
                    position: 'fixed',
                    bottom: '1rem',
                    right: '1rem',
                    zIndex: 1200,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.5rem',
                    maxWidth: '360px',
                }}
            >
                {toasts.map((t) => (
                    <div
                        key={t.id}
                        style={{
                            padding: '0.75rem 1rem',
                            borderRadius: '12px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-hud-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.84rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                        }}
                    >
                        <CheckCircle2
                            size={16}
                            style={{
                                flexShrink: 0,
                                color:
                                    t.tone === 'error'
                                        ? 'var(--ops-danger, #EF4444)'
                                        : t.tone === 'warning'
                                          ? 'var(--ops-warning, #F59E0B)'
                                          : 'var(--ops-success, #10B981)',
                            }}
                        />
                        <span>{t.message}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
