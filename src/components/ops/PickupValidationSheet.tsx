'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Camera,
  Phone,
  MapPin,
  ArrowLeft,
  PackageX,
  ThumbsDown,
  HelpCircle,
} from 'lucide-react';
import {
  RecogidaPurchase,
  resolveBodegaAndPuesto,
  parseBuyerFromNotes,
} from '@/lib/ops/recogidaWaveEngine';

interface PickupValidationSheetProps {
  purchase: RecogidaPurchase | null;
  processing: boolean;
  onClose: () => void;
  onConfirmLoad: (params: {
    purchase: RecogidaPurchase;
    qty: number;
    quality: 'green' | 'yellow';
    notes: string;
  }) => Promise<void>;
  onConfirmReject: (params: {
    purchase: RecogidaPurchase;
    reason: string;
    notes: string;
    file: File;
  }) => Promise<void>;
}

const REJECTION_REASONS = [
  { id: 'Producto no disponible / Escaso', label: 'No hay producto / Escaso', icon: PackageX },
  { id: 'Mala calidad / Dañado', label: 'Mala calidad / Dañado', icon: ThumbsDown },
  { id: 'Precio distinto / Rechazo proveedor', label: 'Proveedor no despacha', icon: AlertTriangle },
];

export default function PickupValidationSheet({
  purchase,
  processing,
  onClose,
  onConfirmLoad,
  onConfirmReject,
}: PickupValidationSheetProps) {
  const [qtyStr, setQtyStr] = useState('');
  const [quality, setQuality] = useState<'green' | 'yellow' | 'red'>('green');
  const [notes, setNotes] = useState('');
  const [showRejectView, setShowRejectView] = useState(false);
  const [selectedReason, setSelectedReason] = useState('');
  const [customReason, setCustomReason] = useState('');
  const [rejectionFile, setRejectionFile] = useState<File | null>(null);
  const [rejectionPreview, setRejectionPreview] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!purchase) return;
    const isEditingLoaded = Boolean(purchase.pickup_loaded_at);
    const initialQty = isEditingLoaded
      ? Number(purchase.picked_up_quantity || purchase.quantity || 0)
      : Number(purchase.quantity || 0);
    setQtyStr(String(initialQty));
    setQuality(purchase.quality_status === 'yellow' ? 'yellow' : 'green');
    setNotes(purchase.quality_notes || '');
    setShowRejectView(false);
    setSelectedReason('');
    setCustomReason('');
    setRejectionFile(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setRejectionPreview(null);
    setLocalError(null);
  }, [purchase]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  if (!purchase) return null;

  const loc = resolveBodegaAndPuesto(purchase);
  const buyer = parseBuyerFromNotes(purchase.notes);
  const acct = purchase.product?.accounting_id ? `#${purchase.product.accounting_id}` : '';
  const maxPending = Number(purchase.quantity || 0);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextUrl;
    setRejectionFile(file);
    setRejectionPreview(nextUrl);
    setLocalError(null);
  };

  const handleSubmitLoad = async () => {
    setLocalError(null);
    const parsed = parseFloat(qtyStr.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setLocalError('Ingresa una cantidad mayor a 0.');
      return;
    }
    if (parsed > maxPending + 0.01) {
      setLocalError(`No puedes cargar más de lo pendiente (${maxPending} ${purchase.purchase_unit || 'Kg'}).`);
      return;
    }
    if (quality === 'yellow' && !notes.trim()) {
      setLocalError('Escribe una observación breve para la novedad amarilla.');
      return;
    }
    await onConfirmLoad({
      purchase,
      qty: parsed,
      quality: quality === 'yellow' ? 'yellow' : 'green',
      notes: notes.trim(),
    });
  };

  const handleSubmitReject = async () => {
    setLocalError(null);
    const finalReason = selectedReason === '__OTHER__' ? customReason.trim() : selectedReason;
    if (!finalReason) {
      setLocalError('Selecciona o escribe el motivo del rechazo.');
      return;
    }
    if (!rejectionFile) {
      setLocalError('La foto de evidencia es obligatoria para rechazar.');
      return;
    }
    await onConfirmReject({
      purchase,
      reason: finalReason,
      notes: notes.trim(),
      file: rejectionFile,
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(2, 6, 23, 0.84)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          maxHeight: '92vh',
          overflowY: 'auto',
          backgroundColor: 'var(--ops-surface)',
          borderTopLeftRadius: '20px',
          borderTopRightRadius: '20px',
          border: '1.5px solid var(--ops-border)',
          padding: '1rem 1rem calc(1.4rem + env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: 'var(--ops-text)', lineHeight: 1.2 }}>
              {acct ? `${acct} ` : ''}{(purchase.product?.name || 'PRODUCTO').toUpperCase()}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '0.25rem 0.65rem',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(245, 158, 11, 0.14)',
                  border: '1px solid rgba(245, 158, 11, 0.4)',
                  color: '#F59E0B',
                  fontSize: '0.84rem',
                  fontWeight: 800,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                Por recoger: {maxPending} {purchase.purchase_unit || 'Kg'}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: 'var(--ops-text-stock)',
                }}
              >
                <MapPin size={13} /> {loc.bodegaLabel} · {loc.puestoLabel}
              </span>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--ops-text-muted)', marginTop: '0.25rem' }}>
              {purchase.provider?.name || 'Proveedor'} {buyer ? `· Compró: ${buyer}` : ''}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              border: '1px solid var(--ops-border)',
              backgroundColor: 'var(--ops-chip-bg)',
              color: 'var(--ops-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Provider quick call */}
        {purchase.provider?.contact_phone && (
          <a
            href={`tel:${purchase.provider.contact_phone}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              alignSelf: 'flex-start',
              padding: '0.4rem 0.75rem',
              borderRadius: '8px',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              backgroundColor: 'rgba(16, 185, 129, 0.1)',
              color: 'var(--ops-text-stock)',
              fontSize: '0.8rem',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Phone size={14} /> Llamar a {purchase.provider.name || 'proveedor'} ({purchase.provider.contact_phone})
          </a>
        )}

        {!showRejectView ? (
          <>
            {/* Quantity input (text + inputMode decimal, NO type="number") */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.35rem' }}>
                CANTIDAD CARGADA ({purchase.purchase_unit || 'Kg'})
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={qtyStr}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9.,]/g, '');
                  setQtyStr(v);
                }}
                style={{
                  width: '100%',
                  height: '54px',
                  padding: '0 0.9rem',
                  borderRadius: '12px',
                  border: '1.5px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-surface)',
                  color: 'var(--ops-text)',
                  fontSize: '1.25rem',
                  fontWeight: 900,
                  fontVariantNumeric: 'tabular-nums',
                }}
              />
            </div>

            {/* Quality semaphore */}
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.35rem' }}>
                ESTADO DE CALIDAD
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => {
                    setQuality('green');
                    setShowRejectView(false);
                    setLocalError(null);
                  }}
                  style={{
                    minHeight: '52px',
                    borderRadius: '12px',
                    border: `2px solid ${quality === 'green' ? '#10B981' : 'var(--ops-border)'}`,
                    backgroundColor: quality === 'green' ? 'rgba(16, 185, 129, 0.16)' : 'var(--ops-surface)',
                    color: quality === 'green' ? 'var(--ops-text-stock)' : 'var(--ops-text)',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    cursor: 'pointer',
                  }}
                >
                  <CheckCircle2 size={16} /> Conforme
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuality('yellow');
                    setShowRejectView(false);
                    setLocalError(null);
                  }}
                  style={{
                    minHeight: '52px',
                    borderRadius: '12px',
                    border: `2px solid ${quality === 'yellow' ? '#F59E0B' : 'var(--ops-border)'}`,
                    backgroundColor: quality === 'yellow' ? 'rgba(245, 158, 11, 0.16)' : 'var(--ops-surface)',
                    color: quality === 'yellow' ? 'var(--ops-badge-warn-text)' : 'var(--ops-text)',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    cursor: 'pointer',
                  }}
                >
                  <AlertTriangle size={16} /> Novedad
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuality('red');
                    setShowRejectView(true);
                    setLocalError(null);
                  }}
                  style={{
                    minHeight: '52px',
                    borderRadius: '12px',
                    border: '2px solid rgba(239, 68, 68, 0.45)',
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    color: 'var(--ops-badge-danger-text)',
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    cursor: 'pointer',
                  }}
                >
                  <XCircle size={16} /> Rechazar
                </button>
              </div>
            </div>

            {quality === 'yellow' && (
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-badge-warn-text)', marginBottom: '0.3rem' }}>
                  OBSERVACIÓN DE CALIDAD *
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Describe la novedad (ej. madurez alta, golpe leve)..."
                  style={{
                    width: '100%',
                    padding: '0.65rem',
                    borderRadius: '10px',
                    border: '1px solid #F59E0B',
                    backgroundColor: 'var(--ops-surface)',
                    color: 'var(--ops-text)',
                    fontSize: '0.9rem',
                  }}
                />
              </div>
            )}

            {localError && (
              <div style={{ padding: '0.6rem 0.75rem', borderRadius: '10px', backgroundColor: 'rgba(239, 68, 68, 0.14)', color: 'var(--ops-badge-danger-text)', fontSize: '0.82rem', fontWeight: 700 }}>
                {localError}
              </div>
            )}

            <button
              type="button"
              disabled={processing}
              onClick={handleSubmitLoad}
              style={{
                width: '100%',
                minHeight: '56px',
                borderRadius: '14px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#031810',
                fontSize: '1.05rem',
                fontWeight: 900,
                cursor: processing ? 'wait' : 'pointer',
                opacity: processing ? 0.65 : 1,
              }}
            >
              {processing ? 'GUARDANDO...' : 'CARGADO EN ZORRITO'}
            </button>
          </>
        ) : (
          /* Rejection view with mandatory back-camera photo and zero bypass */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <button
              type="button"
              onClick={() => {
                setShowRejectView(false);
                setQuality('green'); // Poka-Yoke: reset quality so user cannot bypass photo requirement
                setLocalError(null);
              }}
              style={{
                alignSelf: 'flex-start',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0.4rem 0.7rem',
                borderRadius: '8px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-surface)',
                color: 'var(--ops-text)',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={14} /> Volver a Validación
            </button>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 800, color: 'var(--ops-badge-danger-text)' }}>
                MOTIVO DEL RECHAZO *
              </label>
              {REJECTION_REASONS.map((r) => {
                const Icon = r.icon;
                const active = selectedReason === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedReason(r.id)}
                    style={{
                      minHeight: '48px',
                      padding: '0.6rem 0.85rem',
                      borderRadius: '10px',
                      border: `1.5px solid ${active ? '#EF4444' : 'var(--ops-border)'}`,
                      backgroundColor: active ? 'rgba(239, 68, 68, 0.16)' : 'var(--ops-surface)',
                      color: 'var(--ops-text)',
                      fontSize: '0.88rem',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <Icon size={16} style={{ color: 'var(--ops-badge-danger-text)' }} /> {r.label}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSelectedReason('__OTHER__')}
                style={{
                  minHeight: '48px',
                  padding: '0.6rem 0.85rem',
                  borderRadius: '10px',
                  border: `1.5px solid ${selectedReason === '__OTHER__' ? '#EF4444' : 'var(--ops-border)'}`,
                  backgroundColor: selectedReason === '__OTHER__' ? 'rgba(239, 68, 68, 0.16)' : 'var(--ops-surface)',
                  color: 'var(--ops-text)',
                  fontSize: '0.88rem',
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <HelpCircle size={16} style={{ color: 'var(--ops-badge-danger-text)' }} /> Otro motivo
              </button>

              {selectedReason === '__OTHER__' && (
                <input
                  type="text"
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Escribe el motivo exacto..."
                  style={{
                    width: '100%',
                    height: '46px',
                    padding: '0 0.75rem',
                    borderRadius: '10px',
                    border: '1px solid #EF4444',
                    backgroundColor: 'var(--ops-surface)',
                    color: 'var(--ops-text)',
                    fontSize: '0.9rem',
                  }}
                />
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: 'var(--ops-badge-danger-text)', marginBottom: '0.35rem' }}>
                FOTO OBLIGATORIA DE EVIDENCIA *
              </label>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  minHeight: '52px',
                  borderRadius: '12px',
                  border: '1.5px dashed rgba(239, 68, 68, 0.6)',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  color: 'var(--ops-badge-danger-text)',
                  fontWeight: 800,
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                }}
              >
                <Camera size={18} />
                <span>{rejectionFile ? 'Cambiar foto tomada' : 'Tomar foto con cámara'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  style={{ display: 'none' }}
                />
              </label>
              {rejectionPreview && (
                <img
                  src={rejectionPreview}
                  alt="Evidencia rechazo"
                  style={{ width: '100%', maxHeight: '160px', objectFit: 'cover', borderRadius: '10px', marginTop: '0.5rem' }}
                />
              )}
            </div>

            {localError && (
              <div style={{ padding: '0.6rem 0.75rem', borderRadius: '10px', backgroundColor: 'rgba(239, 68, 68, 0.14)', color: 'var(--ops-badge-danger-text)', fontSize: '0.82rem', fontWeight: 700 }}>
                {localError}
              </div>
            )}

            <button
              type="button"
              disabled={processing}
              onClick={handleSubmitReject}
              style={{
                width: '100%',
                minHeight: '54px',
                borderRadius: '14px',
                border: 'none',
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                fontSize: '1rem',
                fontWeight: 900,
                cursor: processing ? 'wait' : 'pointer',
                opacity: processing ? 0.65 : 1,
              }}
            >
              {processing ? 'ENVIANDO RECHAZO...' : 'CONFIRMAR RECHAZO Y REABRIR COMPRA'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
