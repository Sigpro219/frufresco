'use client';

import React from 'react';

export type AntigravitySpinnerSize = 'xs' | 'sm' | 'md' | 'lg';
export type AntigravitySpinnerColor =
    | 'primary'
    | 'emerald'
    | 'white'
    | 'muted'
    | 'amber'
    | 'danger'
    | 'current';

export interface AntigravityDotsSpinnerProps {
    size?: AntigravitySpinnerSize;
    color?: AntigravitySpinnerColor;
    label?: string;
    className?: string;
    style?: React.CSSProperties;
}

const SIZE_MAP: Record<AntigravitySpinnerSize, { dot: number; gap: number }> = {
    xs: { dot: 3, gap: 2 },
    sm: { dot: 4, gap: 2.5 },
    md: { dot: 6, gap: 4 },
    lg: { dot: 8, gap: 5 },
};

const COLOR_MAP: Record<AntigravitySpinnerColor, string> = {
    primary: '#0D7A57',
    emerald: '#10B981',
    white: '#FFFFFF',
    muted: '#64748B',
    amber: '#D97706',
    danger: '#DC2626',
    current: 'currentColor',
};

export function AntigravityDotsSpinner({
    size = 'md',
    color = 'primary',
    label = 'Cargando',
    className,
    style,
}: AntigravityDotsSpinnerProps) {
    const { dot, gap } = SIZE_MAP[size];
    const dotColor = COLOR_MAP[color];

    const dotStyle: React.CSSProperties = {
        width: `${dot}px`,
        height: `${dot}px`,
        borderRadius: '9999px',
        backgroundColor: dotColor,
        display: 'block',
    };

    return (
        <span
            role="status"
            aria-label={label}
            data-loading="true"
            className={className}
            style={{
                display: 'inline-grid',
                gridTemplateColumns: 'repeat(2, auto)',
                gap: `${gap}px`,
                alignItems: 'center',
                justifyContent: 'center',
                verticalAlign: 'middle',
                userSelect: 'none',
                flexShrink: 0,
                ...style,
            }}
        >
            <span className="agy-dot-1" style={dotStyle} />
            <span className="agy-dot-2" style={dotStyle} />
            <span className="agy-dot-3" style={dotStyle} />
            <span className="agy-dot-4" style={dotStyle} />
        </span>
    );
}
