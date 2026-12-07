'use client';

import { useState } from 'react';
import { Palette, Save, X } from 'lucide-react';
import {
    ALL_CANONICAL_CELLS,
    PickingCellTeamConfig,
    TEAM_COLOR_ORDER,
    TEAM_COLOR_PALETTE,
    TeamColorKey,
} from '@/lib/ops/pickingBoardEngine';

interface TeamConfigModalProps {
    config: PickingCellTeamConfig;
    saving: boolean;
    onClose: () => void;
    onSave: (next: PickingCellTeamConfig) => Promise<void>;
}

export function TeamConfigModal({ config, saving, onClose, onSave }: TeamConfigModalProps) {
    const [draft, setDraft] = useState<PickingCellTeamConfig>(() => ({
        ...config,
        teams: config.teams.map((t) => ({
            ...t,
            primaryCells: [...t.primaryCells],
            supportCells: [...t.supportCells],
        })),
    }));

    const assignCellToColor = (cellName: string, targetColor: TeamColorKey | 'UNASSIGNED') => {
        setDraft((prev) => ({
            ...prev,
            teams: prev.teams.map((t) => {
                const without = t.primaryCells.filter((c) => c !== cellName);
                if (t.colorKey === targetColor) {
                    return { ...t, primaryCells: [...without, cellName] };
                }
                return { ...t, primaryCells: without };
            }),
        }));
    };

    const getCellColor = (cellName: string): TeamColorKey | 'UNASSIGNED' => {
        const found = draft.teams.find((t) => t.primaryCells.includes(cellName));
        return found ? found.colorKey : 'UNASSIGNED';
    };

    const handleLabelChange = (colorKey: TeamColorKey, label: string) => {
        setDraft((prev) => ({
            ...prev,
            teams: prev.teams.map((t) => (t.colorKey === colorKey ? { ...t, label } : t)),
        }));
    };

    const handleClearSupports = (colorKey: TeamColorKey) => {
        setDraft((prev) => ({
            ...prev,
            teams: prev.teams.map((t) => (t.colorKey === colorKey ? { ...t, supportCells: [] } : t)),
        }));
    };

    return (
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.72)',
                zIndex: 1000,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    width: '100%',
                    maxWidth: '920px',
                    maxHeight: '90vh',
                    backgroundColor: 'var(--ops-surface)',
                    border: '1px solid var(--ops-border)',
                    borderRadius: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    color: 'var(--ops-text)',
                }}
            >
                <div
                    style={{
                        padding: '14px 18px',
                        borderBottom: '1px solid var(--ops-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Palette size={20} style={{ color: 'var(--ops-primary)' }} />
                        <div>
                            <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 900 }}>
                                Equipos por Color (1 Color → N Células)
                            </h2>
                            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--ops-text-muted)' }}>
                                Asigna una o varias células a cada equipo. Se sincroniza en vivo en ambos TVs.
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--ops-text-muted)',
                            cursor: 'pointer',
                            padding: '6px',
                        }}
                    >
                        <X size={20} />
                    </button>
                </div>

                <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {/* NOMBRES Y APOYOS POR EQUIPO */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px' }}>
                        {draft.teams.map((team) => {
                            const palette = TEAM_COLOR_PALETTE[team.colorKey];
                            return (
                                <div
                                    key={team.colorKey}
                                    style={{
                                        padding: '10px',
                                        borderRadius: '10px',
                                        backgroundColor: palette.softBg,
                                        border: `1px solid ${palette.border}`,
                                        borderLeft: `6px solid ${palette.accent}`,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '6px',
                                    }}
                                >
                                    <input
                                        value={team.label}
                                        onChange={(e) => handleLabelChange(team.colorKey, e.target.value)}
                                        style={{
                                            width: '100%',
                                            backgroundColor: 'var(--ops-chip-bg)',
                                            border: '1px solid var(--ops-border)',
                                            borderRadius: '6px',
                                            padding: '4px 8px',
                                            color: 'var(--ops-text)',
                                            fontWeight: 800,
                                            fontSize: '0.85rem',
                                            boxSizing: 'border-box',
                                        }}
                                    />
                                    <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-secondary)', fontWeight: 700 }}>
                                        Células asignadas: {team.primaryCells.length}
                                    </div>
                                    {team.supportCells.length > 0 && (
                                        <button
                                            onClick={() => handleClearSupports(team.colorKey)}
                                            style={{
                                                padding: '3px 6px',
                                                borderRadius: '6px',
                                                border: '1px solid var(--ops-border)',
                                                backgroundColor: 'var(--ops-chip-bg)',
                                                color: 'var(--ops-badge-warn-text)',
                                                fontSize: '0.7rem',
                                                fontWeight: 800,
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Limpiar {team.supportCells.length} apoyo(s)
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* ASIGNACIÓN DE LAS 13 CÉLULAS + FALLBACK */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {ALL_CANONICAL_CELLS.map((cellName) => {
                            const currentColor = getCellColor(cellName);
                            return (
                                <div
                                    key={cellName}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '12px',
                                        padding: '8px 12px',
                                        borderRadius: '8px',
                                        backgroundColor: 'var(--ops-chip-bg)',
                                        border: '1px solid var(--ops-border)',
                                    }}
                                >
                                    <span style={{ fontSize: '0.82rem', fontWeight: 800 }}>{cellName}</span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                        {TEAM_COLOR_ORDER.map((ck) => {
                                            const pal = TEAM_COLOR_PALETTE[ck];
                                            const active = currentColor === ck;
                                            return (
                                                <button
                                                    key={ck}
                                                    onClick={() => assignCellToColor(cellName, ck)}
                                                    style={{
                                                        padding: '4px 9px',
                                                        borderRadius: '6px',
                                                        border: `1px solid ${active ? pal.accent : 'var(--ops-border)'}`,
                                                        backgroundColor: active ? pal.accent : 'transparent',
                                                        color: active ? '#FFFFFF' : 'var(--ops-text-secondary)',
                                                        fontSize: '0.72rem',
                                                        fontWeight: 900,
                                                        cursor: 'pointer',
                                                        textTransform: 'uppercase',
                                                    }}
                                                >
                                                    {ck}
                                                </button>
                                            );
                                        })}
                                        <button
                                            onClick={() => assignCellToColor(cellName, 'UNASSIGNED')}
                                            style={{
                                                padding: '4px 9px',
                                                borderRadius: '6px',
                                                border: '1px solid var(--ops-border)',
                                                backgroundColor:
                                                    currentColor === 'UNASSIGNED' ? 'var(--ops-border)' : 'transparent',
                                                color: 'var(--ops-text-muted)',
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                cursor: 'pointer',
                                            }}
                                        >
                                            Sin Equipo
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <div
                    style={{
                        padding: '12px 18px',
                        borderTop: '1px solid var(--ops-border)',
                        display: 'flex',
                        justifyContent: 'flex-end',
                        gap: '10px',
                    }}
                >
                    <button
                        onClick={onClose}
                        style={{
                            padding: '8px 16px',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontWeight: 800,
                            cursor: 'pointer',
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        disabled={saving}
                        onClick={() => onSave(draft)}
                        style={{
                            padding: '8px 18px',
                            borderRadius: '8px',
                            border: 'none',
                            backgroundColor: 'var(--ops-primary)',
                            color: '#FFFFFF',
                            fontWeight: 900,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                        }}
                    >
                        <Save size={15} />
                        {saving ? 'Guardando...' : 'Guardar y Sincronizar'}
                    </button>
                </div>
            </div>
        </div>
    );
}
