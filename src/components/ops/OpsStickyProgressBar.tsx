'use client';

import React from 'react';

interface OpsStickyProgressBarProps {
  completed: number;
  total: number;
  compact?: boolean;
}

export default function OpsStickyProgressBar({
  completed,
  total,
  compact = false,
}: OpsStickyProgressBarProps) {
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

  return (
    <div
      style={{
        flex: '1 1 260px',
        minWidth: '210px',
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? '3px' : '5px',
        padding: compact ? '0.25rem 0.5rem' : '0.35rem 0.65rem',
        borderRadius: '10px',
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        border: '1px solid var(--ops-border)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
          fontSize: '0.70rem',
          fontWeight: 800,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span style={{ color: accentColor, whiteSpace: 'nowrap' }}>
          Avance {pct}% ({safeCompleted}/{safeTotal})
        </span>
        <span style={{ color: '#94A3B8', whiteSpace: 'nowrap' }}>
          Pendiente {pendingPct}% ({pendingCount})
        </span>
      </div>
      <div
        style={{
          width: '100%',
          height: compact ? '6px' : '8px',
          borderRadius: '999px',
          backgroundColor: '#1E293B',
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
  );
}
