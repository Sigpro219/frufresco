'use client';

import { useEffect, useMemo, useState } from 'react';
import {
    AlertOctagon,
    AlertTriangle,
    ArrowRight,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    PackageX,
    Pause,
    Play,
    RefreshCw,
    Truck,
    Users,
} from 'lucide-react';
import {
    PickingBoardSnapshot,
    TEAM_COLOR_PALETTE,
    TeamColorKey,
} from '@/lib/ops/pickingBoardEngine';
import { DepartureCountdown } from './BogotaClock';

interface PickingKpisViewProps {
    snapshot: PickingBoardSnapshot;
    isKiosk: boolean;
    canEditTeams: boolean;
    savingTeamConfig: boolean;
    onConfirmRelay: (colorKey: TeamColorKey, cellName: string) => Promise<void>;
    onClearRelay: (colorKey: TeamColorKey, cellName: string) => Promise<void>;
}

const TRUCKS_PER_PAGE = 5;

export function PickingKpisView({
    snapshot,
    isKiosk,
    canEditTeams,
    savingTeamConfig,
    onConfirmRelay,
    onClearRelay,
}: PickingKpisViewProps) {
    const [truckPage, setTruckPage] = useState(0);
    const [autoRotatePaused, setAutoRotatePaused] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [manualTickReset, setManualTickReset] = useState(0);

    const activeTrucks = useMemo(
        () => snapshot.trucks.filter((t) => !t.isComplete),
        [snapshot.trucks]
    );
    const completedTrucksCount = snapshot.trucks.length - activeTrucks.length;
    const totalTruckPages = Math.max(1, Math.ceil(activeTrucks.length / TRUCKS_PER_PAGE));

    useEffect(() => {
        if (truckPage >= totalTruckPages) setTruckPage(0);
    }, [truckPage, totalTruckPages]);

    useEffect(() => {
        if (totalTruckPages <= 1 || autoRotatePaused || isHovered) return;
        const timer = setInterval(() => {
            setTruckPage((p) => (p + 1) % totalTruckPages);
        }, 14000);
        return () => clearInterval(timer);
    }, [totalTruckPages, autoRotatePaused, isHovered, manualTickReset]);

    const visibleTrucks = useMemo(() => {
        const start = truckPage * TRUCKS_PER_PAGE;
        return activeTrucks.slice(start, start + TRUCKS_PER_PAGE);
    }, [activeTrucks, truckPage]);

    const unassignedCells = useMemo(
        () => snapshot.cells.filter((c) => c.isUnassigned && !c.isComplete),
        [snapshot.cells]
    );

    const visibleTeams = useMemo(
        () => snapshot.colorTeams.filter((t) => t.activePrimaryCells.length > 0 || t.supportCells.length > 0),
        [snapshot.colorTeams]
    );

    return (
        <div
            style={{
                flex: 1,
                overflow: 'hidden',
                padding: '14px 16px 48px',
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr)',
                gap: '14px',
            }}
        >
            {/* BLOQUE 1 (IZQUIERDA): COLA DE CAMIONES EN DESPACHO */}
            <section
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                style={{
                    backgroundColor: 'var(--ops-surface)',
                    border: '1px solid var(--ops-border)',
                    borderRadius: '14px',
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginBottom: '10px',
                        flexShrink: 0,
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Truck size={22} style={{ color: 'var(--ops-primary)' }} />
                        <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                            COLA DE DESPACHO (POR HORA DE SALIDA)
                        </h2>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span
                            style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                backgroundColor: 'var(--ops-pill-done-bg)',
                                color: 'var(--ops-pill-done-text)',
                                fontSize: '0.8rem',
                                fontWeight: 900,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            Listos: {completedTrucksCount}/{snapshot.trucks.length}
                        </span>
                        {totalTruckPages > 1 && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <button
                                    type="button"
                                    onClick={() => setAutoRotatePaused((v) => !v)}
                                    title={autoRotatePaused ? 'Reanudar rotación automática (14s)' : 'Pausar rotación automática'}
                                    style={{
                                        minHeight: '36px',
                                        padding: '0 10px',
                                        borderRadius: '8px',
                                        border: '1px solid var(--ops-border)',
                                        backgroundColor: autoRotatePaused ? 'var(--ops-card-partial-bg)' : 'var(--ops-chip-bg)',
                                        color: autoRotatePaused ? 'var(--ops-badge-warn-text)' : 'var(--ops-text)',
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                    }}
                                >
                                    {autoRotatePaused ? <Play size={13} /> : <Pause size={13} />}
                                    <span>{autoRotatePaused ? 'Pausado' : 'Auto 14s'}</span>
                                </button>
                                <button
                                    type="button"
                                    aria-label="Página anterior de camiones"
                                    onClick={() => {
                                        setTruckPage((p) => (p - 1 + totalTruckPages) % totalTruckPages);
                                        setManualTickReset((n) => n + 1);
                                    }}
                                    style={{
                                        minWidth: '36px',
                                        minHeight: '36px',
                                        padding: '6px',
                                        borderRadius: '8px',
                                        border: '1px solid var(--ops-border)',
                                        backgroundColor: 'var(--ops-chip-bg)',
                                        color: 'var(--ops-text)',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <ChevronLeft size={16} />
                                </button>
                                <span style={{ fontSize: '0.82rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums', minWidth: '28px', textAlign: 'center' }}>
                                    {truckPage + 1}/{totalTruckPages}
                                </span>
                                <button
                                    type="button"
                                    aria-label="Página siguiente de camiones"
                                    onClick={() => {
                                        setTruckPage((p) => (p + 1) % totalTruckPages);
                                        setManualTickReset((n) => n + 1);
                                    }}
                                    style={{
                                        minWidth: '36px',
                                        minHeight: '36px',
                                        padding: '6px',
                                        borderRadius: '8px',
                                        border: '1px solid var(--ops-border)',
                                        backgroundColor: 'var(--ops-chip-bg)',
                                        color: 'var(--ops-text)',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <ChevronRight size={16} />
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '10px', overflow: 'hidden' }}>
                    {visibleTrucks.length === 0 ? (
                        <div
                            style={{
                                flex: 1,
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '10px',
                                color: 'var(--ops-text-stock)',
                            }}
                        >
                            <CheckCircle2 size={54} />
                            <span style={{ fontSize: '1.35rem', fontWeight: 900 }}>
                                TODOS LOS CAMIONES AL 100%
                            </span>
                        </div>
                    ) : (
                        visibleTrucks.map((truck, idx) => {
                            const isLead = truckPage === 0 && idx === 0;
                            const pendingSpots = truck.clients.filter((c) => !c.isComplete);
                            const borderColor = truck.hasRejection
                                ? 'var(--ops-card-danger-border)'
                                : isLead
                                  ? 'var(--ops-card-partial-border)'
                                  : 'var(--ops-card-pending-border)';
                            const bgColor = truck.hasRejection
                                ? 'var(--ops-card-danger-bg)'
                                : isLead
                                  ? 'var(--ops-card-partial-bg)'
                                  : 'var(--ops-card-pending-bg)';

                            return (
                                <div
                                    key={truck.truckKey}
                                    style={{
                                        backgroundColor: bgColor,
                                        border: `1px solid ${borderColor}`,
                                        borderLeft: `6px solid ${
                                            truck.hasRejection
                                                ? '#EF4444'
                                                : isLead
                                                  ? 'var(--ops-card-partial-accent)'
                                                  : 'var(--ops-card-pending-accent)'
                                        }`,
                                        borderRadius: '12px',
                                        padding: isLead ? '14px 16px' : '10px 14px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '8px',
                                    }}
                                >
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '10px',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                            {isLead && (
                                                <span
                                                    style={{
                                                        padding: '3px 8px',
                                                        borderRadius: '6px',
                                                        backgroundColor: 'var(--ops-card-partial-accent)',
                                                        color: '#FFFFFF',
                                                        fontSize: '0.72rem',
                                                        fontWeight: 900,
                                                    }}
                                                >
                                                    PRÓXIMO EN SALIR
                                                </span>
                                            )}
                                            <span
                                                style={{
                                                    fontSize: isLead ? '1.45rem' : '1.15rem',
                                                    fontWeight: 900,
                                                    color: 'var(--ops-text)',
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                }}
                                            >
                                                {truck.truckKey.toUpperCase()}
                                            </span>
                                            {truck.departureTime && (
                                                <span
                                                    style={{
                                                        fontSize: isLead ? '1.2rem' : '1rem',
                                                        fontWeight: 900,
                                                        fontVariantNumeric: 'tabular-nums',
                                                        color: 'var(--ops-text-demand)',
                                                    }}
                                                >
                                                    {truck.departureTime}
                                                </span>
                                            )}
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
                                            <DepartureCountdown departureMs={truck.departureMs} />
                                            <span
                                                style={{
                                                    fontSize: isLead ? '2rem' : '1.45rem',
                                                    fontWeight: 900,
                                                    fontVariantNumeric: 'tabular-nums',
                                                    color: 'var(--ops-text)',
                                                }}
                                            >
                                                {truck.percent}%
                                            </span>
                                        </div>
                                    </div>

                                    {/* BARRA DE PROGRESO */}
                                    <div
                                        style={{
                                            width: '100%',
                                            height: isLead ? '12px' : '8px',
                                            backgroundColor: 'var(--ops-progress-track)',
                                            borderRadius: '999px',
                                            overflow: 'hidden',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: `${truck.percent}%`,
                                                height: '100%',
                                                backgroundColor:
                                                    truck.percent >= 85
                                                        ? 'var(--ops-primary)'
                                                        : truck.hasRejection
                                                          ? '#EF4444'
                                                          : 'var(--ops-card-partial-accent)',
                                                transition: 'width 0.35s ease',
                                            }}
                                        />
                                    </div>

                                    {/* PUESTOS PENDIENTES */}
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '8px',
                                            flexWrap: 'wrap',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            <span
                                                style={{
                                                    fontSize: '0.78rem',
                                                    fontWeight: 800,
                                                    color: 'var(--ops-text-secondary)',
                                                }}
                                            >
                                                Puestos pendientes ({pendingSpots.length}):
                                            </span>
                                            {pendingSpots.slice(0, isLead ? 10 : 7).map((spot) => (
                                                <span
                                                    key={spot.id}
                                                    style={{
                                                        padding: '2px 7px',
                                                        borderRadius: '6px',
                                                        backgroundColor: spot.hasRejection
                                                            ? 'var(--ops-card-danger-bg)'
                                                            : 'var(--ops-chip-bg)',
                                                        border: `1px solid ${
                                                            spot.hasRejection
                                                                ? 'var(--ops-card-danger-border)'
                                                                : 'var(--ops-border)'
                                                        }`,
                                                        color: spot.hasRejection
                                                            ? 'var(--ops-badge-danger-text)'
                                                            : 'var(--ops-text)',
                                                        fontSize: '0.78rem',
                                                        fontWeight: 900,
                                                        fontVariantNumeric: 'tabular-nums',
                                                    }}
                                                >
                                                    P-{spot.spaceLabel || '?'} ({spot.percent}%)
                                                </span>
                                            ))}
                                            {pendingSpots.length > (isLead ? 10 : 7) && (
                                                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--ops-text-muted)' }}>
                                                    +{pendingSpots.length - (isLead ? 10 : 7)} más
                                                </span>
                                            )}
                                        </div>

                                        <span
                                            style={{
                                                fontSize: '0.82rem',
                                                fontWeight: 800,
                                                fontVariantNumeric: 'tabular-nums',
                                                color: 'var(--ops-text-secondary)',
                                            }}
                                        >
                                            {truck.completedClients}/{truck.totalClients} puestos OK
                                        </span>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </section>

            {/* COLUMNA DERECHA: EQUIPOS POR COLOR + RELEVO DINÁMICO Y CUELLOS DE BOTELLA */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', overflow: 'hidden' }}>
                {/* BLOQUE 2: PULSO POR EQUIPO DE COLOR & RELEVO DINÁMICO */}
                <section
                    style={{
                        flex: 1.15,
                        backgroundColor: 'var(--ops-surface)',
                        border: '1px solid var(--ops-border)',
                        borderRadius: '14px',
                        padding: '14px',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Users size={20} style={{ color: 'var(--ops-primary)' }} />
                            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                                EQUIPOS POR COLOR & RELEVOS
                            </h2>
                        </div>
                        {unassignedCells.length > 0 && (
                            <span
                                style={{
                                    padding: '2px 8px',
                                    borderRadius: '999px',
                                    backgroundColor: 'var(--ops-pill-partial-bg)',
                                    color: 'var(--ops-pill-partial-text)',
                                    fontSize: '0.72rem',
                                    fontWeight: 900,
                                }}
                            >
                                {unassignedCells.length} sin equipo
                            </span>
                        )}
                    </div>

                    {/* ALERTAS DE RELEVO DINÁMICO */}
                    {snapshot.relayRecommendations.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                            {snapshot.relayRecommendations.map((rec) => {
                                const freePalette = TEAM_COLOR_PALETTE[rec.freeTeamColor];
                                const targetPalette = rec.targetTeamColor ? TEAM_COLOR_PALETTE[rec.targetTeamColor] : null;
                                return (
                                    <div
                                        key={`${rec.freeTeamColor}-${rec.targetCell}`}
                                        style={{
                                            padding: '8px 10px',
                                            borderRadius: '10px',
                                            backgroundColor: 'var(--ops-pill-done-bg)',
                                            border: `1px solid ${freePalette.accent}`,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '8px',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '0.82rem', fontWeight: 900 }}>
                                            <RefreshCw size={15} style={{ color: freePalette.accent }} />
                                            <span style={{ color: 'var(--ops-text)' }}>
                                                {rec.freeTeamLabel.toUpperCase()} 100%
                                            </span>
                                            <ArrowRight size={14} style={{ color: 'var(--ops-text-secondary)' }} />
                                            <span style={{ color: 'var(--ops-pill-done-text)' }}>
                                                APOYAR A {targetPalette ? `${targetPalette.label.toUpperCase()} · ` : 'SIN EQUIPO · '}
                                                {rec.targetCell.replace('ALISTAMIENTO ', '')} ({rec.targetCellPercent}%)
                                            </span>
                                        </div>

                                        {!isKiosk && canEditTeams && (
                                            <button
                                                disabled={savingTeamConfig}
                                                onClick={() => onConfirmRelay(rec.freeTeamColor, rec.targetCell)}
                                                style={{
                                                    padding: '5px 10px',
                                                    borderRadius: '8px',
                                                    border: 'none',
                                                    backgroundColor: 'var(--ops-primary)',
                                                    color: '#FFFFFF',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 900,
                                                    cursor: 'pointer',
                                                    flexShrink: 0,
                                                }}
                                            >
                                                Confirmar Apoyo
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* TARJETAS DE EQUIPOS POR COLOR (1 COLOR -> N CÉLULAS) */}
                    <div
                        style={{
                            flex: 1,
                            display: 'grid',
                            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                            gap: '8px',
                            overflowY: 'auto',
                        }}
                    >
                        {visibleTeams.map((team) => {
                            const palette = TEAM_COLOR_PALETTE[team.colorKey];
                            const isFree = team.status === 'FREE_FOR_RELAY';
                            return (
                                <div
                                    key={team.colorKey}
                                    style={{
                                        backgroundColor: isFree ? 'var(--ops-card-done-bg)' : palette.softBg,
                                        border: `1px solid ${palette.border}`,
                                        borderLeft: `6px solid ${palette.accent}`,
                                        borderRadius: '10px',
                                        padding: '8px 10px',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        gap: '6px',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                        <span style={{ fontSize: '0.88rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                                            {team.label}
                                        </span>
                                        <span
                                            style={{
                                                fontSize: '1.15rem',
                                                fontWeight: 900,
                                                fontVariantNumeric: 'tabular-nums',
                                                color: isFree ? 'var(--ops-text-stock)' : 'var(--ops-text)',
                                            }}
                                        >
                                            {team.percent}%
                                        </span>
                                    </div>

                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                        {team.activePrimaryCells.map((cn) => (
                                            <span
                                                key={cn}
                                                style={{
                                                    padding: '2px 6px',
                                                    borderRadius: '5px',
                                                    backgroundColor: 'var(--ops-chip-bg)',
                                                    border: '1px solid var(--ops-border)',
                                                    color: 'var(--ops-text-secondary)',
                                                    fontSize: '0.68rem',
                                                    fontWeight: 800,
                                                }}
                                            >
                                                {cn.replace('ALISTAMIENTO ', '')}
                                            </span>
                                        ))}
                                        {team.supportCells.map((sc) => (
                                            <span
                                                key={sc}
                                                onClick={() => {
                                                    if (!isKiosk && canEditTeams) onClearRelay(team.colorKey, sc);
                                                }}
                                                title={!isKiosk && canEditTeams ? 'Clic para finalizar apoyo' : undefined}
                                                style={{
                                                    padding: '2px 6px',
                                                    borderRadius: '5px',
                                                    backgroundColor: 'var(--ops-pill-done-bg)',
                                                    border: '1px solid var(--ops-primary)',
                                                    color: 'var(--ops-pill-done-text)',
                                                    fontSize: '0.68rem',
                                                    fontWeight: 900,
                                                    cursor: !isKiosk && canEditTeams ? 'pointer' : 'default',
                                                }}
                                            >
                                                + APOYO {sc.replace('ALISTAMIENTO ', '')}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>

                {/* BLOQUE 3: CUELLOS DE BOTELLA & BLOQUEOS CRÍTICOS */}
                <section
                    style={{
                        flex: 0.9,
                        backgroundColor: 'var(--ops-surface)',
                        border: '1px solid var(--ops-border)',
                        borderRadius: '14px',
                        padding: '14px',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <PackageX size={20} style={{ color: '#EF4444' }} />
                            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                                CUELLOS DE BOTELLA & BLOQUEOS
                            </h2>
                        </div>
                    {(() => {
                        const negStocks = snapshot.negativeStocks || [];
                        const negIdSet = new Set(negStocks.map((n) => n.productId));
                        const filteredShortages = snapshot.stockShortages.filter((s) => !negIdSet.has(s.productId));
                        const totalIssues = negStocks.length + filteredShortages.length + snapshot.qualityAlerts.length;
                        return (
                            <>
                                <span
                                    style={{
                                        fontSize: '0.78rem',
                                        fontWeight: 900,
                                        fontVariantNumeric: 'tabular-nums',
                                        color:
                                            totalIssues > 0
                                                ? 'var(--ops-badge-danger-text)'
                                                : 'var(--ops-text-stock)',
                                    }}
                                >
                                    {negStocks.length > 0 ? `${negStocks.length} neg · ` : ''}
                                    {filteredShortages.length} stock · {snapshot.qualityAlerts.length} calidad
                                </span>
                            </>
                        );
                    })()}
                    </div>

                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto' }}>
                        {(snapshot.negativeStocks || []).slice(0, 6).map((neg) => (
                            <div
                                key={`neg-${neg.productId}`}
                                style={{
                                    padding: '7px 10px',
                                    borderRadius: '8px',
                                    backgroundColor: 'rgba(153, 27, 27, 0.28)',
                                    border: '1px solid #F87171',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '8px',
                                    fontSize: '0.84rem',
                                    fontWeight: 800,
                                }}
                            >
                                <span
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        color: 'var(--ops-text)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    <AlertOctagon size={15} style={{ color: '#F87171', flexShrink: 0 }} />
                                    {neg.accountingId != null ? `#${neg.accountingId} ` : ''}
                                    {neg.name}
                                </span>
                                <span
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        flexShrink: 0,
                                        fontVariantNumeric: 'tabular-nums',
                                    }}
                                >
                                    {neg.andonStatus === 'EN_TRANSITO' && (
                                        <span
                                            style={{
                                                padding: '1px 5px',
                                                borderRadius: '4px',
                                                backgroundColor: 'rgba(245, 158, 11, 0.22)',
                                                border: '1px solid rgba(245, 158, 11, 0.7)',
                                                color: '#FCD34D',
                                                fontSize: '0.68rem',
                                                fontWeight: 900,
                                            }}
                                        >
                                            EN TRÁNSITO
                                        </span>
                                    )}
                                    <span style={{ color: '#FCA5A5', fontWeight: 900 }}>
                                        KARDEX &lt; 0: {neg.currentStock.toLocaleString('es-CO')} {neg.unit}
                                    </span>
                                </span>
                            </div>
                        ))}

                        {snapshot.qualityAlerts.slice(0, 4).map((qa, idx) => (
                            <div
                                key={`${qa.productId}-${qa.orderId}-${idx}`}
                                style={{
                                    padding: '7px 10px',
                                    borderRadius: '8px',
                                    backgroundColor:
                                        qa.severity === 'red' ? 'var(--ops-card-danger-bg)' : 'var(--ops-card-partial-bg)',
                                    border: `1px solid ${
                                        qa.severity === 'red'
                                            ? 'var(--ops-card-danger-border)'
                                            : 'var(--ops-card-partial-border)'
                                    }`,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '8px',
                                    fontSize: '0.82rem',
                                    fontWeight: 800,
                                }}
                            >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--ops-text)' }}>
                                    {qa.severity === 'red' ? (
                                        <AlertOctagon size={15} style={{ color: '#EF4444' }} />
                                    ) : (
                                        <AlertTriangle size={15} style={{ color: '#F59E0B' }} />
                                    )}
                                    {qa.productName} · P-{qa.spaceLabel} ({qa.clientName})
                                </span>
                                <span
                                    style={{
                                        color:
                                            qa.severity === 'red'
                                                ? 'var(--ops-badge-danger-text)'
                                                : 'var(--ops-badge-warn-text)',
                                        fontWeight: 900,
                                    }}
                                >
                                    {qa.severity === 'red' ? 'RECHAZO' : 'VERIFICAR'}
                                </span>
                            </div>
                        ))}

                        {snapshot.stockShortages
                            .filter((s) => !(snapshot.negativeStocks || []).some((n) => n.productId === s.productId))
                            .slice(0, 6)
                            .map((st) => (
                                <div
                                    key={st.productId}
                                    style={{
                                        padding: '7px 10px',
                                        borderRadius: '8px',
                                        backgroundColor: 'var(--ops-card-danger-bg)',
                                        border: '1px solid var(--ops-card-danger-border)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '8px',
                                        fontSize: '0.84rem',
                                        fontWeight: 800,
                                    }}
                                >
                                    <span style={{ color: 'var(--ops-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {st.name}
                                    </span>
                                    <span
                                        style={{
                                            color: 'var(--ops-badge-danger-text)',
                                            fontVariantNumeric: 'tabular-nums',
                                            flexShrink: 0,
                                            fontWeight: 900,
                                        }}
                                    >
                                        Stock: {st.currentStock} / Pide: {st.pendingDemand} {st.unit}
                                    </span>
                                </div>
                            ))}

                        {(snapshot.negativeStocks || []).length === 0 &&
                            snapshot.stockShortages.length === 0 &&
                            snapshot.qualityAlerts.length === 0 && (
                            <div
                                style={{
                                    flex: 1,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '8px',
                                    color: 'var(--ops-text-stock)',
                                    fontWeight: 800,
                                    fontSize: '0.95rem',
                                }}
                            >
                                <CheckCircle2 size={20} /> Operación sin quiebres de stock ni rechazos
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}
