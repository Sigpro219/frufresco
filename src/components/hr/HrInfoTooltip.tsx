'use client';

import React, { useState, useRef, useId, useCallback, useEffect } from 'react';
import { Info } from 'lucide-react';

interface HrInfoTooltipProps {
    text: string;
    label?: string;
}

const TOOLTIP_MAX_WIDTH = 276;
const VIEWPORT_PADDING = 12;

export default function HrInfoTooltip({ text, label = 'Más información' }: HrInfoTooltipProps) {
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
    const wrapperRef = useRef<HTMLSpanElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const tooltipRef = useRef<HTMLSpanElement | null>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pointerDownRef = useRef(false);
    const tooltipId = useId();

    const clearCloseTimer = useCallback(() => {
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
    }, []);

    const updatePosition = useCallback(() => {
        const el = triggerRef.current;
        if (!el || typeof window === 'undefined') return;
        const rect = el.getBoundingClientRect();
        const tipHeight = tooltipRef.current?.offsetHeight || 110;
        const tipWidth = tooltipRef.current?.offsetWidth || TOOLTIP_MAX_WIDTH;
        const fitsBelow = rect.bottom + 8 + tipHeight <= window.innerHeight - VIEWPORT_PADDING;
        const fitsAbove = rect.top - 8 - tipHeight >= VIEWPORT_PADDING;
        const rawTop = fitsBelow || !fitsAbove ? rect.bottom + 8 : rect.top - 8 - tipHeight;
        const clampedTop = Math.min(
            Math.max(VIEWPORT_PADDING, rawTop),
            Math.max(VIEWPORT_PADDING, window.innerHeight - tipHeight - VIEWPORT_PADDING)
        );
        const desiredLeft = rect.left + rect.width / 2 - tipWidth / 2;
        const clampedLeft = Math.min(
            Math.max(VIEWPORT_PADDING, desiredLeft),
            Math.max(VIEWPORT_PADDING, window.innerWidth - tipWidth - VIEWPORT_PADDING)
        );
        setCoords({ top: clampedTop, left: clampedLeft });
    }, []);

    const handleOpen = useCallback(() => {
        clearCloseTimer();
        setOpen(true);
    }, [clearCloseTimer]);

    const scheduleClose = useCallback(() => {
        clearCloseTimer();
        closeTimerRef.current = setTimeout(() => setOpen(false), 120);
    }, [clearCloseTimer]);

    useEffect(() => {
        if (!open) return;
        updatePosition();
        const raf = requestAnimationFrame(updatePosition);
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        const onPointerDown = (e: Event) => {
            if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('pointerdown', onPointerDown);
        window.addEventListener('scroll', updatePosition, true);
        window.addEventListener('resize', updatePosition);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('pointerdown', onPointerDown);
            window.removeEventListener('scroll', updatePosition, true);
            window.removeEventListener('resize', updatePosition);
        };
    }, [open, updatePosition]);

    useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

    return (
        <span
            ref={wrapperRef}
            style={{ display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle' }}
            onMouseEnter={handleOpen}
            onMouseLeave={scheduleClose}
        >
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                aria-expanded={open}
                aria-describedby={open ? tooltipId : undefined}
                onPointerDown={() => {
                    pointerDownRef.current = true;
                }}
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    pointerDownRef.current = false;
                    clearCloseTimer();
                    setOpen((prev) => !prev);
                }}
                onFocus={() => {
                    if (pointerDownRef.current) return;
                    handleOpen();
                }}
                onBlur={scheduleClose}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '24px',
                    height: '24px',
                    padding: 0,
                    margin: '-4px -2px',
                    border: 'none',
                    borderRadius: '9999px',
                    backgroundColor: open ? '#ECFDF5' : 'transparent',
                    color: open ? '#0D7A57' : '#64748B',
                    cursor: 'pointer',
                    flexShrink: 0,
                    outlineOffset: '2px',
                    transition: 'color 140ms ease, background-color 140ms ease',
                }}
            >
                <Info size={13} strokeWidth={2.2} />
            </button>
            {open && (
                <span
                    ref={tooltipRef}
                    id={tooltipId}
                    role="tooltip"
                    onMouseEnter={clearCloseTimer}
                    onMouseLeave={scheduleClose}
                    style={{
                        position: 'fixed',
                        top: `${coords.top}px`,
                        left: `${coords.left}px`,
                        maxWidth: `${TOOLTIP_MAX_WIDTH}px`,
                        width: 'max-content',
                        zIndex: 40,
                        backgroundColor: '#0F172A',
                        color: '#F8FAFC',
                        fontSize: '0.73rem',
                        fontWeight: 500,
                        lineHeight: 1.45,
                        padding: '8px 11px',
                        borderRadius: '8px',
                        boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.35), 0 4px 10px -4px rgba(15, 23, 42, 0.2)',
                        pointerEvents: 'auto',
                        whiteSpace: 'normal',
                        textAlign: 'left',
                    }}
                >
                    {text}
                </span>
            )}
        </span>
    );
}
