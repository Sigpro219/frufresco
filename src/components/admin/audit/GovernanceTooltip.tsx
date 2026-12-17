'use client';

import React, { useState } from 'react';
import { Info } from 'lucide-react';
import { THEME } from '@/lib/adminTheme';

interface GovernanceTooltipProps {
    text: string;
    label?: string;
    placement?: 'top' | 'bottom';
}

export function GovernanceTooltip({ text, label = 'Más información', placement = 'top' }: GovernanceTooltipProps) {
    const [open, setOpen] = useState(false);

    return (
        <span
            style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
        >
            <button
                type="button"
                aria-label={label}
                title={text}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen((prev) => !prev);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '20px',
                    height: '20px',
                    borderRadius: '9999px',
                    border: `1px solid ${THEME.colors.borderActive}`,
                    backgroundColor: '#F8FAFC',
                    color: THEME.colors.textSecondary,
                    cursor: 'pointer',
                    padding: 0,
                    flexShrink: 0,
                }}
            >
                <Info size={12} />
            </button>
            {open && (
                <div
                    role="tooltip"
                    style={{
                        position: 'absolute',
                        ...(placement === 'bottom'
                            ? { top: 'calc(100% + 8px)' }
                            : { bottom: 'calc(100% + 8px)' }),
                        left: '50%',
                        transform: 'translateX(-50%)',
                        width: '260px',
                        padding: '10px 12px',
                        borderRadius: THEME.radius.md,
                        backgroundColor: '#1E293B',
                        color: '#FFFFFF',
                        fontSize: '0.76rem',
                        lineHeight: 1.45,
                        fontWeight: 500,
                        boxShadow: THEME.shadow.lg,
                        zIndex: 60,
                        pointerEvents: 'none',
                        textAlign: 'left',
                        textTransform: 'none',
                        letterSpacing: 'normal',
                    }}
                >
                    {text}
                </div>
            )}
        </span>
    );
}
