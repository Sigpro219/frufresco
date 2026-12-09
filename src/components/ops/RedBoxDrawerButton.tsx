'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowUpLeft,
  CheckCircle2,
  Plus,
  RefreshCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  RED_BOX_REASON_LABELS,
  RED_BOX_STAGE_LABELS,
  RedBoxAction,
  RedBoxOriginStage,
  RedBoxReason,
  RedBoxStage,
  UPSTREAM_STAGE_MAP,
} from '@/lib/ops/redBoxEngine';
import SendToRedBoxModal from '@/components/ops/SendToRedBoxModal';

interface RedBoxTransitionRow {
  id: string;
  from_stage: string;
  to_stage: string;
  action: string;
  notes?: string | null;
  created_at: string;
}

interface RedBoxItemRow {
  id: string;
  red_box_code: string;
  product_id: string;
  quantity: number;
  unit: string;
  origin_stage: RedBoxOriginStage;
  current_stage: RedBoxStage;
  status: string;
  reason: RedBoxReason;
  notes?: string | null;
  purchase_id?: string | null;
  created_at: string;
  product?: {
    name?: string | null;
    accounting_id?: string | number | null;
  } | null;
  transitions?: RedBoxTransitionRow[];
}

interface RedBoxDrawerButtonProps {
  stage: RedBoxStage;
  allowCreate?: boolean;
  quarantineDefault?: boolean;
  floating?: boolean;
}

export const RED_BOX_UI_FROZEN = true;

function RedBoxDrawerButtonInner({
  stage,
  allowCreate = stage !== 'compras',
  quarantineDefault,
  floating = false,
}: RedBoxDrawerButtonProps) {
  const [open, setOpen] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [items, setItems] = useState<RedBoxItemRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/ops/red-box?stage=${encodeURIComponent(stage)}`);
      if (!res.ok) return;
      const json = await res.json();
      if (Array.isArray(json?.items)) {
        setItems(json.items);
      }
    } catch {
      // Silencioso si la tabla aún no existe en algún entorno
    } finally {
      setLoading(false);
    }
  }, [stage]);

  useEffect(() => {
    void fetchItems();
    const channel = supabase
      .channel(`ops:red-box:${stage}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'red_box_items' },
        () => {
          void fetchItems();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [stage, fetchItems]);

  const handleTransition = async (id: string, toStage: RedBoxStage, action: RedBoxAction) => {
    setActingId(id);
    try {
      const res = await fetch(`/api/ops/red-box/${encodeURIComponent(id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toStage, action }),
      });
      if (res.ok) {
        await fetchItems();
      }
    } finally {
      setActingId(null);
    }
  };

  const upstreamTargets = UPSTREAM_STAGE_MAP[stage] || [];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          minHeight: '44px',
          padding: '0 0.75rem',
          borderRadius: '10px',
          border: items.length > 0 ? '1.5px solid #EF4444' : '1px solid var(--ops-border)',
          backgroundColor: items.length > 0 ? 'var(--ops-card-danger-bg)' : 'var(--ops-chip-bg)',
          color: items.length > 0 ? 'var(--ops-badge-danger-text)' : 'var(--ops-text)',
          fontWeight: 800,
          fontSize: '0.78rem',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          ...(floating
            ? {
                position: 'fixed',
                bottom: '1rem',
                right: '1rem',
                zIndex: 90,
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.32)',
              }
            : {}),
        }}
      >
        <AlertOctagon size={15} style={{ color: '#EF4444' }} />
        <span>Caja Roja</span>
        {items.length > 0 && (
          <span
            style={{
              padding: '0.1rem 0.45rem',
              borderRadius: '999px',
              backgroundColor: '#EF4444',
              color: '#FFFFFF',
              fontSize: '0.7rem',
              fontWeight: 900,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {items.length}
          </span>
        )}
      </button>

      {open && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              height: '100%',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text)',
              borderLeft: '1.5px solid var(--ops-border)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '0.9rem 1rem',
                borderBottom: '1px solid var(--ops-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <AlertOctagon size={20} style={{ color: '#EF4444' }} />
                <div>
                  <div style={{ fontWeight: 900, fontSize: '0.96rem' }}>
                    Caja Roja · {RED_BOX_STAGE_LABELS[stage]}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--ops-text-muted)' }}>
                    {items.length} lote(s) en cuarentena asignados a este eslabón
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <button
                  type="button"
                  onClick={() => void fetchItems()}
                  aria-label="Refrescar Caja Roja"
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
                  <RefreshCw size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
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
            </div>

            {allowCreate && stage !== 'compras' && stage !== 'cerrado' && (
              <div style={{ padding: '0.75rem 1rem 0' }}>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  style={{
                    width: '100%',
                    minHeight: '46px',
                    borderRadius: '12px',
                    border: 'none',
                    backgroundColor: '#EF4444',
                    color: '#FFFFFF',
                    fontWeight: 900,
                    fontSize: '0.88rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    cursor: 'pointer',
                  }}
                >
                  <Plus size={17} />
                  Reportar Producto a Caja Roja
                </button>
              </div>
            )}

            <div style={{ flex: 1, overflowY: 'auto', padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {loading && items.length === 0 ? (
                <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--ops-text-muted)' }}>
                  Cargando Caja Roja...
                </div>
              ) : items.length === 0 ? (
                <div
                  style={{
                    padding: '2rem 1rem',
                    textAlign: 'center',
                    borderRadius: '12px',
                    border: '1px dashed var(--ops-border)',
                    color: 'var(--ops-text-muted)',
                    fontWeight: 700,
                    fontSize: '0.85rem',
                  }}
                >
                  Sin lotes en Caja Roja para {RED_BOX_STAGE_LABELS[stage]}.
                </div>
              ) : (
                items.map((item) => {
                  const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
                  const busy = actingId === item.id;
                  return (
                    <div
                      key={item.id}
                      style={{
                        padding: '0.8rem',
                        borderRadius: '12px',
                        border: '1.5px solid var(--ops-card-danger-border)',
                        backgroundColor: 'var(--ops-card-danger-bg)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.5rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                        <div>
                          <div style={{ fontSize: '0.72rem', fontWeight: 900, color: 'var(--ops-badge-danger-text)' }}>
                            {item.red_box_code} · Origen: {RED_BOX_STAGE_LABELS[item.origin_stage]}
                          </div>
                          <div style={{ fontWeight: 900, fontSize: '0.94rem', color: 'var(--ops-text)' }}>
                            {acct ? `${acct} ` : ''}
                            {(item.product?.name || 'PRODUCTO').toUpperCase()}
                          </div>
                        </div>
                        <span style={{ fontWeight: 900, fontSize: '0.95rem', fontVariantNumeric: 'tabular-nums', color: 'var(--ops-text)' }}>
                          {item.quantity} {item.unit}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.78rem', color: 'var(--ops-text-secondary)' }}>
                        <strong>Causal:</strong> {RED_BOX_REASON_LABELS[item.reason] || item.reason}
                        {item.notes ? ` · ${item.notes}` : ''}
                      </div>

                      {item.transitions && item.transitions.length > 0 && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>
                          Ruta: {item.transitions.map((t) => `${t.from_stage}→${t.to_stage}`).join(' · ')}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', paddingTop: '0.2rem' }}>
                        {upstreamTargets.map((nextStage) => (
                          <button
                            key={nextStage}
                            type="button"
                            disabled={busy}
                            onClick={() => handleTransition(item.id, nextStage, 'escalated_upstream')}
                            style={{
                              minHeight: '38px',
                              padding: '0 0.65rem',
                              borderRadius: '8px',
                              border: '1px solid var(--ops-border)',
                              backgroundColor: 'var(--ops-surface)',
                              color: 'var(--ops-text)',
                              fontSize: '0.75rem',
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              cursor: 'pointer',
                            }}
                          >
                            <ArrowUpLeft size={13} /> Pasar a {RED_BOX_STAGE_LABELS[nextStage]}
                          </button>
                        ))}

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTransition(item.id, 'cerrado', 'replacement_triggered')}
                          style={{
                            minHeight: '38px',
                            padding: '0 0.65rem',
                            borderRadius: '8px',
                            border: 'none',
                            backgroundColor: '#10B981',
                            color: '#031810',
                            fontSize: '0.75rem',
                            fontWeight: 900,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer',
                          }}
                        >
                          <RefreshCw size={13} /> Reponer
                        </button>

                        {stage === 'compras' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleTransition(item.id, 'cerrado', 'returned_provider')}
                            style={{
                              minHeight: '38px',
                              padding: '0 0.65rem',
                              borderRadius: '8px',
                              border: 'none',
                              backgroundColor: '#F59E0B',
                              color: '#0F172A',
                              fontSize: '0.75rem',
                              fontWeight: 900,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              cursor: 'pointer',
                            }}
                          >
                            <Undo2 size={13} /> Devolver Proveedor
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTransition(item.id, 'cerrado', 'cleared_ok')}
                          style={{
                            minHeight: '38px',
                            padding: '0 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text-stock)',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer',
                          }}
                        >
                          <CheckCircle2 size={13} /> Liberar OK
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTransition(item.id, 'cerrado', 'scrapped_merma')}
                          style={{
                            minHeight: '38px',
                            padding: '0 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-badge-danger-text)',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer',
                          }}
                        >
                          <Trash2 size={13} /> Merma
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {allowCreate && stage !== 'compras' && stage !== 'cerrado' && (
        <SendToRedBoxModal
          isOpen={showCreateModal}
          originStage={stage}
          quarantineFromAvailableStock={quarantineDefault}
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => void fetchItems()}
        />
      )}
    </>
  );
}

export default function RedBoxDrawerButton(props: RedBoxDrawerButtonProps) {
  if (RED_BOX_UI_FROZEN) return null;
  return <RedBoxDrawerButtonInner {...props} />;
}
