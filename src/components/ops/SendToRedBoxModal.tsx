'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertOctagon, Search, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  RED_BOX_REASON_LABELS,
  RED_BOX_STAGE_LABELS,
  RedBoxOriginStage,
  RedBoxReason,
  RedBoxStage,
  UPSTREAM_STAGE_MAP,
} from '@/lib/ops/redBoxEngine';

interface ProductOption {
  id: string;
  name: string;
  accounting_id?: string | number | null;
  unit_of_measure?: string | null;
}

interface SendToRedBoxModalProps {
  isOpen: boolean;
  originStage: RedBoxOriginStage;
  defaultProductId?: string;
  defaultProductName?: string;
  defaultQuantity?: number;
  defaultUnit?: string;
  orderId?: string | null;
  orderItemId?: string | null;
  purchaseId?: string | null;
  providerId?: string | null;
  warehouseId?: string | null;
  billingReturnId?: string | null;
  pqrId?: string | null;
  quarantineFromAvailableStock?: boolean;
  isSandbox?: boolean;
  onClose: () => void;
  onSuccess?: (item: Record<string, unknown>) => void;
}

export default function SendToRedBoxModal({
  isOpen,
  originStage,
  defaultProductId,
  defaultProductName,
  defaultQuantity,
  defaultUnit,
  orderId,
  orderItemId,
  purchaseId,
  providerId,
  warehouseId,
  billingReturnId,
  pqrId,
  quarantineFromAvailableStock,
  isSandbox,
  onClose,
  onSuccess,
}: SendToRedBoxModalProps) {
  const allowedTargets = UPSTREAM_STAGE_MAP[originStage] || [];
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [productId, setProductId] = useState(defaultProductId || '');
  const [targetStage, setTargetStage] = useState<RedBoxStage>(allowedTargets[0] || 'compras');
  const [quantity, setQuantity] = useState(defaultQuantity ? String(defaultQuantity) : '');
  const [unit, setUnit] = useState(defaultUnit || 'Kg');
  const [reason, setReason] = useState<RedBoxReason>('calidad_fuera_estandar');
  const [notes, setNotes] = useState('');
  const [quarantineStock, setQuarantineStock] = useState(
    quarantineFromAvailableStock ?? ['alistar', 'inventario', 'recepcion'].includes(originStage)
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setProductId(defaultProductId || '');
    setQuantity(defaultQuantity ? String(defaultQuantity) : '');
    setUnit(defaultUnit || 'Kg');
    setTargetStage((UPSTREAM_STAGE_MAP[originStage] || [])[0] || 'compras');
    setReason('calidad_fuera_estandar');
    setNotes('');
    setErrorMsg(null);
    setQuarantineStock(
      quarantineFromAvailableStock ?? ['alistar', 'inventario', 'recepcion'].includes(originStage)
    );
  }, [
    isOpen,
    originStage,
    defaultProductId,
    defaultQuantity,
    defaultUnit,
    quarantineFromAvailableStock,
  ]);

  useEffect(() => {
    if (!isOpen || defaultProductId || products.length > 0) return;
    let cancelled = false;
    supabase
      .from('products')
      .select('id, name, accounting_id, unit_of_measure')
      .eq('is_active', true)
      .order('name', { ascending: true })
      .limit(400)
      .then(({ data }) => {
        if (!cancelled && data) {
          setProducts(data as ProductOption[]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, defaultProductId, products.length]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 60);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          String(p.accounting_id || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [products, productSearch]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = parseFloat(quantity.replace(',', '.'));
    if (!productId) {
      setErrorMsg('Selecciona un producto.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErrorMsg('Ingresa una cantidad mayor a 0.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/ops/red-box', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          productId,
          quantity: qtyNum,
          unit,
          originStage,
          targetUpstreamStage: targetStage,
          reason,
          notes: notes.trim() || null,
          orderId: orderId || null,
          orderItemId: orderItemId || null,
          purchaseId: purchaseId || null,
          providerId: providerId || null,
          warehouseId: warehouseId || null,
          billingReturnId: billingReturnId || null,
          pqrId: pqrId || null,
          quarantineFromAvailableStock: quarantineStock,
          isSandbox: Boolean(isSandbox),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || `Error enviando a Caja Roja (HTTP ${res.status}).`);
        return;
      }
      onSuccess?.(json.item);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error de red.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 220,
        backgroundColor: 'rgba(0, 0, 0, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: '100%',
          maxWidth: '480px',
          maxHeight: '90vh',
          overflowY: 'auto',
          borderRadius: '18px',
          border: '2px solid #EF4444',
          backgroundColor: 'var(--ops-surface)',
          color: 'var(--ops-text)',
          padding: '1.1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#EF4444', fontWeight: 900, fontSize: '1rem' }}>
            <AlertOctagon size={20} />
            <span>ENVIAR A CAJA ROJA ({RED_BOX_STAGE_LABELS[originStage].toUpperCase()})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              border: '1px solid var(--ops-border)',
              backgroundColor: 'var(--ops-chip-bg)',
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

        {defaultProductId ? (
          <div
            style={{
              padding: '0.6rem 0.75rem',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-chip-bg)',
              border: '1px solid var(--ops-border)',
              fontWeight: 800,
              fontSize: '0.9rem',
            }}
          >
            {defaultProductName || 'Producto seleccionado'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            <div style={{ position: 'relative' }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  left: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--ops-text-muted)',
                }}
              />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Buscar producto o #ID..."
                style={{
                  width: '100%',
                  padding: '0.55rem 0.65rem 0.55rem 2rem',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-chip-bg)',
                  color: 'var(--ops-text)',
                  fontSize: '0.86rem',
                }}
              />
            </div>
            <select
              value={productId}
              onChange={(e) => {
                const id = e.target.value;
                setProductId(id);
                const found = products.find((p) => p.id === id);
                if (found?.unit_of_measure && !defaultUnit) {
                  setUnit(found.unit_of_measure);
                }
              }}
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '0.5rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontWeight: 700,
                fontSize: '0.86rem',
              }}
            >
              <option value="">Selecciona producto...</option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.accounting_id ? `#${p.accounting_id} ` : ''}
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.25rem' }}>
              CANTIDAD
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.'))}
              placeholder="Ej: 5"
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '0.5rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.9rem',
                fontWeight: 800,
              }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.25rem' }}>
              UNIDAD
            </label>
            <input
              type="text"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '0.5rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.9rem',
                fontWeight: 800,
              }}
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.25rem' }}>
              ESCALAR A
            </label>
            <select
              value={targetStage}
              onChange={(e) => setTargetStage(e.target.value as RedBoxStage)}
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '0.5rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontWeight: 700,
                fontSize: '0.86rem',
              }}
            >
              {allowedTargets.map((st) => (
                <option key={st} value={st}>
                  {RED_BOX_STAGE_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '0.25rem' }}>
              CAUSAL
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as RedBoxReason)}
              style={{
                width: '100%',
                minHeight: '44px',
                padding: '0.5rem 0.65rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontWeight: 700,
                fontSize: '0.86rem',
              }}
            >
              {(Object.keys(RED_BOX_REASON_LABELS) as RedBoxReason[]).map((r) => (
                <option key={r} value={r}>
                  {RED_BOX_REASON_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Observación de piso (opcional)..."
          rows={2}
          style={{
            width: '100%',
            padding: '0.55rem 0.65rem',
            borderRadius: '10px',
            border: '1px solid var(--ops-border)',
            backgroundColor: 'var(--ops-chip-bg)',
            color: 'var(--ops-text)',
            fontSize: '0.85rem',
          }}
        />

        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={quarantineStock}
            onChange={(e) => setQuarantineStock(e.target.checked)}
          />
          <span>Descontar del stock disponible (Cuarentena)</span>
        </label>

        {errorMsg && (
          <div style={{ padding: '0.55rem', borderRadius: '8px', backgroundColor: 'var(--ops-card-danger-bg)', color: 'var(--ops-badge-danger-text)', fontSize: '0.8rem', fontWeight: 700 }}>
            {errorMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          style={{
            width: '100%',
            minHeight: '50px',
            borderRadius: '12px',
            border: 'none',
            backgroundColor: '#EF4444',
            color: '#FFFFFF',
            fontWeight: 900,
            fontSize: '0.95rem',
            cursor: submitting ? 'not-allowed' : 'pointer',
          }}
        >
          {submitting ? 'AISLANDO EN CAJA ROJA...' : 'AISLAR EN CAJA ROJA'}
        </button>
      </form>
    </div>
  );
}
