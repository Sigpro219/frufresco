'use client';

import React from 'react';
import { Menu } from 'lucide-react';

interface OpsMobileHudBarProps {
  primaryLabel: string;
  primaryValue: string;
  primaryAccent?: 'green' | 'amber' | 'red' | 'neutral';
  secondaryTelemetry?: string;
  onPrimaryClick?: () => void;
  completed: number;
  total: number;
  desktopExtra?: React.ReactNode;
  rightAction?: React.ReactNode;
  onOpenMenu: () => void;
  menuBadgeCount?: number;
  sticky?: boolean;
}

export default function OpsMobileHudBar({
  primaryLabel,
  primaryValue,
  primaryAccent = 'green',
  secondaryTelemetry,
  onPrimaryClick,
  completed,
  total,
  desktopExtra,
  rightAction,
  onOpenMenu,
  menuBadgeCount = 0,
  sticky = true,
}: OpsMobileHudBarProps) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const safeCompleted = Math.min(safeTotal, Math.max(0, Number(completed) || 0));
  const pendingCount = Math.max(0, safeTotal - safeCompleted);
  const pct = safeTotal > 0 ? Math.min(100, Math.round((safeCompleted / safeTotal) * 100)) : 0;
  const pendingPct = safeTotal > 0 ? Math.max(0, 100 - pct) : 0;

  let barBackground = 'linear-gradient(90deg, #EF4444, #F97316)';
  let accentColor = '#FB923C';
  if (pct === 100 && safeTotal > 0) {
    barBackground = '#10B981';
    accentColor = '#34D399';
  } else if (pct >= 70) {
    barBackground = 'linear-gradient(90deg, #06B6D4, #10B981)';
    accentColor = '#2DD4BF';
  } else if (pct >= 34) {
    barBackground = 'linear-gradient(90deg, #F59E0B, #84CC16)';
    accentColor = '#FBBF24';
  }

  const valueColor =
    primaryAccent === 'red'
      ? 'var(--ops-badge-danger-text, #FCA5A5)'
      : primaryAccent === 'amber'
        ? 'var(--ops-pill-partial-text, #FDE68A)'
        : primaryAccent === 'green'
          ? 'var(--ops-text-stock, #34D399)'
          : 'var(--ops-text, #FFFFFF)';

  return (
    <>
      <style>{`
        .ops-hud-sticky-bar {
          position: ${sticky ? 'sticky' : 'relative'};
          top: ${sticky ? '0' : 'auto'};
          z-index: 50;
          background-color: var(--ops-hud-bg, #070B12);
          border-bottom: 1.5px solid var(--ops-border, #243247);
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding: 0.45rem max(0.85rem, env(safe-area-inset-right)) 0.55rem max(1rem, env(safe-area-inset-left));
        }
        .ops-hud-desktop-only {
          display: none;
        }
        @media (min-width: 768px) {
          .ops-hud-sticky-bar {
            top: ${sticky ? '63px' : 'auto'};
            padding: 0.5rem 1.25rem 0.6rem;
          }
          .ops-hud-desktop-only {
            display: flex;
            align-items: center;
            gap: 0.5rem;
          }
        }
      `}</style>

      <div className="ops-hud-sticky-bar">
        {/* Row 1: Cash / Cart Status + Desktop controls + Hamburger */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={onPrimaryClick}
            disabled={!onPrimaryClick}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              display: 'flex',
              alignItems: 'baseline',
              gap: '0.45rem',
              flexWrap: 'wrap',
              cursor: onPrimaryClick ? 'pointer' : 'default',
              minWidth: 0,
              textAlign: 'left',
            }}
          >
            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-secondary, #CBD5E1)', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>
              {primaryLabel}
            </span>
            <span
              style={{
                fontSize: '1.18rem',
                fontWeight: 900,
                color: valueColor,
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
              }}
            >
              {primaryValue}
            </span>
            {secondaryTelemetry && (
              <span
                style={{
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  color: 'var(--ops-text-secondary, #CBD5E1)',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '100%',
                }}
              >
                · {secondaryTelemetry}
              </span>
            )}
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
            {desktopExtra && <div className="ops-hud-desktop-only">{desktopExtra}</div>}
            {rightAction}
            <button
              type="button"
              onClick={onOpenMenu}
              aria-label="Abrir menú"
              style={{
                position: 'relative',
                width: '44px',
                height: '44px',
                borderRadius: '10px',
                border: '1px solid var(--ops-border, #243247)',
                backgroundColor: 'var(--ops-chip-bg, #111927)',
                color: 'var(--ops-text, #FFFFFF)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <Menu size={20} strokeWidth={2.2} />
              {menuBadgeCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '4px',
                    right: '4px',
                    minWidth: '16px',
                    height: '16px',
                    padding: '0 4px',
                    borderRadius: '999px',
                    backgroundColor: '#DC2626',
                    color: '#FFFFFF',
                    fontSize: '0.66rem',
                    fontWeight: 900,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {menuBadgeCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Full-width Dynamic Progress Bar with extremes */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.74rem',
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span style={{ color: accentColor, whiteSpace: 'nowrap' }}>
              Avance {pct}% ({safeCompleted}/{safeTotal})
            </span>
            <span style={{ color: 'var(--ops-text-secondary, #CBD5E1)', whiteSpace: 'nowrap' }}>
              Pendiente {pendingPct}% ({pendingCount})
            </span>
          </div>
          <div
            style={{
              width: '100%',
              height: '8px',
              borderRadius: '999px',
              backgroundColor: 'var(--ops-progress-track, #1E293B)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: '999px',
                background: barBackground,
                transition: 'width 0.35s ease, background 0.35s ease',
              }}
            />
          </div>
        </div>
      </div>
    </>
  );
}
