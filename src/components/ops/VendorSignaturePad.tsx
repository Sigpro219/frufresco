'use client';

import React, { useRef, useState, useEffect } from 'react';
import { PenTool, RotateCcw, CheckCircle2, X } from 'lucide-react';

interface VendorSignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
  defaultOpen?: boolean;
  capturedLabel?: string;
  emptyButtonLabel?: string;
  modalTitle?: string;
  placeholderLabel?: string;
}

export default function VendorSignaturePad({
  value,
  onChange,
  disabled = false,
  defaultOpen = false,
  capturedLabel = 'Firma vendedor capturada (cambiar)',
  emptyButtonLabel = '+ Firma vendedor (opcional)',
  modalTitle = 'Firma del vendedor en plaza (opcional)',
  placeholderLabel = 'Firma del vendedor aquí',
}: VendorSignaturePadProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [hasStroke, setHasStroke] = useState(false);

  useEffect(() => {
    setIsOpen(defaultOpen);
  }, [defaultOpen]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const movedRef = useRef(false);

  const initCanvasSurface = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  useEffect(() => {
    if (!isOpen) return;
    initCanvasSurface();
    if (value) {
      setHasStroke(true);
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        };
        img.src = value;
      }
    } else {
      setHasStroke(false);
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pos = getPointerPos(e);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    drawingRef.current = true;
    movedRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    movedRef.current = true;
    if (!hasStroke) setHasStroke(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
    if (movedRef.current && canvasRef.current) {
      onChange(canvasRef.current.toDataURL('image/png'));
    }
    movedRef.current = false;
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = false;
    movedRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
  };

  const handleClear = () => {
    initCanvasSurface();
    setHasStroke(false);
    movedRef.current = false;
    onChange(null);
  };

  return (
    <div style={{ marginTop: '0.25rem' }}>
      {!isOpen ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setIsOpen(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              border: value ? '1px solid rgba(16, 185, 129, 0.45)' : '1px dashed var(--ops-border)',
              backgroundColor: value ? 'rgba(16, 185, 129, 0.12)' : 'transparent',
              color: value ? '#10B981' : 'var(--ops-text-muted)',
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: disabled ? 'not-allowed' : 'pointer',
            }}
          >
            {value ? <CheckCircle2 size={14} /> : <PenTool size={14} />}
            <span>{value ? capturedLabel : emptyButtonLabel}</span>
          </button>

          {value && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(null)}
              title="Quitar firma"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '0.4rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'transparent',
                color: 'var(--ops-text-muted)',
                fontSize: '0.72rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <X size={12} /> Quitar
            </button>
          )}
        </div>
      ) : (
        <div
          style={{
            padding: '0.75rem',
            borderRadius: '12px',
            border: '1px solid var(--ops-border)',
            backgroundColor: 'var(--ops-surface)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--ops-text-muted)' }}>
              {modalTitle}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--ops-text-muted)',
                cursor: 'pointer',
                padding: '2px',
              }}
              title="Cerrar pad de firma"
            >
              <X size={15} />
            </button>
          </div>

          <div style={{ position: 'relative', width: '100%' }}>
            <canvas
              ref={canvasRef}
              width={320}
              height={180}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              style={{
                touchAction: 'none',
                width: '100%',
                height: '180px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                backgroundColor: '#FFFFFF',
                cursor: 'crosshair',
                display: 'block',
              }}
            />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                padding: '0 1.25rem 30px',
              }}
            >
              {!hasStroke && !value && (
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    color: '#94A3B8',
                    textAlign: 'center',
                    marginBottom: '6px',
                  }}
                >
                  {placeholderLabel}
                </span>
              )}
              <div
                style={{
                  borderBottom: '1.5px dashed #CBD5E1',
                  width: '100%',
                }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={handleClear}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '0.45rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.76rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <RotateCcw size={13} /> Limpiar
            </button>
            <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--ops-text-muted)' }}>
              {hasStroke || value ? 'Firma guardada automáticamente' : 'Dibuja con el dedo'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
