'use client';

import React, { useState, useEffect } from 'react';
import { X, Settings, Save, MapPin } from 'lucide-react';
import { RecogidaConfig } from '@/lib/ops/recogidaWaveEngine';

interface RecogidaSettingsModalProps {
  isOpen: boolean;
  config: RecogidaConfig;
  saving: boolean;
  onClose: () => void;
  onSave: (nextConfig: RecogidaConfig) => Promise<void>;
}

export default function RecogidaSettingsModal({
  isOpen,
  config,
  saving,
  onClose,
  onSave,
}: RecogidaSettingsModalProps) {
  const [capacityStr, setCapacityStr] = useState(String(config.cart_capacity_kg));
  const [readyPctStr, setReadyPctStr] = useState(String(config.ready_threshold_pct));
  const [smallLotStr, setSmallLotStr] = useState(String(config.small_lot_threshold_kg));
  const [radiusStr, setRadiusStr] = useState(String(config.max_cluster_radius_m));
  const [urgentMinStr, setUrgentMinStr] = useState(String(config.urgent_minutes_before));
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCapacityStr(String(config.cart_capacity_kg));
    setReadyPctStr(String(config.ready_threshold_pct));
    setSmallLotStr(String(config.small_lot_threshold_kg));
    setRadiusStr(String(config.max_cluster_radius_m));
    setUrgentMinStr(String(config.urgent_minutes_before));
    setErrorMsg(null);
  }, [isOpen, config]);

  if (!isOpen) return null;

  const calibratedCount = Object.keys(config.bodega_coords || {}).length;

  const handleSave = async () => {
    const cap = parseFloat(capacityStr);
    const pct = parseFloat(readyPctStr);
    const small = parseFloat(smallLotStr);
    const radius = parseFloat(radiusStr);
    const urgent = parseFloat(urgentMinStr);

    if (!Number.isFinite(cap) || cap < 20) {
      setErrorMsg('La capacidad del zorrito debe ser mínimo 20 kg.');
      return;
    }
    if (!Number.isFinite(pct) || pct < 10 || pct > 100) {
      setErrorMsg('El % mínimo listo debe estar entre 10 y 100.');
      return;
    }
    if (!Number.isFinite(small) || small < 1) {
      setErrorMsg('El umbral de menudeo debe ser mínimo 1 kg.');
      return;
    }
    if (!Number.isFinite(radius) || radius < 50) {
      setErrorMsg('El radio anti-zigzag debe ser mínimo 50 metros.');
      return;
    }
    if (!Number.isFinite(urgent) || urgent < 0) {
      setErrorMsg('Los minutos de urgencia no pueden ser negativos.');
      return;
    }

    await onSave({
      ...config,
      cart_capacity_kg: cap,
      ready_threshold_pct: pct,
      small_lot_threshold_kg: small,
      max_cluster_radius_m: radius,
      urgent_minutes_before: urgent,
    });
  };

  const renderField = (label: string, val: string, onChange: (v: string) => void) => (
    <div>
      <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: 'var(--ops-text-muted)', marginBottom: '0.25rem' }}>
        {label}
      </label>
      <input
        type="text"
        inputMode="decimal"
        value={val}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))}
        style={{
          width: '100%',
          height: '44px',
          padding: '0 0.75rem',
          borderRadius: '10px',
          border: '1px solid var(--ops-border)',
          backgroundColor: 'var(--ops-surface)',
          color: 'var(--ops-text)',
          fontSize: '0.95rem',
          fontWeight: 800,
          fontVariantNumeric: 'tabular-nums',
        }}
      />
    </div>
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(2, 6, 23, 0.84)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '440px',
          backgroundColor: 'var(--ops-bg)',
          border: '1px solid var(--ops-border)',
          borderRadius: '16px',
          padding: '1.1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 900, fontSize: '1rem', color: 'var(--ops-text)' }}>
            <Settings size={18} style={{ color: 'var(--ops-primary)' }} />
            Parámetros del Digiturno
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '8px',
              border: '1px solid var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
          {renderField('Capacidad Zorrito (kg)', capacityStr, setCapacityStr)}
          {renderField('% Listo para Salir', readyPctStr, setReadyPctStr)}
          {renderField('Umbral Menudeo (kg)', smallLotStr, setSmallLotStr)}
          {renderField('Radio Anti-Zigzag (m)', radiusStr, setRadiusStr)}
          {renderField('Alerta Urgente (min)', urgentMinStr, setUrgentMinStr)}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '0.55rem 0.7rem',
            borderRadius: '10px',
            backgroundColor: 'var(--ops-pill-done-bg)',
            color: 'var(--ops-pill-done-text)',
            fontSize: '0.78rem',
            fontWeight: 700,
          }}
        >
          <MapPin size={14} /> Bodegas calibradas por GPS: {calibratedCount}
        </div>

        {errorMsg && (
          <div style={{ padding: '0.55rem', borderRadius: '8px', backgroundColor: 'var(--ops-card-danger-bg)', color: 'var(--ops-badge-danger-text)', fontSize: '0.8rem', fontWeight: 700 }}>
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          style={{
            width: '100%',
            minHeight: '52px',
            borderRadius: '12px',
            border: 'none',
            backgroundColor: '#10B981',
            color: '#031810',
            fontWeight: 900,
            fontSize: '0.95rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            cursor: saving ? 'wait' : 'pointer',
            opacity: saving ? 0.65 : 1,
          }}
        >
          <Save size={16} />
          {saving ? 'GUARDANDO...' : 'GUARDAR PARÁMETROS'}
        </button>
      </div>
    </div>
  );
}
