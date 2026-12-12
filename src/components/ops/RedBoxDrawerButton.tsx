'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  ArrowUpLeft,
  Camera,
  CheckCircle2,
  HeartHandshake,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { isSandboxMode } from '@/lib/sandboxGuard';
import { RCA_CATEGORIES_L1 } from '@/lib/rcaTaxonomy';
import {
  EVIDENCE_AND_RCA_REQUIRED_ACTIONS,
  RED_BOX_REASON_LABELS,
  RED_BOX_STAGE_LABELS,
  RedBoxAction,
  RedBoxImputedResponsible,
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
  floatingBottom?: string;
  orderId?: string | null;
  orderItemId?: string | null;
  purchaseId?: string | null;
  providerId?: string | null;
  warehouseId?: string | null;
  billingReturnId?: string | null;
  pqrId?: string | null;
  isSandbox?: boolean;
}

export const RED_BOX_UI_FROZEN = false;

function RedBoxDrawerButtonInner({
  stage,
  allowCreate = stage !== 'compras',
  quarantineDefault,
  floating = false,
  floatingBottom = '1rem',
  orderId,
  orderItemId,
  purchaseId,
  providerId,
  warehouseId,
  billingReturnId,
  pqrId,
  isSandbox,
}: RedBoxDrawerButtonProps) {
  const effectiveIsSandbox = isSandbox ?? isSandboxMode();
  const [open, setOpen] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [items, setItems] = useState<RedBoxItemRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // Modal de cierre obligatorio con Evidencia + RCA para acciones con pérdida/tercero
  const [pendingClosure, setPendingClosure] = useState<{
    item: RedBoxItemRow;
    toStage: RedBoxStage;
    action: RedBoxAction;
  } | null>(null);
  const [closureEvidenceUrl, setClosureEvidenceUrl] = useState('');
  const [uploadingClosurePhoto, setUploadingClosurePhoto] = useState(false);
  const [closureRcaL1, setClosureRcaL1] = useState(RCA_CATEGORIES_L1[0]?.code || 'fisiologia_maduracion');
  const [closureRcaL2, setClosureRcaL2] = useState(RCA_CATEGORIES_L1[0]?.subtypes[0]?.code || 'sobremaduro_blando');
  const [closureResponsible, setClosureResponsible] = useState<RedBoxImputedResponsible>(
    RCA_CATEGORIES_L1[0]?.subtypes[0]?.typicalResponsible || 'bodega'
  );
  const [closureNotes, setClosureNotes] = useState('');

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/ops/red-box?stage=${encodeURIComponent(stage)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : undefined,
      });
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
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

  const submitTransition = async (
    id: string,
    toStage: RedBoxStage,
    action: RedBoxAction,
    extra?: {
      evidenceUrl?: string;
      rcaCategoryL1?: string;
      rcaCategoryL2?: string;
      imputedResponsible?: RedBoxImputedResponsible;
      notes?: string;
    }
  ) => {
    setActingId(id);
    setDrawerError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/ops/red-box/${encodeURIComponent(id)}/transition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          toStage,
          action,
          isSandbox: effectiveIsSandbox,
          ...(extra || {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDrawerError(json?.error || `Error en transición (${action}: HTTP ${res.status}).`);
        return false;
      }
      await fetchItems();
      return true;
    } catch (err: unknown) {
      setDrawerError(err instanceof Error ? err.message : 'Error de red ejecutando transición.');
      return false;
    } finally {
      setActingId(null);
    }
  };

  const handleTransition = async (item: RedBoxItemRow, toStage: RedBoxStage, action: RedBoxAction) => {
    if (EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes(action)) {
      const defaultCat = RCA_CATEGORIES_L1[0];
      const defaultSub = defaultCat?.subtypes[0];
      setPendingClosure({ item, toStage, action });
      setClosureEvidenceUrl('');
      setClosureRcaL1(defaultCat?.code || 'fisiologia_maduracion');
      setClosureRcaL2(defaultSub?.code || 'sobremaduro_blando');
      setClosureResponsible(
        action === 'returned_provider'
          ? 'proveedor'
          : defaultSub?.typicalResponsible || 'bodega'
      );
      setClosureNotes('');
      setDrawerError(null);
      return;
    }
    await submitTransition(item.id, toStage, action);
  };

  const handleUploadClosurePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pendingClosure) return;
    setUploadingClosurePhoto(true);
    setDrawerError(null);
    try {
      const ext = file.name.split('.').pop() || 'jpg';
      const path = `red-box/${pendingClosure.item.id}_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('delivery-evidence').upload(path, file);
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from('delivery-evidence').getPublicUrl(path);
      setClosureEvidenceUrl(publicUrl);
    } catch (err: unknown) {
      setDrawerError(
        `Error subiendo evidencia: ${err instanceof Error ? err.message : 'Error de red'}`
      );
    } finally {
      setUploadingClosurePhoto(false);
    }
  };

  const handleConfirmClosure = async () => {
    if (!pendingClosure) return;
    if (!closureEvidenceUrl.trim()) {
      setDrawerError('Evidencia fotográfica obligatoria para cerrar este caso.');
      return;
    }
    if (!closureRcaL1 || !closureResponsible) {
      setDrawerError('Debes seleccionar macrocausa RCA y responsable imputado.');
      return;
    }
    const ok = await submitTransition(
      pendingClosure.item.id,
      pendingClosure.toStage,
      pendingClosure.action,
      {
        evidenceUrl: closureEvidenceUrl.trim(),
        rcaCategoryL1: closureRcaL1,
        rcaCategoryL2: closureRcaL2,
        imputedResponsible: closureResponsible,
        notes: closureNotes.trim() || undefined,
      }
    );
    if (ok) {
      setPendingClosure(null);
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
                bottom: floatingBottom,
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
              {drawerError && (
                <div
                  role="alert"
                  style={{
                    padding: '0.65rem 0.85rem',
                    borderRadius: '10px',
                    border: '1px solid rgba(239, 68, 68, 0.5)',
                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                    color: '#FCA5A5',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <span>{drawerError}</span>
                  <button type="button" onClick={() => setDrawerError(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>
                    <X size={14} />
                  </button>
                </div>
              )}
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
                            onClick={() => handleTransition(item, nextStage, 'escalated_upstream')}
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
                          onClick={() => handleTransition(item, 'cerrado', 'replacement_triggered')}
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
                            onClick={() => handleTransition(item, 'cerrado', 'returned_provider')}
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
                          onClick={() => handleTransition(item, 'cerrado', 'cleared_ok')}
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
                          onClick={() => handleTransition(item, 'cerrado', 'donated')}
                          style={{
                            minHeight: '38px',
                            padding: '0 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid rgba(167, 139, 250, 0.4)',
                            backgroundColor: 'rgba(139, 92, 246, 0.14)',
                            color: '#C4B5FD',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer',
                          }}
                        >
                          <HeartHandshake size={13} /> Donar
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTransition(item, 'cerrado', 'scrapped_cleaning')}
                          style={{
                            minHeight: '38px',
                            padding: '0 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text-muted)',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            cursor: 'pointer',
                          }}
                        >
                          <Sparkles size={13} /> Limpieza
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTransition(item, 'cerrado', 'scrapped_merma')}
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

      {pendingClosure && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.75)',
            zIndex: 300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: 'var(--ops-surface)',
              border: '1px solid var(--ops-border)',
              borderRadius: '16px',
              padding: '1.1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: 'var(--ops-text)', fontSize: '0.95rem' }}>
                Evidencia y RCA Obligatorios · {pendingClosure.item.red_box_code}
              </strong>
              <button type="button" onClick={() => setPendingClosure(null)} style={{ background: 'none', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}>
                <X size={16} />
              </button>
            </div>

            {drawerError && (
              <div
                role="alert"
                style={{
                  padding: '0.55rem 0.75rem',
                  borderRadius: '8px',
                  border: '1px solid rgba(239, 68, 68, 0.5)',
                  backgroundColor: 'rgba(239, 68, 68, 0.14)',
                  color: '#FCA5A5',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                }}
              >
                {drawerError}
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: '#FBBF24', marginBottom: '4px' }}>
                FOTO DE EVIDENCIA *
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.45rem 0.75rem', borderRadius: '8px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer' }}>
                  <Camera size={14} /> {uploadingClosurePhoto ? 'Subiendo...' : 'Adjuntar Foto'}
                  <input type="file" accept="image/*" onChange={handleUploadClosurePhoto} disabled={uploadingClosurePhoto} style={{ display: 'none' }} />
                </label>
                {closureEvidenceUrl && <span style={{ fontSize: '0.72rem', color: '#10B981', fontWeight: 800 }}>Foto cargada OK</span>}
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                MACROCAUSA RCA (L1) *
              </label>
              <select
                value={closureRcaL1}
                onChange={(e) => {
                  const cat = RCA_CATEGORIES_L1.find((c) => c.code === e.target.value);
                  setClosureRcaL1(e.target.value);
                  const sub = cat?.subtypes[0];
                  if (sub) {
                    setClosureRcaL2(sub.code);
                    setClosureResponsible(sub.typicalResponsible);
                  }
                }}
                style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', padding: '0 0.6rem', fontSize: '0.8rem', fontWeight: 700 }}
              >
                {RCA_CATEGORIES_L1.map((c) => (
                  <option key={c.code} value={c.code}>{c.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                SUBTIPO RCA (L2)
              </label>
              <select
                value={closureRcaL2}
                onChange={(e) => {
                  setClosureRcaL2(e.target.value);
                  const cat = RCA_CATEGORIES_L1.find((c) => c.code === closureRcaL1);
                  const sub = cat?.subtypes.find((s) => s.code === e.target.value);
                  if (sub) setClosureResponsible(sub.typicalResponsible);
                }}
                style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', padding: '0 0.6rem', fontSize: '0.8rem', fontWeight: 700 }}
              >
                {(RCA_CATEGORIES_L1.find((c) => c.code === closureRcaL1)?.subtypes || []).map((s) => (
                  <option key={s.code} value={s.code}>{s.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', marginBottom: '4px' }}>
                RESPONSABLE IMPUTADO *
              </label>
              <select
                value={closureResponsible}
                onChange={(e) => setClosureResponsible(e.target.value as RedBoxImputedResponsible)}
                style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', padding: '0 0.6rem', fontSize: '0.8rem', fontWeight: 700 }}
              >
                <option value="proveedor">Proveedor</option>
                <option value="bodega">Bodega</option>
                <option value="picking">Picking</option>
                <option value="transporte">Transporte</option>
                <option value="comercial">Comercial</option>
                <option value="cliente">Cliente</option>
              </select>
            </div>

            <input
              type="text"
              value={closureNotes}
              onChange={(e) => setClosureNotes(e.target.value)}
              placeholder="Notas adicionales (opcional)"
              style={{ width: '100%', height: '38px', borderRadius: '8px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', padding: '0 0.65rem', fontSize: '0.8rem' }}
            />

            <button
              type="button"
              onClick={handleConfirmClosure}
              disabled={actingId === pendingClosure.item.id || uploadingClosurePhoto}
              style={{ minHeight: '42px', borderRadius: '10px', border: 'none', backgroundColor: '#10B981', color: '#031810', fontWeight: 900, fontSize: '0.84rem', cursor: 'pointer' }}
            >
              {actingId === pendingClosure.item.id ? 'PROCESANDO...' : 'CONFIRMAR CIERRE'}
            </button>
          </div>
        </div>
      )}

      {allowCreate && stage !== 'compras' && stage !== 'cerrado' && (
        <SendToRedBoxModal
          isOpen={showCreateModal}
          originStage={stage}
          orderId={orderId}
          orderItemId={orderItemId}
          purchaseId={purchaseId}
          providerId={providerId}
          warehouseId={warehouseId}
          billingReturnId={billingReturnId}
          pqrId={pqrId}
          quarantineFromAvailableStock={quarantineDefault}
          isSandbox={effectiveIsSandbox}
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
