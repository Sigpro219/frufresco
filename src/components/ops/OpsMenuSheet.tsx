'use client';

import React from 'react';
import { X } from 'lucide-react';

export interface OpsMenuAction {
  id: string;
  label: string;
  sublabel?: string;
  icon: React.ReactNode;
  accent?: 'green' | 'amber' | 'red' | 'default';
  badge?: string | number;
  onClick: () => void;
}

interface OpsMenuSheetProps {
  isOpen: boolean;
  title: string;
  onClose: () => void;
  topSlot?: React.ReactNode;
  actions: OpsMenuAction[];
}

export default function OpsMenuSheet({
  isOpen,
  title,
  onClose,
  topSlot,
  actions,
}: OpsMenuSheetProps) {
  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(2, 6, 23, 0.82)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
    >
      <style>{`
        .ops-menu-sheet-panel {
          width: 100%;
          max-width: 520px;
          max-height: 88vh;
          overflow-y: auto;
          background-color: var(--ops-hud-bg, #070B12);
          border-top: 1.5px solid var(--ops-border, #243247);
          border-top-left-radius: 20px;
          border-top-right-radius: 20px;
          padding: 0.9rem 1rem calc(1.25rem + env(safe-area-inset-bottom));
          display: flex;
          flex-direction: column;
          gap: 0.65rem;
        }
        @media (min-width: 768px) {
          .ops-menu-sheet-panel {
            margin: auto;
            border: 1.5px solid var(--ops-border, #243247);
            border-radius: 18px;
          }
        }
      `}</style>
      <div className="ops-menu-sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ width: '40px', height: '4px', borderRadius: '999px', backgroundColor: 'var(--ops-border, #334155)', margin: '0 auto 0.25rem' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <span style={{ fontSize: '1.05rem', fontWeight: 900, color: 'var(--ops-text, #FFFFFF)' }}>{title}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar menú"
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              border: '1px solid var(--ops-border, #243247)',
              backgroundColor: 'var(--ops-chip-bg, #111927)',
              color: 'var(--ops-text, #FFFFFF)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {topSlot && <div>{topSlot}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          {actions.map((act) => {
            const borderColor =
              act.accent === 'green'
                ? 'rgba(16, 185, 129, 0.5)'
                : act.accent === 'amber'
                  ? 'rgba(245, 158, 11, 0.5)'
                  : act.accent === 'red'
                    ? 'rgba(239, 68, 68, 0.5)'
                    : 'var(--ops-border, #243247)';
            const iconColor =
              act.accent === 'green'
                ? 'var(--ops-text-stock, #34D399)'
                : act.accent === 'amber'
                  ? 'var(--ops-pill-partial-text, #FDE68A)'
                  : act.accent === 'red'
                    ? 'var(--ops-badge-danger-text, #FCA5A5)'
                    : 'var(--ops-text-secondary, #CBD5E1)';

            return (
              <button
                key={act.id}
                type="button"
                onClick={() => {
                  onClose();
                  act.onClick();
                }}
                style={{
                  width: '100%',
                  minHeight: '52px',
                  padding: '0.65rem 0.9rem',
                  borderRadius: '12px',
                  border: `1.5px solid ${borderColor}`,
                  backgroundColor: 'var(--ops-chip-bg, #111927)',
                  color: 'var(--ops-text, #FFFFFF)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                  <span style={{ color: iconColor, display: 'inline-flex', flexShrink: 0 }}>{act.icon}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.92rem', fontWeight: 800, color: 'var(--ops-text, #FFFFFF)' }}>{act.label}</div>
                    {act.sublabel && (
                      <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--ops-text-secondary, #CBD5E1)', marginTop: '1px' }}>
                        {act.sublabel}
                      </div>
                    )}
                  </div>
                </div>
                {act.badge !== undefined && (
                  <span
                    style={{
                      padding: '0.2rem 0.55rem',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(16, 185, 129, 0.16)',
                      color: 'var(--ops-text-stock, #34D399)',
                      fontSize: '0.76rem',
                      fontWeight: 900,
                      fontVariantNumeric: 'tabular-nums',
                      flexShrink: 0,
                    }}
                  >
                    {act.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
