'use client';

import React from 'react';
import { Flame, CheckCircle2, Clock, MapPin, Scale, ArrowRight, Package, User } from 'lucide-react';
import {
  PickupWave,
  RecogidaConfig,
  resolveBodegaAndPuesto,
  parseBuyerFromNotes,
} from '@/lib/ops/recogidaWaveEngine';

interface PickupWaveCardProps {
  wave: PickupWave;
  config: RecogidaConfig;
  claiming: boolean;
  hasActiveTrip: boolean;
  onClaimWave: (wave: PickupWave) => void;
}

export default function PickupWaveCard({
  wave,
  config,
  claiming,
  hasActiveTrip,
  onClaimWave,
}: PickupWaveCardProps) {
  const isUrgent = wave.maturity === 'urgent';
  const isReady = wave.maturity === 'ready';

  const borderColor = isUrgent
    ? 'rgba(245, 158, 11, 0.55)'
    : isReady
      ? 'rgba(16, 185, 129, 0.5)'
      : 'var(--ops-border)';

  const badgeBg = isUrgent
    ? 'rgba(245, 158, 11, 0.16)'
    : isReady
      ? 'rgba(16, 185, 129, 0.15)'
      : 'rgba(148, 163, 184, 0.14)';

  const badgeColor = isUrgent ? 'var(--ops-badge-warn-text)' : isReady ? 'var(--ops-text-stock)' : 'var(--ops-text-muted)';
  const badgeText = isUrgent
    ? 'URGENTE'
    : isReady
      ? 'LISTO PARA SALIR'
      : 'ACUMULANDO';

  const previewItems = wave.items.slice(0, 4);
  const extraCount = Math.max(0, wave.items.length - previewItems.length);

  return (
    <div
      style={{
        backgroundColor: 'var(--ops-surface)',
        border: `1.5px solid ${borderColor}`,
        borderRadius: '14px',
        padding: '0.9rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.65rem',
      }}
    >
      {/* Top row: Maturity badge + Weight vs Capacity */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '0.25rem 0.6rem',
            borderRadius: '999px',
            backgroundColor: badgeBg,
            color: badgeColor,
            fontSize: '0.75rem',
            fontWeight: 800,
            letterSpacing: '0.02em',
          }}
        >
          {isUrgent ? <Flame size={13} /> : isReady ? <CheckCircle2 size={13} /> : <Clock size={13} />}
          {badgeText}
        </span>

        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '0.88rem',
            fontWeight: 800,
            color: 'var(--ops-text)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <Scale size={14} style={{ color: badgeColor }} />
          {wave.totalKg} / {config.cart_capacity_kg} kg ({wave.fillPct}%)
        </span>
      </div>

      {/* Bodega & Puestos */}
      <div>
        <div style={{ fontSize: '1.12rem', fontWeight: 900, color: 'var(--ops-text)', lineHeight: 1.25 }}>
          {wave.label.toUpperCase()}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            marginTop: '0.25rem',
            fontSize: '0.82rem',
            color: 'var(--ops-text-muted)',
            fontWeight: 600,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <MapPin size={13} style={{ color: 'var(--ops-primary)' }} />
            {wave.puestoRangeLabel}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Package size={13} />
            {wave.itemCount} {wave.itemCount === 1 ? 'producto' : 'productos'}
          </span>
        </div>
      </div>

      {/* Mini capacity bar */}
      <div
        style={{
          width: '100%',
          height: '6px',
          borderRadius: '999px',
          backgroundColor: 'rgba(148, 163, 184, 0.16)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${wave.fillPct}%`,
            height: '100%',
            borderRadius: '999px',
            backgroundColor: badgeColor,
            transition: 'width 0.3s ease',
          }}
        />
      </div>

      {/* Items preview */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
        {previewItems.map((item) => {
          const loc = resolveBodegaAndPuesto(item);
          const buyer = parseBuyerFromNotes(item.notes);
          const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
          return (
            <div
              key={item.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.4rem 0.55rem',
                borderRadius: '8px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: '0.92rem',
                    fontWeight: 800,
                    color: 'var(--ops-text)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {acct ? `${acct} ` : ''}{(item.product?.name || 'PRODUCTO').toUpperCase()}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    fontSize: '0.74rem',
                    color: 'var(--ops-text-muted)',
                    marginTop: '1px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ color: 'var(--ops-text-stock)', fontWeight: 700 }}>{loc.puestoLabel}</span>
                  <span>· {item.provider?.name || 'Proveedor'}</span>
                  {buyer && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <User size={11} /> {buyer}
                    </span>
                  )}
                </div>
              </div>
              <div
                style={{
                  fontSize: '0.95rem',
                  fontWeight: 900,
                  color: 'var(--ops-primary)',
                  fontVariantNumeric: 'tabular-nums',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.quantity} {item.purchase_unit || 'Kg'}
              </div>
            </div>
          );
        })}
        {extraCount > 0 && (
          <div style={{ fontSize: '0.76rem', color: 'var(--ops-text-muted)', fontWeight: 700, paddingLeft: '0.25rem' }}>
            + {extraCount} {extraCount === 1 ? 'ítem más en este viaje' : 'ítems más en este viaje'}
          </div>
        )}
      </div>

      {/* Claim CTA */}
      <button
        type="button"
        disabled={claiming || hasActiveTrip}
        onClick={() => onClaimWave(wave)}
        style={{
          width: '100%',
          minHeight: '56px',
          borderRadius: '12px',
          backgroundColor: hasActiveTrip ? 'var(--ops-chip-bg)' : '#10B981',
          color: hasActiveTrip ? 'var(--ops-text-muted)' : '#031810',
          border: hasActiveTrip ? '1px solid var(--ops-border)' : 'none',
          fontSize: '1rem',
          fontWeight: 900,
          letterSpacing: '0.02em',
          cursor: claiming || hasActiveTrip ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.5rem',
          opacity: claiming ? 0.65 : 1,
        }}
      >
        <span>{claiming ? 'ASIGNANDO VIAJE...' : hasActiveTrip ? 'TERMINA TU VIAJE ACTIVO PRIMERO' : 'TOMAR VIAJE'}</span>
        {!hasActiveTrip && !claiming && <ArrowRight size={18} />}
      </button>
    </div>
  );
}
