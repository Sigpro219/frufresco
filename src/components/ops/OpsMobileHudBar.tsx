'use client';

import React from 'react';
import { Menu } from 'lucide-react';

interface OpsMobileHudBarProps {
  primaryLabel: string;
  primaryValue: string;
  primaryAccent?: 'green' | 'amber' | 'red' | 'neutral';
  onPrimaryClick?: () => void;
  completed: number;
  total: number;
  desktopExtra?: React.ReactNode;
  rightAction?: React.ReactNode;
  onOpenMenu: () => void;
  menuBadgeCount?: number;
}

export default function OpsMobileHudBar({
  primaryLabel,
  primaryValue,
  primaryAccent = 'green',
  onPrimaryClick,
  completed,
  total,
  desktopExtra,
  rightAction,
  onOpenMenu,
  menuBadgeCount = 0,
}: OpsMobileHudBarProps) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const safeCompleted = Math.min(safeTotal, Math.max(0, Number(completed) || 0));
  const pct = safeTotal > 0 ? Math.min(100, Math.round((safeCompleted / safeTotal) * 100)) : 0;

  let progressColor = '#F59E0B';
  if (pct === 100 && safeTotal > 0) progressColor = '#10B981';
  else if (pct >= 70) progressColor = '#10B981';
  else if (pct < 34) progressColor = '#FB923C';

  const valueColor =
    primaryAccent === 'red'
      ? '#FCA5A5'
      : primaryAccent === 'amber'
        ? '#FDE68A'
        : primaryAccent === 'green'
          ? '#34D399'
          : '#FFFFFF';

  return (
    <>
      <style>{`
        .ops-hud-sticky-bar {
          position: sticky;
          top: 0;
          z-index: 50;
          height: 52px;
          background-color: #070B12;
          border-bottom: 1px solid #243247;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.5rem;
          padding: 0 0.55rem 0 0.85rem;
        }
        .ops-hud-desktop-only {
          display: none;
        }
        @media (min-width: 768px) {
          .ops-hud-sticky-bar {
            top: 60px;
            padding: 0 1.25rem;
          }
          .ops-hud-desktop-only {
            display: flex;
            align-items: center;
            gap: 0.5rem;
          }
        }
      `}</style>

      <div className="ops-hud-sticky-bar">
        <button
          type="button"
          onClick={onPrimaryClick}
          disabled={!onPrimaryClick}
          style={{
            background: 'none',
            border: 'none',
            padding: '0.2rem 0',
            display: 'flex',
            alignItems: 'baseline',
            gap: '0.45rem',
            cursor: onPrimaryClick ? 'pointer' : 'default',
            minWidth: 0,
            textAlign: 'left',
          }}
        >
          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#CBD5E1', textTransform: 'uppercase', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>
            {primaryLabel}
          </span>
          <span
            style={{
              fontSize: '1.12rem',
              fontWeight: 900,
              color: valueColor,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            }}
          >
            {primaryValue}
          </span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          {desktopExtra && <div className="ops-hud-desktop-only">{desktopExtra}</div>}

          <span
            style={{
              padding: '0.25rem 0.55rem',
              borderRadius: '999px',
              backgroundColor: '#111927',
              border: '1px solid #243247',
              color: '#FFFFFF',
              fontSize: '0.78rem',
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            }}
          >
            {safeCompleted}/{safeTotal} · {pct}%
          </span>

          {rightAction}

          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Abrir menú"
            style={{
              position: 'relative',
              width: '48px',
              height: '48px',
              borderRadius: '10px',
              border: '1px solid #243247',
              backgroundColor: '#111927',
              color: '#FFFFFF',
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
                  top: '6px',
                  right: '6px',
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

        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: '3px',
            backgroundColor: '#1E293B',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              backgroundColor: progressColor,
              transition: 'width 0.3s ease, background-color 0.3s ease',
            }}
          />
        </div>
      </div>
    </>
  );
}
