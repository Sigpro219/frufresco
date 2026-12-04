'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Square,
  Send,
  Users,
  AlertTriangle,
  Clock,
  RefreshCw,
  MapPin,
  PackageCheck,
  Scale,
} from 'lucide-react';
import {
  RecogidaPurchase,
  estimatePurchaseWeightKg,
  resolveBodegaAndPuesto,
} from '@/lib/ops/recogidaWaveEngine';

export interface PickupDispatchRecord {
  id: string;
  dispatch_code: string;
  status: 'assigned' | 'accepted' | 'delivered_awaiting_reception' | 'received_closed' | 'cancelled';
  assigned_by?: string | null;
  assigned_to: string;
  total_estimated_kg: number;
  item_count: number;
  notes?: string | null;
  assigned_at: string;
  accepted_at?: string | null;
  delivered_at?: string | null;
  received_closed_at?: string | null;
}

export interface OnlineOperatorPresence {
  user_id: string;
  display_name: string;
  role: string;
  online_at: string;
}

interface RecogidaDispatchPanelProps {
  availablePurchases: RecogidaPurchase[];
  dispatches: PickupDispatchRecord[];
  onlineOperators: OnlineOperatorPresence[];
  fallbackOperators: Array<{ id: string; display_name: string; role: string }>;
  nowMs: number;
  assigning: boolean;
  reassigningId: string | null;
  onAssignPackage: (purchaseIds: string[], targetUserId: string) => Promise<boolean>;
  onReassignDispatch: (dispatchId: string, targetUserId: string) => Promise<void>;
}

export default function RecogidaDispatchPanel({
  availablePurchases,
  dispatches,
  onlineOperators,
  fallbackOperators,
  nowMs,
  assigning,
  reassigningId,
  onAssignPackage,
  onReassignDispatch,
}: RecogidaDispatchPanelProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [reassignTargets, setReassignTargets] = useState<Record<string, string>>({});

  const operatorOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string; online: boolean }>();
    for (const op of onlineOperators) {
      map.set(op.user_id, {
        id: op.user_id,
        label: `${op.display_name} (En línea)`,
        online: true,
      });
    }
    for (const fb of fallbackOperators) {
      if (!map.has(fb.id)) {
        map.set(fb.id, {
          id: fb.id,
          label: `${fb.display_name} (${fb.role})`,
          online: false,
        });
      }
    }
    return Array.from(map.values());
  }, [onlineOperators, fallbackOperators]);

  const operatorNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const op of onlineOperators) m.set(op.user_id, op.display_name);
    for (const fb of fallbackOperators) {
      if (!m.has(fb.id)) m.set(fb.id, fb.display_name);
    }
    return m;
  }, [onlineOperators, fallbackOperators]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedSummary = useMemo(() => {
    const items = availablePurchases.filter((p) => selectedSet.has(p.id));
    const totalKg =
      Math.round(items.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, false), 0) * 10) / 10;
    const bodegas = Array.from(
      new Set(items.map((p) => resolveBodegaAndPuesto(p).bodegaLabel))
    );
    return { count: items.length, totalKg, bodegas };
  }, [availablePurchases, selectedSet]);

  const activeDispatches = useMemo(
    () =>
      dispatches.filter((d) =>
        ['assigned', 'accepted', 'delivered_awaiting_reception'].includes(d.status)
      ),
    [dispatches]
  );

  const toggleItem = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAssignClick = async () => {
    const resolvedTarget = targetUserId || operatorOptions[0]?.id || '';
    if (selectedIds.length === 0 || !resolvedTarget) return;
    const ok = await onAssignPackage(selectedIds, resolvedTarget);
    if (ok) {
      setSelectedIds([]);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
      {/* Conectados en turno */}
      <div
        style={{
          padding: '0.75rem 0.85rem',
          borderRadius: '14px',
          border: '1px solid var(--ops-border)',
          backgroundColor: 'var(--ops-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.45rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.8rem',
              fontWeight: 800,
              color: 'var(--ops-text)',
            }}
          >
            <Users size={15} style={{ color: '#10B981' }} />
            Operadores en turno ({onlineOperators.length} en línea)
          </span>
        </div>
        {onlineOperators.length === 0 ? (
          <span style={{ fontSize: '0.78rem', color: 'var(--ops-text-muted)' }}>
            Ningún operador conectado en /ops/recogida aún (puedes asignar igual desde el selector).
          </span>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
            {onlineOperators.map((op) => (
              <span
                key={op.user_id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '0.25rem 0.6rem',
                  borderRadius: '999px',
                  backgroundColor: 'var(--ops-pill-done-bg)',
                  color: 'var(--ops-pill-done-text)',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                }}
              >
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    backgroundColor: '#10B981',
                  }}
                />
                {op.display_name}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Barra de armado de paquete */}
      {selectedSummary.count > 0 && (
        <div
          style={{
            padding: '0.85rem',
            borderRadius: '14px',
            border: '1.5px solid #10B981',
            backgroundColor: 'var(--ops-surface)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                fontSize: '0.92rem',
                fontWeight: 900,
                color: 'var(--ops-text)',
                fontVariantNumeric: 'tabular-nums',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Scale size={16} style={{ color: '#10B981' }} />
              Paquete: {selectedSummary.count} ítem(s) · {selectedSummary.totalKg} kg
            </span>
            <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--ops-text-secondary)' }}>
              {selectedSummary.bodegas.join(' · ')}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <select
              value={targetUserId || operatorOptions[0]?.id || ''}
              onChange={(e) => setTargetUserId(e.target.value)}
              style={{
                flex: 1,
                minWidth: '200px',
                minHeight: '46px',
                padding: '0.5rem 0.75rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontWeight: 700,
                fontSize: '0.88rem',
              }}
            >
              {operatorOptions.length === 0 && (
                <option value="">Sin operadores disponibles</option>
              )}
              {operatorOptions.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={assigning || operatorOptions.length === 0}
              onClick={handleAssignClick}
              style={{
                minHeight: '46px',
                padding: '0 1.15rem',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#031810',
                fontWeight: 900,
                fontSize: '0.9rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: assigning ? 'not-allowed' : 'pointer',
              }}
            >
              <Send size={16} />
              {assigning ? 'ASIGNANDO...' : 'ASIGNAR PAQUETE'}
            </button>
          </div>
        </div>
      )}

      {/* Listado de compras disponibles para agrupar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '0.78rem',
            fontWeight: 800,
            color: 'var(--ops-text-muted)',
            textTransform: 'uppercase',
          }}
        >
          <span>Compras listas para agrupar ({availablePurchases.length})</span>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--ops-primary)',
                fontWeight: 800,
                fontSize: '0.76rem',
                cursor: 'pointer',
              }}
            >
              Limpiar selección
            </button>
          )}
        </div>

        {availablePurchases.length === 0 ? (
          <div
            style={{
              padding: '1.5rem 1rem',
              textAlign: 'center',
              borderRadius: '12px',
              border: '1px dashed var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text-muted)',
              fontWeight: 700,
              fontSize: '0.86rem',
            }}
          >
            No hay compras sueltas pendientes de asignar.
          </div>
        ) : (
          availablePurchases.map((item) => {
            const checked = selectedSet.has(item.id);
            const loc = resolveBodegaAndPuesto(item);
            const estKg = estimatePurchaseWeightKg(item, false);
            const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleItem(item.id)}
                style={{
                  width: '100%',
                  minHeight: '56px',
                  textAlign: 'left',
                  padding: '0.7rem 0.85rem',
                  borderRadius: '12px',
                  border: checked ? '1.5px solid #10B981' : '1px solid var(--ops-border)',
                  backgroundColor: checked ? 'var(--ops-card-done-bg)' : 'var(--ops-surface)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                  {checked ? (
                    <CheckSquare size={20} style={{ color: '#10B981', flexShrink: 0 }} />
                  ) : (
                    <Square size={20} style={{ color: 'var(--ops-text-muted)', flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 800,
                        fontSize: '0.94rem',
                        color: 'var(--ops-text)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {acct ? `${acct} ` : ''}
                      {(item.product?.name || 'PRODUCTO').toUpperCase()}
                    </div>
                    <div
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--ops-text-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span style={{ color: '#10B981', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <MapPin size={12} /> {loc.bodegaLabel} · {loc.puestoLabel}
                      </span>
                      <span>· {item.provider?.name || 'Proveedor'}</span>
                    </div>
                  </div>
                </div>

                <div style={{ textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                  <div style={{ fontWeight: 900, fontSize: '0.95rem', color: 'var(--ops-primary)' }}>
                    {item.quantity} {item.purchase_unit || 'Kg'}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>
                    ~{estKg} kg
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Monitor de despachos vivos hasta cierre en Recepción */}
      {activeDispatches.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.4rem' }}>
          <div
            style={{
              fontSize: '0.78rem',
              fontWeight: 800,
              color: 'var(--ops-text-muted)',
              textTransform: 'uppercase',
            }}
          >
            Despachos en curso hasta Recepción ({activeDispatches.length})
          </div>
          {activeDispatches.map((d) => {
            const elapsedSec = Math.max(
              0,
              Math.floor((nowMs - new Date(d.assigned_at).getTime()) / 1000)
            );
            const isNoResponse = d.status === 'assigned' && elapsedSec >= 45;
            const opName = operatorNameById.get(d.assigned_to) || 'Operador';
            const selectedReassign =
              reassignTargets[d.id] ||
              operatorOptions.find((o) => o.id !== d.assigned_to)?.id ||
              operatorOptions[0]?.id ||
              '';

            return (
              <div
                key={d.id}
                style={{
                  padding: '0.75rem 0.85rem',
                  borderRadius: '12px',
                  border: isNoResponse
                    ? '1.5px solid var(--ops-card-danger-border)'
                    : '1px solid var(--ops-border)',
                  backgroundColor: isNoResponse
                    ? 'var(--ops-card-danger-bg)'
                    : 'var(--ops-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div style={{ fontWeight: 900, fontSize: '0.9rem', color: 'var(--ops-text)', fontVariantNumeric: 'tabular-nums' }}>
                    {d.dispatch_code} · {opName} · {d.item_count} ítems ({d.total_estimated_kg} kg)
                  </div>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '0.2rem 0.55rem',
                      borderRadius: '999px',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      backgroundColor: isNoResponse
                        ? '#EF4444'
                        : d.status === 'delivered_awaiting_reception'
                          ? 'var(--ops-pill-partial-bg)'
                          : 'var(--ops-pill-done-bg)',
                      color: isNoResponse
                        ? '#FFFFFF'
                        : d.status === 'delivered_awaiting_reception'
                          ? 'var(--ops-pill-partial-text)'
                          : 'var(--ops-pill-done-text)',
                    }}
                  >
                    {isNoResponse ? (
                      <>
                        <AlertTriangle size={12} /> Sin respuesta ({elapsedSec}s)
                      </>
                    ) : d.status === 'assigned' ? (
                      <>
                        <Clock size={12} /> Esperando aceptación ({elapsedSec}s)
                      </>
                    ) : d.status === 'accepted' ? (
                      'En recogida'
                    ) : (
                      <>
                        <PackageCheck size={12} /> En espera de Recepción
                      </>
                    )}
                  </span>
                </div>

                {d.status === 'assigned' && operatorOptions.length > 0 && (
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <select
                      value={selectedReassign}
                      onChange={(e) =>
                        setReassignTargets((prev) => ({ ...prev, [d.id]: e.target.value }))
                      }
                      style={{
                        flex: 1,
                        minWidth: '170px',
                        minHeight: '44px',
                        padding: '0.4rem 0.65rem',
                        borderRadius: '8px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'var(--ops-chip-bg)',
                        color: 'var(--ops-text)',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                      }}
                    >
                      {operatorOptions.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={reassigningId === d.id || !selectedReassign}
                      onClick={() => onReassignDispatch(d.id, selectedReassign)}
                      style={{
                        minHeight: '44px',
                        padding: '0 0.85rem',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: '#F59E0B',
                        color: '#0F172A',
                        fontWeight: 900,
                        fontSize: '0.8rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        cursor: 'pointer',
                      }}
                    >
                      <RefreshCw size={14} />
                      {reassigningId === d.id ? 'Reasignando...' : 'Reasignar'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
