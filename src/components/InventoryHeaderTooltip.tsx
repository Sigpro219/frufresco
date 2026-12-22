'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calculator, Edit3, FileText, Info, Lock, Smartphone } from 'lucide-react';

export type BalanceColumnEditMode = 'auto' | 'manual_inline' | 'manual_modal' | 'manual_inline_and_modal';

export interface BalanceColumnMeta {
    letter: string;
    title: string;
    shortName: string;
    sign: string;
    block: string;
    editMode: BalanceColumnEditMode;
    formula?: string;
    effect: string;
    manualOrigin: string;
    digitalOrigin: string;
    useCases: string;
    massBalanceEffect: string;
    color: string;
    bgColor?: string;
    borderLeft?: string;
    borderRight?: string;
}

const CLOSE_TOOLTIP_EVENT = 'frufresco-close-header-tooltip';

export function closeInventoryHeaderTooltips(): void {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(CLOSE_TOOLTIP_EVENT));
    }
}

function getEditModeBadge(editMode: BalanceColumnEditMode): { label: string; bg: string; color: string; border: string; isAuto: boolean } {
    if (editMode === 'auto') {
        return {
            label: 'Automática',
            bg: 'rgba(56, 189, 248, 0.14)',
            color: '#7DD3FC',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            isAuto: true,
        };
    }
    if (editMode === 'manual_modal') {
        return {
            label: 'Manual (Modal +)',
            bg: 'rgba(217, 70, 239, 0.14)',
            color: '#F0ABFC',
            border: '1px solid rgba(217, 70, 239, 0.35)',
            isAuto: false,
        };
    }
    return {
        label: 'Manual',
        bg: 'rgba(52, 211, 153, 0.14)',
        color: '#6EE7B7',
        border: '1px solid rgba(52, 211, 153, 0.35)',
        isAuto: false,
    };
}

interface InventoryHeaderTooltipProps {
    meta: BalanceColumnMeta;
    children: React.ReactNode;
}

export default function InventoryHeaderTooltip({ meta, children }: InventoryHeaderTooltipProps) {
    const triggerRef = useRef<HTMLSpanElement | null>(null);
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<{ top: number; left: number; placeAbove: boolean }>({
        top: 0,
        left: 12,
        placeAbove: false,
    });

    const updatePosition = () => {
        if (!triggerRef.current || typeof window === 'undefined') return;
        const rect = triggerRef.current.getBoundingClientRect();
        const tooltipWidth = Math.min(340, window.innerWidth - 24);
        const estimatedHeight = 290;
        const margin = 12;

        const spaceBelow = window.innerHeight - rect.bottom - margin;
        const placeAbove = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
        const top = placeAbove
            ? Math.max(margin, rect.top - 8)
            : Math.max(margin, Math.min(window.innerHeight - estimatedHeight - margin, rect.bottom + 8));

        const rawLeft = rect.right - tooltipWidth;
        const left = Math.max(margin, Math.min(rawLeft, window.innerWidth - tooltipWidth - margin));

        setCoords({ top, left, placeAbove });
    };

    const handleOpen = () => {
        updatePosition();
        setOpen(true);
    };

    const handleClose = () => {
        setOpen(false);
    };

    useEffect(() => {
        if (!open) return;

        const closeNow = () => setOpen(false);
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };

        window.addEventListener('scroll', closeNow, true);
        window.addEventListener('dragstart', closeNow, true);
        window.addEventListener('resize', closeNow);
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener(CLOSE_TOOLTIP_EVENT, closeNow);

        return () => {
            window.removeEventListener('scroll', closeNow, true);
            window.removeEventListener('dragstart', closeNow, true);
            window.removeEventListener('resize', closeNow);
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener(CLOSE_TOOLTIP_EVENT, closeNow);
        };
    }, [open]);

    const badge = getEditModeBadge(meta.editMode);

    return (
        <>
            <span
                ref={triggerRef}
                onMouseEnter={handleOpen}
                onMouseLeave={handleClose}
                onFocus={handleOpen}
                onBlur={handleClose}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    minWidth: 0,
                    overflow: 'hidden',
                }}
            >
                {children}
                <Info
                    size={9.5}
                    strokeWidth={2.2}
                    aria-hidden="true"
                    style={{ opacity: 0.6, flexShrink: 0 }}
                />
            </span>

            {open && typeof document !== 'undefined' && createPortal(
                <div
                    role="tooltip"
                    style={{
                        position: 'fixed',
                        top: `${coords.top}px`,
                        left: `${coords.left}px`,
                        transform: coords.placeAbove ? 'translateY(-100%)' : 'none',
                        zIndex: 99998,
                        pointerEvents: 'none',
                        width: '340px',
                        maxWidth: 'calc(100vw - 24px)',
                        backgroundColor: '#0F172A',
                        color: '#E2E8F0',
                        border: '1px solid #334155',
                        borderRadius: '10px',
                        boxShadow: '0 18px 40px -12px rgba(2, 6, 23, 0.75)',
                        padding: '10px 12px',
                        fontSize: '0.73rem',
                        lineHeight: 1.45,
                        textTransform: 'none',
                        letterSpacing: 'normal',
                        textAlign: 'left',
                        whiteSpace: 'normal',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px', paddingBottom: '6px', borderBottom: '1px solid #1E293B' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                            <span style={{ fontWeight: 800, fontSize: '0.8rem', color: meta.color || '#F8FAFC' }}>
                                {meta.title}
                            </span>
                            <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '1px 5px', borderRadius: '4px', backgroundColor: '#1E293B', color: '#CBD5E1', border: '1px solid #334155', flexShrink: 0 }}>
                                {meta.sign}
                            </span>
                        </div>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.65rem', fontWeight: 800, padding: '2px 6px', borderRadius: '999px', backgroundColor: badge.bg, color: badge.color, border: badge.border, flexShrink: 0 }}>
                            {badge.isAuto ? <Lock size={9} /> : <Edit3 size={9} />}
                            {badge.label}
                        </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        <div>
                            <span style={{ fontWeight: 700, color: '#F8FAFC' }}>Qué hace: </span>
                            <span style={{ color: '#CBD5E1' }}>{meta.effect}</span>
                        </div>

                        <div>
                            <span style={{ fontWeight: 700, color: '#F8FAFC' }}>Balance de masa: </span>
                            <span style={{ color: '#93C5FD' }}>{meta.massBalanceEffect}</span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px', backgroundColor: 'rgba(30, 41, 59, 0.7)', padding: '5px 7px', borderRadius: '6px', border: '1px solid #1E293B' }}>
                            <FileText size={11} color="#FBBF24" style={{ marginTop: '2px', flexShrink: 0 }} />
                            <div>
                                <span style={{ fontWeight: 700, color: '#FDE68A' }}>Modo Manual (Piso / Papel): </span>
                                <span style={{ color: '#CBD5E1' }}>{meta.manualOrigin}</span>
                            </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px', backgroundColor: 'rgba(30, 41, 59, 0.7)', padding: '5px 7px', borderRadius: '6px', border: '1px solid #1E293B' }}>
                            <Smartphone size={11} color="#34D399" style={{ marginTop: '2px', flexShrink: 0 }} />
                            <div>
                                <span style={{ fontWeight: 700, color: '#6EE7B7' }}>Modo Digital (Nube / Tablets): </span>
                                <span style={{ color: '#CBD5E1' }}>{meta.digitalOrigin}</span>
                            </div>
                        </div>

                        {meta.formula && (
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px', backgroundColor: 'rgba(15, 23, 42, 0.9)', padding: '4px 7px', borderRadius: '6px', border: '1px solid #334155', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.67rem', color: '#E2E8F0' }}>
                                <Calculator size={11} color="#38BDF8" style={{ marginTop: '2px', flexShrink: 0 }} />
                                <span>{meta.formula}</span>
                            </div>
                        )}

                        <div style={{ color: '#94A3B8', fontSize: '0.69rem' }}>
                            <span style={{ fontWeight: 700, color: '#CBD5E1' }}>Ejemplo: </span>
                            {meta.useCases}
                        </div>
                    </div>

                    <div style={{ marginTop: '6px', paddingTop: '5px', borderTop: '1px solid #1E293B', fontSize: '0.64rem', color: '#64748B' }}>
                        Arrastra para reordenar · Borde derecho para ajustar ancho
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
