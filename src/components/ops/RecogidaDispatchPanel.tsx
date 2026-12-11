'use client';

import React, { useMemo, useState } from 'react';
import {
  Send,
  Users,
  AlertTriangle,
  Clock,
  RefreshCw,
  MapPin,
  PackageCheck,
  Scale,
  GripVertical,
  FolderPlus,
  Sparkles,
  X,
  Tv,
  Copy,
  Check,
  Search,
  ArrowUpDown,
  User,
  Plus,
} from 'lucide-react';
import { formatBogotaDate } from '@/lib/dateUtils';
import {
  RecogidaPurchase,
  estimatePurchaseWeightKg,
  resolveBodegaAndPuesto,
  parseBuyerFromNotes,
  sortPurchasesByPhysicalRoute,
} from '@/lib/ops/recogidaWaveEngine';
import {
  canReassignDispatchStatus,
  formatSlaDuration,
  isWarehouseCollaboratorRole,
  parsePostponedFromNotes,
} from '@/lib/ops/recogidaHelpers';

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
  custom_permissions?: string[];
  online_at: string;
}

interface DraftGroup {
  id: string;
  name: string;
  itemIds: string[];
}

interface RecogidaDispatchPanelProps {
  availablePurchases: RecogidaPurchase[];
  allShiftPurchases?: RecogidaPurchase[];
  dispatches: PickupDispatchRecord[];
  onlineOperators: OnlineOperatorPresence[];
  fallbackOperators: Array<{ id: string; display_name: string; role: string; disabled?: boolean }>;
  nowMs: number;
  assigning: boolean;
  reassigningId: string | null;
  onAssignPackage: (purchaseIds: string[], targetUserId: string) => Promise<boolean>;
  onReassignDispatch: (dispatchId: string, targetUserId: string) => Promise<void>;
  cartCapacityKg?: number;
  urgentSeverityByProduct?: Map<string, 'red' | 'amber'>;
}

const BODEGA_PALETTE = [
  { bg: 'rgba(16, 185, 129, 0.16)', border: '#10B981', text: '#34D399' },
  { bg: 'rgba(56, 189, 248, 0.16)', border: '#38BDF8', text: '#7DD3FC' },
  { bg: 'rgba(245, 158, 11, 0.16)', border: '#F59E0B', text: '#FCD34D' },
  { bg: 'rgba(168, 85, 247, 0.16)', border: '#A855F7', text: '#D8B4FE' },
  { bg: 'rgba(244, 63, 94, 0.16)', border: '#F43F5E', text: '#FDA4AF' },
];

function getBodegaBadgeStyle(bodegaKey: string) {
  let hash = 0;
  for (let i = 0; i < bodegaKey.length; i++) {
    hash = (hash * 31 + bodegaKey.charCodeAt(i)) >>> 0;
  }
  return BODEGA_PALETTE[hash % BODEGA_PALETTE.length];
}

function formatWaitDuration(createdAt: string | undefined | null, nowMs: number): string {
  if (!createdAt) return '';
  const ts = new Date(createdAt).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return '<1m';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export default function RecogidaDispatchPanel({
  availablePurchases,
  allShiftPurchases,
  dispatches,
  onlineOperators,
  fallbackOperators,
  nowMs,
  assigning,
  reassigningId,
  onAssignPackage,
  onReassignDispatch,
  cartCapacityKg = 200,
  urgentSeverityByProduct,
}: RecogidaDispatchPanelProps) {
  const [groups, setGroups] = useState<DraftGroup[]>([]);
  const [groupTargets, setGroupTargets] = useState<Record<string, string>>({});
  const [reassignTargets, setReassignTargets] = useState<Record<string, string>>({});
  const [dragItemId, setDragItemId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [tabletUrl, setTabletUrl] = useState<string | null>(null);
  const [tabletCopied, setTabletCopied] = useState(false);
  const [loadingTablet, setLoadingTablet] = useState(false);
  const [operatorSearch, setOperatorSearch] = useState<Record<string, string>>({});
  const [purchaseSearch, setPurchaseSearch] = useState<string>('');
  const [sortBy, setSortBy] = useState<'oldest' | 'bodega'>('oldest');
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);

  const operatorOptions = useMemo(() => {
    const fallbackIds = new Set(fallbackOperators.map((fb) => fb.id));
    const map = new Map<string, { id: string; label: string; online: boolean; disabled: boolean }>();
    for (const op of onlineOperators) {
      if (isWarehouseCollaboratorRole(op.role, op.custom_permissions) || fallbackIds.has(op.user_id)) {
        map.set(op.user_id, {
          id: op.user_id,
          label: `${op.display_name} (${op.role || 'Bodega'} · En línea)`,
          online: true,
          disabled: false,
        });
      }
    }
    for (const fb of fallbackOperators) {
      if (!map.has(fb.id)) {
        const isDisabled = Boolean(fb.disabled);
        map.set(fb.id, {
          id: fb.id,
          label: isDisabled
            ? `${fb.display_name} (${fb.role} · Sin cuenta)`
            : `${fb.display_name} (${fb.role})`,
          online: false,
          disabled: isDisabled,
        });
      }
    }
    return Array.from(map.values());
  }, [onlineOperators, fallbackOperators]);

  const selectableOperators = useMemo(
    () => operatorOptions.filter((o) => !o.disabled),
    [operatorOptions]
  );

  const operatorNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const op of onlineOperators) m.set(op.user_id, op.display_name);
    for (const fb of fallbackOperators) {
      if (!m.has(fb.id)) m.set(fb.id, fb.display_name);
    }
    return m;
  }, [onlineOperators, fallbackOperators]);

  const purchaseById = useMemo(() => {
    const m = new Map<string, RecogidaPurchase>();
    for (const p of availablePurchases) m.set(p.id, p);
    return m;
  }, [availablePurchases]);

  // Limpiar ítems que ya no están disponibles
  const validGroups = useMemo(() => {
    return groups
      .map((g) => ({
        ...g,
        itemIds: g.itemIds.filter((id) => purchaseById.has(id)),
      }))
      .filter((g) => g.itemIds.length > 0);
  }, [groups, purchaseById]);

  const groupedItemIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of validGroups) {
      for (const id of g.itemIds) set.add(id);
    }
    return set;
  }, [validGroups]);

  const ungroupedPurchases = useMemo(
    () => availablePurchases.filter((p) => !groupedItemIds.has(p.id)),
    [availablePurchases, groupedItemIds]
  );

  const activeDispatches = useMemo(
    () =>
      dispatches.filter((d) =>
        ['assigned', 'accepted', 'delivered_awaiting_reception'].includes(d.status)
      ),
    [dispatches]
  );

  const dispatchItemsById = useMemo(() => {
    const map = new Map<string, RecogidaPurchase[]>();
    const source = allShiftPurchases || availablePurchases;
    for (const p of source) {
      if (!p.pickup_dispatch_id || p.status === 'rejected') continue;
      const list = map.get(p.pickup_dispatch_id) || [];
      list.push(p);
      map.set(p.pickup_dispatch_id, list);
    }
    return map;
  }, [allShiftPurchases, availablePurchases]);

  const sortedFilteredUngrouped = useMemo(() => {
    const rawQ = purchaseSearch.trim().toLowerCase();
    const qNoHash = rawQ.startsWith('#') ? rawQ.slice(1).trim() : rawQ;
    const filtered = rawQ
      ? ungroupedPurchases.filter((item) => {
          const loc = resolveBodegaAndPuesto(item);
          const buyerName = parseBuyerFromNotes(item.notes);
          const acct = item.product?.accounting_id != null ? String(item.product.accounting_id) : '';
          const acctTag = acct ? `#${acct}` : '';
          const hay = `${acctTag} ${acct} ${item.product?.name || ''} ${loc.bodegaLabel} ${loc.puestoLabel} ${item.provider?.name || ''} ${buyerName || ''} ${item.variant_label || ''} ${item.quality_notes || ''}`.toLowerCase();
          return hay.includes(rawQ) || (qNoHash.length > 0 && hay.includes(qNoHash));
        })
      : [...ungroupedPurchases];

    filtered.sort((a, b) => {
      if (sortBy === 'bodega') {
        const locA = resolveBodegaAndPuesto(a);
        const locB = resolveBodegaAndPuesto(b);
        const cmpB = locA.bodegaLabel.localeCompare(locB.bodegaLabel, 'es');
        if (cmpB !== 0) return cmpB;
        const cmpP = locA.puestoLabel.localeCompare(locB.puestoLabel, 'es');
        if (cmpP !== 0) return cmpP;
      }
      const tsA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const tsB = b.created_at ? new Date(b.created_at).getTime() : 0;
      return tsA - tsB;
    });
    return filtered;
  }, [ungroupedPurchases, purchaseSearch, sortBy]);

  const nextGroupNumber = useMemo(() => {
    return validGroups.length + 1;
  }, [validGroups.length]);

  const addItemToGroup = (itemId: string, groupId: string) => {
    setGroups((prev) =>
      prev.map((g) => {
        const cleaned = g.itemIds.filter((x) => x !== itemId);
        if (g.id === groupId) {
          return { ...g, itemIds: [...cleaned, itemId] };
        }
        return { ...g, itemIds: cleaned };
      }).filter((g) => g.itemIds.length > 0)
    );
  };

  const mergeItemsIntoNewGroup = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const newId = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setGroups((prev) => {
      const stripped = prev
        .map((g) => ({
          ...g,
          itemIds: g.itemIds.filter((x) => x !== sourceId && x !== targetId),
        }))
        .filter((g) => g.itemIds.length > 0);
      return [
        ...stripped,
        {
          id: newId,
          name: `Grupo ${stripped.length + 1}`,
          itemIds: [targetId, sourceId],
        },
      ];
    });
  };

  const createNewGroupWithItem = (itemId: string) => {
    const newId = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setGroups((prev) => {
      const cleaned = prev
        .map((g) => ({
          ...g,
          itemIds: g.itemIds.filter((x) => x !== itemId),
        }))
        .filter((g) => g.itemIds.length > 0);
      return [
        ...cleaned,
        {
          id: newId,
          name: `Grupo ${cleaned.length + 1}`,
          itemIds: [itemId],
        },
      ];
    });
    setActiveGroupId(newId);
  };

  const createSingleOrAppendGroup = (itemId: string) => {
    if (validGroups.length > 0) {
      const targetGroup =
        validGroups.find((g) => g.id === activeGroupId) || validGroups[validGroups.length - 1];
      addItemToGroup(itemId, targetGroup.id);
      setActiveGroupId(targetGroup.id);
      return;
    }
    createNewGroupWithItem(itemId);
  };

  const removeItemFromGroup = (groupId: string, itemId: string) => {
    setGroups((prev) =>
      prev
        .map((g) =>
          g.id === groupId
            ? { ...g, itemIds: g.itemIds.filter((x) => x !== itemId) }
            : g
        )
        .filter((g) => g.itemIds.length > 0)
    );
  };

  const handleSuggestByBodega = () => {
    const capKg = Math.max(20, Number(cartCapacityKg) || 200);
    const byBodega = new Map<string, RecogidaPurchase[]>();
    for (const p of ungroupedPurchases) {
      const loc = resolveBodegaAndPuesto(p);
      const list = byBodega.get(loc.bodegaKey) || [];
      list.push(p);
      byBodega.set(loc.bodegaKey, list);
    }

    const suggested: DraftGroup[] = [];
    let idx = validGroups.length + 1;
    const nowStamp = Date.now();
    for (const [, rawList] of byBodega.entries()) {
      if (rawList.length === 0) continue;
      const ordered = sortPurchasesByPhysicalRoute(rawList);
      const bodegaLabel = resolveBodegaAndPuesto(ordered[0]).bodegaLabel;
      const chunks: RecogidaPurchase[][] = [];
      let currentChunk: RecogidaPurchase[] = [];
      let currentKg = 0;

      for (const item of ordered) {
        const itemKg = estimatePurchaseWeightKg(item, false);
        if (currentChunk.length > 0 && currentKg + itemKg > capKg) {
          chunks.push(currentChunk);
          currentChunk = [item];
          currentKg = itemKg;
        } else {
          currentChunk.push(item);
          currentKg += itemKg;
        }
      }
      if (currentChunk.length > 0) chunks.push(currentChunk);

      chunks.forEach((chunk, chunkIdx) => {
        const suffix = chunks.length > 1 ? ` (${chunkIdx + 1}/${chunks.length})` : '';
        suggested.push({
          id: `grp-${nowStamp}-${idx}`,
          name: `${bodegaLabel}${suffix}`,
          itemIds: chunk.map((c) => c.id),
        });
        idx++;
      });
    }

    if (suggested.length > 0) {
      setGroups((prev) => [...prev.filter((g) => g.itemIds.some((id) => purchaseById.has(id))), ...suggested]);
    }
  };

  const handleAssignGroup = async (group: DraftGroup, explicitTargetId?: string) => {
    const targetUserId = explicitTargetId || groupTargets[group.id] || selectableOperators[0]?.id || '';
    if (group.itemIds.length === 0 || !targetUserId || targetUserId.startsWith('collab:')) return;
    const ok = await onAssignPackage(group.itemIds, targetUserId);
    if (ok) {
      setGroups((prev) => prev.filter((g) => g.id !== group.id));
    }
  };

  const handleProvisionTabletUrl = async () => {
    setLoadingTablet(true);
    try {
      const res = await fetch('/api/ops/recogida/display', { method: 'POST' });
      const json = await res.json();
      if (res.ok && json?.token && typeof window !== 'undefined') {
        const url = `${window.location.origin}/display/recogida?token=${encodeURIComponent(json.token)}`;
        setTabletUrl(url);
        try {
          await navigator.clipboard?.writeText(url);
          setTabletCopied(true);
          setTimeout(() => setTabletCopied(false), 2500);
        } catch {
          // ignore clipboard errors
        }
      }
    } finally {
      setLoadingTablet(false);
    }
  };

  return (
    <>
      <style>{`
        .recogida-dispatch-grid {
          display: flex;
          flex-direction: column;
          gap: 0.9rem;
        }
        .recogida-dispatch-rail {
          display: flex;
          flex-direction: column;
          gap: 0.9rem;
        }
        @media (min-width: 768px) {
          .recogida-dispatch-grid {
            display: grid;
            grid-template-columns: minmax(320px, 0.95fr) minmax(360px, 1.25fr);
            align-items: start;
            gap: 1rem;
          }
          .recogida-dispatch-rail {
            position: sticky;
            top: 244px;
            max-height: calc(100vh - 260px);
            overflow-y: auto;
            padding-right: 2px;
          }
        }
      `}</style>
      <div className="recogida-dispatch-grid">
        <div className="recogida-dispatch-rail">
      {/* Conectados en turno + Enlace Tablet en Planta */}
      <div
        style={{
          padding: '0.75rem 0.85rem',
          borderRadius: '14px',
          border: '1px solid var(--ops-border)',
          backgroundColor: 'var(--ops-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.55rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            flexWrap: 'wrap',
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

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleProvisionTabletUrl}
              disabled={loadingTablet}
              style={{
                minHeight: '34px',
                padding: '0 0.7rem',
                borderRadius: '9px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.74rem',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                cursor: 'pointer',
              }}
            >
              {tabletCopied ? <Check size={13} style={{ color: '#10B981' }} /> : <Tv size={13} style={{ color: '#38BDF8' }} />}
              {loadingTablet ? 'Generando...' : tabletCopied ? 'Enlace Tablet Copiado' : 'Tablet Planta'}
            </button>
            {tabletUrl && (
              <a
                href={tabletUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  minHeight: '34px',
                  padding: '0 0.65rem',
                  borderRadius: '9px',
                  backgroundColor: '#0C4A6E',
                  color: '#E0F2FE',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Copy size={12} />
                Abrir Tablero
              </a>
            )}
          </div>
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

      {/* Grupos armados (Carpetas Drag & Drop) */}
      {validGroups.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <div
            style={{
              fontSize: '0.78rem',
              fontWeight: 800,
              color: '#10B981',
              textTransform: 'uppercase',
            }}
          >
            Grupos listos para asignar ({validGroups.length})
          </div>

          {validGroups.map((group) => {
            const items = group.itemIds
              .map((id) => purchaseById.get(id))
              .filter(Boolean) as RecogidaPurchase[];
            const totalKg =
              Math.round(items.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, false), 0) * 10) / 10;
            const bodegas = Array.from(new Set(items.map((p) => resolveBodegaAndPuesto(p).bodegaLabel)));
            const resolvedTarget = groupTargets[group.id] || selectableOperators[0]?.id || '';
            const isOver = dragOverTarget === group.id;

            return (
              <div
                key={group.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverTarget(group.id);
                }}
                onDragLeave={() => setDragOverTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverTarget(null);
                  const droppedId = e.dataTransfer.getData('text/plain') || dragItemId;
                  if (droppedId) {
                    addItemToGroup(droppedId, group.id);
                  }
                  setDragItemId(null);
                }}
                style={{
                  padding: '0.85rem',
                  borderRadius: '14px',
                  border: isOver ? '2px dashed #38BDF8' : '1.5px solid #10B981',
                  backgroundColor: 'var(--ops-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 900, fontSize: '0.94rem', color: 'var(--ops-text)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Scale size={16} style={{ color: '#10B981' }} />
                    {group.name} · {items.length} pedido(s) · {totalKg} kg
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--ops-text-secondary)' }}>
                      {bodegas.join(' · ')}
                    </span>
                    {validGroups.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setActiveGroupId(group.id)}
                        style={{
                          minHeight: '26px',
                          padding: '0 0.5rem',
                          borderRadius: '999px',
                          border:
                            (activeGroupId || validGroups[validGroups.length - 1]?.id) === group.id
                              ? '1px solid #10B981'
                              : '1px solid var(--ops-border)',
                          backgroundColor:
                            (activeGroupId || validGroups[validGroups.length - 1]?.id) === group.id
                              ? 'rgba(16, 185, 129, 0.18)'
                              : 'var(--ops-chip-bg)',
                          color:
                            (activeGroupId || validGroups[validGroups.length - 1]?.id) === group.id
                              ? '#34D399'
                              : 'var(--ops-text-muted)',
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {(activeGroupId || validGroups[validGroups.length - 1]?.id) === group.id
                          ? 'Destino activo'
                          : 'Usar destino'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Chips de ítems dentro de la carpeta/grupo */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {items.map((it) => {
                    const loc = resolveBodegaAndPuesto(it);
                    const badge = getBodegaBadgeStyle(loc.bodegaKey);
                    const acct = it.product?.accounting_id ? `#${it.product.accounting_id} ` : '';
                    return (
                      <div
                        key={it.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '0.32rem 0.55rem',
                          borderRadius: '10px',
                          border: `1px solid ${badge.border}`,
                          backgroundColor: badge.bg,
                          color: 'var(--ops-text)',
                          fontSize: '0.76rem',
                          fontWeight: 800,
                        }}
                      >
                        <span>
                          {acct}
                          {(it.product?.name || 'PRODUCTO').toUpperCase()} ({it.quantity} {it.purchase_unit || 'Kg'})
                        </span>
                        <button
                          type="button"
                          aria-label="Quitar del grupo"
                          onClick={() => removeItemFromGroup(group.id, it.id)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--ops-text-muted)',
                            cursor: 'pointer',
                            padding: 0,
                            display: 'inline-flex',
                          }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {(() => {
                  const opQuery = (operatorSearch[group.id] || '').trim().toLowerCase();
                  const filteredOps = opQuery
                    ? selectableOperators.filter((op) => op.label.toLowerCase().includes(opQuery))
                    : selectableOperators;
                  const effectiveTarget =
                    (filteredOps.some((o) => o.id === resolvedTarget)
                      ? resolvedTarget
                      : filteredOps[0]?.id) || '';

                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <Search
                          size={15}
                          style={{
                            position: 'absolute',
                            left: '0.7rem',
                            color: 'var(--ops-text-muted)',
                            pointerEvents: 'none',
                          }}
                        />
                        <input
                          type="text"
                          value={operatorSearch[group.id] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setOperatorSearch((prev) => ({ ...prev, [group.id]: val }));
                            const q = val.trim().toLowerCase();
                            const firstMatch = q
                              ? selectableOperators.find((op) => op.label.toLowerCase().includes(q))
                              : selectableOperators[0];
                            if (firstMatch) {
                              setGroupTargets((prev) => ({ ...prev, [group.id]: firstMatch.id }));
                            }
                          }}
                          placeholder="Buscar colaborador en bodega..."
                          style={{
                            width: '100%',
                            minHeight: '40px',
                            padding: '0.4rem 0.7rem 0.4rem 2.1rem',
                            borderRadius: '10px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                          }}
                        />
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <select
                          value={effectiveTarget}
                          onChange={(e) =>
                            setGroupTargets((prev) => ({ ...prev, [group.id]: e.target.value }))
                          }
                          style={{
                            flex: 1,
                            minWidth: '190px',
                            minHeight: '44px',
                            padding: '0.45rem 0.7rem',
                            borderRadius: '10px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-chip-bg)',
                            color: 'var(--ops-text)',
                            fontWeight: 700,
                            fontSize: '0.86rem',
                          }}
                        >
                          {filteredOps.length === 0 && (
                            <option value="">Sin colaboradores de bodega coincidente</option>
                          )}
                          {filteredOps.map((op) => (
                            <option key={op.id} value={op.id} disabled={op.disabled}>
                              {op.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={assigning || !effectiveTarget}
                          onClick={() => handleAssignGroup(group, effectiveTarget)}
                          style={{
                            minHeight: '44px',
                            padding: '0 1.05rem',
                            borderRadius: '10px',
                            border: 'none',
                            backgroundColor: '#10B981',
                            color: '#031810',
                            fontWeight: 900,
                            fontSize: '0.88rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            cursor: assigning || !effectiveTarget ? 'not-allowed' : 'pointer',
                          }}
                        >
                          <Send size={15} />
                          {assigning ? 'ASIGNANDO...' : 'ASIGNAR GRUPO'}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}
        </div>

      {/* Listado de compras pendientes (Arrastra una sobre otra para crear grupo) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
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
              fontSize: '0.78rem',
              fontWeight: 800,
              color: 'var(--ops-text-muted)',
              textTransform: 'uppercase',
            }}
          >
            Compras pendientes ({sortedFilteredUngrouped.length}
            {purchaseSearch.trim() ? `/${ungroupedPurchases.length}` : ''})
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            {ungroupedPurchases.length > 1 && (
              <button
                type="button"
                onClick={() => setSortBy((prev) => (prev === 'oldest' ? 'bodega' : 'oldest'))}
                style={{
                  minHeight: '34px',
                  padding: '0 0.65rem',
                  borderRadius: '8px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-chip-bg)',
                  color: 'var(--ops-text)',
                  fontWeight: 800,
                  fontSize: '0.74rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  cursor: 'pointer',
                }}
              >
                <ArrowUpDown size={13} />
                Orden: {sortBy === 'oldest' ? 'Antigüedad' : 'Bodega / Puesto'}
              </button>
            )}

            {ungroupedPurchases.length >= 1 && (
              <button
                type="button"
                onClick={handleSuggestByBodega}
                style={{
                  minHeight: '34px',
                  padding: '0 0.7rem',
                  borderRadius: '8px',
                  border: '1px solid #10B981',
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  color: '#34D399',
                  fontWeight: 800,
                  fontSize: '0.75rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  cursor: 'pointer',
                }}
              >
                <Sparkles size={13} />
                Sugerir Grupos por Bodega
              </button>
            )}
          </div>
        </div>

        {ungroupedPurchases.length > 0 && (
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: '0.7rem',
                color: 'var(--ops-text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              value={purchaseSearch}
              onChange={(e) => setPurchaseSearch(e.target.value)}
              placeholder="Buscar por #ID, producto, bodega, proveedor o comprador..."
              style={{
                width: '100%',
                minHeight: '40px',
                padding: '0.4rem 0.7rem 0.4rem 2.1rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.84rem',
                fontWeight: 600,
              }}
            />
          </div>
        )}

        {ungroupedPurchases.length === 0 ? (
          <div
            style={{
              padding: '1.35rem 1rem',
              textAlign: 'center',
              borderRadius: '12px',
              border: '1px dashed var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text-muted)',
              fontWeight: 700,
              fontSize: '0.85rem',
            }}
          >
            {availablePurchases.length === 0
              ? 'No hay compras sueltas pendientes de asignar.'
              : 'Todas las compras pendientes ya están agrupadas para asignar.'}
          </div>
        ) : sortedFilteredUngrouped.length === 0 ? (
          <div
            style={{
              padding: '1.25rem 1rem',
              textAlign: 'center',
              borderRadius: '12px',
              border: '1px dashed var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text-muted)',
              fontWeight: 700,
              fontSize: '0.84rem',
            }}
          >
            Ninguna compra pendiente coincide con &ldquo;{purchaseSearch}&rdquo;.
          </div>
        ) : (
          sortedFilteredUngrouped.map((item) => {
            const loc = resolveBodegaAndPuesto(item);
            const badge = getBodegaBadgeStyle(loc.bodegaKey);
            const estKg = estimatePurchaseWeightKg(item, false);
            const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
            const isDropTarget = dragOverTarget === item.id;
            const buyerName = parseBuyerFromNotes(item.notes);
            const createdTimeLabel = item.created_at
              ? formatBogotaDate(item.created_at, { hour: '2-digit', minute: '2-digit' })
              : '';
            const waitLabel = formatWaitDuration(item.created_at, nowMs);
            const targetGroup =
              validGroups.find((g) => g.id === activeGroupId) ||
              validGroups[validGroups.length - 1] ||
              null;

            return (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => {
                  setDragItemId(item.id);
                  e.dataTransfer.setData('text/plain', item.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  setDragItemId(null);
                  setDragOverTarget(null);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragItemId !== item.id) setDragOverTarget(item.id);
                }}
                onDragLeave={() => setDragOverTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverTarget(null);
                  const sourceId = e.dataTransfer.getData('text/plain') || dragItemId;
                  if (sourceId && sourceId !== item.id) {
                    mergeItemsIntoNewGroup(sourceId, item.id);
                  }
                  setDragItemId(null);
                }}
                style={{
                  width: '100%',
                  minHeight: '58px',
                  padding: '0.7rem 0.8rem',
                  borderRadius: '12px',
                  border: isDropTarget
                    ? '2px dashed #38BDF8'
                    : `1px solid ${badge.border}`,
                  backgroundColor: isDropTarget ? 'rgba(56, 189, 248, 0.14)' : 'var(--ops-surface)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.65rem',
                  cursor: 'grab',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                  <GripVertical size={18} style={{ color: 'var(--ops-text-muted)', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 800,
                        fontSize: '0.92rem',
                        color: 'var(--ops-text)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        {acct ? `${acct} ` : ''}
                        {(item.product?.name || 'PRODUCTO').toUpperCase()}
                      </span>
                      {urgentSeverityByProduct?.has(item.product_id) && (
                        <span
                          style={{
                            padding: '0.1rem 0.42rem',
                            borderRadius: '999px',
                            backgroundColor:
                              urgentSeverityByProduct.get(item.product_id) === 'red'
                                ? 'var(--ops-card-danger-bg)'
                                : 'var(--ops-card-partial-bg)',
                            color:
                              urgentSeverityByProduct.get(item.product_id) === 'red'
                                ? 'var(--ops-badge-danger-text)'
                                : 'var(--ops-badge-warn-text)',
                            border:
                              urgentSeverityByProduct.get(item.product_id) === 'red'
                                ? '1px solid var(--ops-badge-danger-text)'
                                : '1px solid var(--ops-badge-warn-text)',
                            fontSize: '0.66rem',
                            fontWeight: 900,
                          }}
                        >
                          CAMIÓN EN RIESGO
                        </span>
                      )}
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
                      <span
                        style={{
                          padding: '0.1rem 0.45rem',
                          borderRadius: '999px',
                          backgroundColor: badge.bg,
                          color: badge.text,
                          fontWeight: 800,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px',
                        }}
                      >
                        <MapPin size={11} /> {loc.bodegaLabel} · {loc.puestoLabel}
                      </span>
                      <span>· {item.provider?.name || 'Proveedor'}</span>
                      {(createdTimeLabel || waitLabel) && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            color: 'var(--ops-text-muted)',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <Clock size={11} />
                          {createdTimeLabel}
                          {waitLabel ? ` · hace ${waitLabel}` : ''}
                        </span>
                      )}
                      {buyerName && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            color: 'var(--ops-text-muted)',
                            fontWeight: 700,
                          }}
                        >
                          <User size={11} /> {buyerName}
                        </span>
                      )}
                      {item.variant_label && (
                        <span
                          style={{
                            padding: '0.08rem 0.4rem',
                            borderRadius: '6px',
                            backgroundColor: 'var(--ops-chip-bg)',
                            border: '1px solid var(--ops-border)',
                            color: 'var(--ops-text-secondary)',
                            fontWeight: 700,
                            fontSize: '0.7rem',
                          }}
                        >
                          {item.variant_label}
                        </span>
                      )}
                      {item.quality_notes && (
                        <span style={{ color: 'var(--ops-badge-warn-text, #F59E0B)', fontWeight: 700, fontSize: '0.72rem' }}>
                          · {item.quality_notes}
                        </span>
                      )}
                      {(() => {
                        const postponed = parsePostponedFromNotes(item.notes);
                        if (!postponed) return null;
                        return (
                          <span
                            style={{
                              padding: '0.1rem 0.45rem',
                              borderRadius: '999px',
                              backgroundColor: 'rgba(245, 158, 11, 0.16)',
                              color: 'var(--ops-badge-warn-text, #F59E0B)',
                              border: '1px solid rgba(245, 158, 11, 0.4)',
                              fontWeight: 800,
                              fontSize: '0.7rem',
                            }}
                          >
                            Reintentar · {postponed.reason}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ fontWeight: 900, fontSize: '0.92rem', color: 'var(--ops-primary)' }}>
                      {item.quantity} {item.purchase_unit || 'Kg'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>
                      ~{estKg} kg
                    </div>
                  </div>

                  <button
                    type="button"
                    title={targetGroup ? `Agregar a ${targetGroup.name}` : 'Crear grupo (toque rápido)'}
                    onClick={() => createSingleOrAppendGroup(item.id)}
                    style={{
                      minHeight: '38px',
                      padding: '0 0.55rem',
                      borderRadius: '8px',
                      border: '1px solid var(--ops-border)',
                      backgroundColor: 'var(--ops-chip-bg)',
                      color: 'var(--ops-text)',
                      fontWeight: 800,
                      fontSize: '0.74rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      cursor: 'pointer',
                    }}
                  >
                    <FolderPlus size={13} />
                    {targetGroup ? `+ ${targetGroup.name}` : 'Grupo'}
                  </button>

                  {validGroups.length > 0 && (
                    <button
                      type="button"
                      title="Crear un grupo nuevo con este ítem"
                      onClick={() => createNewGroupWithItem(item.id)}
                      style={{
                        minHeight: '38px',
                        padding: '0 0.5rem',
                        borderRadius: '8px',
                        border: '1px solid rgba(16, 185, 129, 0.45)',
                        backgroundColor: 'rgba(16, 185, 129, 0.1)',
                        color: '#34D399',
                        fontWeight: 800,
                        fontSize: '0.72rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={13} />
                      Nuevo
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      </div>

      {/* Monitor de despachos vivos hasta cierre en Recepción (SLA en vivo + reasignación en assigned/accepted) */}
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
            const slaTimer = formatSlaDuration(d.assigned_at, nowMs);
            const isNoResponse = d.status === 'assigned' && elapsedSec >= 45;
            const opName = operatorNameById.get(d.assigned_to) || 'Operador';
            const selectedReassign =
              reassignTargets[d.id] ||
              selectableOperators.find((o) => o.id !== d.assigned_to)?.id ||
              selectableOperators[0]?.id ||
              '';
            const canReassign = canReassignDispatchStatus(d.status);
            const activeItems = dispatchItemsById.get(d.id) || [];
            const liveCount = activeItems.length > 0 ? activeItems.length : d.item_count;
            const rawLiveKg =
              activeItems.length > 0
                ? activeItems.reduce((acc, it) => acc + estimatePurchaseWeightKg(it, true), 0)
                : Number(d.total_estimated_kg || 0);
            const liveKg = Math.round(rawLiveKg * 10) / 10;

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
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 900, fontSize: '0.9rem', color: 'var(--ops-text)', fontVariantNumeric: 'tabular-nums' }}>
                      {d.dispatch_code} · {opName} · {liveCount} ítems ({liveKg} kg)
                    </span>
                    {(() => {
                      const partialItemsCount = (dispatchItemsById.get(d.id) || []).filter(
                        (p) =>
                          p.status === 'partial_pickup' ||
                          (p.pickup_loaded_at != null && Number(p.picked_up_quantity || 0) < Number(p.quantity || 0))
                      ).length;
                      if (partialItemsCount === 0) return null;
                      return (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            padding: '0.15rem 0.5rem',
                            borderRadius: '999px',
                            fontSize: '0.7rem',
                            fontWeight: 900,
                            backgroundColor: 'var(--ops-pill-partial-bg)',
                            color: 'var(--ops-pill-partial-text)',
                          }}
                        >
                          <AlertTriangle size={11} /> Parcial ({partialItemsCount})
                        </span>
                      );
                    })()}
                  </div>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '0.2rem 0.55rem',
                      borderRadius: '999px',
                      fontSize: '0.74rem',
                      fontWeight: 900,
                      fontVariantNumeric: 'tabular-nums',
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
                        <AlertTriangle size={12} /> Sin respuesta · SLA {slaTimer}
                      </>
                    ) : d.status === 'assigned' ? (
                      <>
                        <Clock size={12} /> Esperando aceptación · SLA {slaTimer}
                      </>
                    ) : d.status === 'accepted' ? (
                      <>
                        <Clock size={12} /> En recogida · SLA {slaTimer}
                      </>
                    ) : (
                      <>
                        <PackageCheck size={12} /> En espera de Recepción · SLA {slaTimer}
                      </>
                    )}
                  </span>
                </div>

                {(() => {
                  const assignedItems = dispatchItemsById.get(d.id) || [];
                  if (assignedItems.length === 0) return null;
                  return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                      {assignedItems.slice(0, 4).map((p) => {
                        const loc = resolveBodegaAndPuesto(p);
                        return (
                          <span
                            key={p.id}
                            style={{
                              padding: '0.15rem 0.45rem',
                              borderRadius: '7px',
                              backgroundColor: 'var(--ops-chip-bg)',
                              border: '1px solid var(--ops-border)',
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              color: 'var(--ops-text-secondary)',
                            }}
                          >
                            {p.product?.accounting_id ? `#${p.product.accounting_id} ` : ''}
                            {p.product?.name || 'Producto'} · {loc.bodegaLabel}
                          </span>
                        );
                      })}
                      {assignedItems.length > 4 && (
                        <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)', padding: '0.15rem 0.25rem' }}>
                          +{assignedItems.length - 4} más
                        </span>
                      )}
                    </div>
                  );
                })()}

                {canReassign && selectableOperators.length > 0 && (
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
                      {selectableOperators.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={reassigningId === d.id || !selectedReassign || selectedReassign.startsWith('collab:')}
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
    </>
  );
}
