'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpLeft,
  Brush,
  Camera,
  CheckCircle2,
  ExternalLink,
  HeartHandshake,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { addBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { RCA_CATEGORIES_L1, RESPONSIBLE_PARTIES } from '@/lib/rcaTaxonomy';
import {
  EVIDENCE_AND_RCA_REQUIRED_ACTIONS,
  RED_BOX_REASON_LABELS,
  RED_BOX_STAGE_LABELS,
  RED_BOX_STATUS_LABELS,
  RedBoxAction,
  RedBoxDispositionBreakdown,
  RedBoxImputedResponsible,
  RedBoxOriginStage,
  RedBoxReason,
  RedBoxStage,
  UPSTREAM_STAGE_MAP,
} from '@/lib/ops/redBoxEngine';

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
  root_product_id?: string | null;
  root_quantity?: number | null;
  root_unit?: string | null;
  quantity: number;
  unit: string;
  origin_stage: RedBoxOriginStage;
  current_stage: RedBoxStage;
  status: string;
  quarantine_applied?: boolean;
  reason: RedBoxReason;
  notes?: string | null;
  evidence_url?: string | null;
  rca_category_l1?: string | null;
  rca_category_l2?: string | null;
  imputed_responsible?: RedBoxImputedResponsible | null;
  created_at: string;
  closed_at?: string | null;
  product?: {
    id?: string;
    name?: string | null;
    accounting_id?: string | number | null;
    unit_of_measure?: string | null;
  } | null;
  transitions?: RedBoxTransitionRow[];
}

interface MetricsSummary {
  openCount: number;
  closedCount: number;
  intramurosRootKg: number;
  extramurosQualityKg: number;
  containmentRatePct: number | null;
  providerRecoveryRatePct: number | null;
  dispositionBreakdown: RedBoxDispositionBreakdown;
  byOriginStage: Record<string, number>;
}

interface ProviderNoveltyRow {
  id: string;
  novelty_type: string;
  quantity: number;
  unit?: string | null;
  reason?: string | null;
  description?: string | null;
  resolved?: boolean;
  created_at: string;
  product?: { id?: string; name?: string | null; accounting_id?: string | number | null } | null;
  provider?: { id?: string; name?: string | null } | null;
}

interface WeightDiscrepancyRow {
  id: string;
  expected_quantity: number;
  received_quantity: number;
  excess_quantity: number;
  status: string;
  created_at: string;
  product?: { id?: string; name?: string | null; accounting_id?: string | number | null } | null;
}

interface ProductOption {
  id: string;
  name: string;
  accounting_id?: number | string | null;
  unit_of_measure?: string | null;
}

interface QualityTowerInternalTabProps {
  showToast: (msg: string, type?: 'success' | 'error') => void;
}

const ORIGIN_OPTIONS: { value: RedBoxOriginStage; label: string }[] = [
  { value: 'rectificar', label: 'Rectificar (Muelle)' },
  { value: 'alistar', label: 'Alistar (Picking)' },
  { value: 'inventario', label: 'Inventario (Bodega)' },
  { value: 'recepcion', label: 'Recepción' },
  { value: 'recogida', label: 'Recogida (Plaza)' },
  { value: 'transporte', label: 'Transporte' },
  { value: 'devoluciones', label: 'Devoluciones (Puente)' },
];

const ACTION_TITLES: Partial<Record<RedBoxAction, string>> = {
  scrapped_merma: 'Cerrar como Merma / Avería (Col Q)',
  scrapped_cleaning: 'Cerrar como Basura / Descapote (Col R)',
  donated: 'Cerrar como Donación Banco de Alimentos (Col X)',
  returned_provider: 'Devolver a Proveedor (Col G2 + Novedad)',
};

async function uploadRedBoxPhoto(file: File): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const filePath = `red-box/${Date.now()}-${safeName}`;
  const buckets = ['vouchers', 'delivery-evidence', 'inventory-evidence', 'task-attachments'];
  let lastError = 'No se pudo subir la foto';

  for (const bucket of buckets) {
    const { error } = await supabase.storage.from(bucket).upload(filePath, file, {
      cacheControl: '3600',
      upsert: false,
    });
    if (!error) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
      if (data?.publicUrl) return data.publicUrl;
    } else {
      lastError = error.message;
    }
  }
  throw new Error(lastError);
}

export default function QualityTowerInternalTab({ showToast }: QualityTowerInternalTabProps) {
  const todayStr = useMemo(() => getBogotaDateString(), []);
  const [fromDate, setFromDate] = useState<string>(() => addBogotaDays(getBogotaDateString(), -6));
  const [toDate, setToDate] = useState<string>(() => getBogotaDateString());
  const [loading, setLoading] = useState<boolean>(true);
  const [actingId, setActingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'open' | 'closed' | 'all'>('open');

  const [summary, setSummary] = useState<MetricsSummary | null>(null);
  const [items, setItems] = useState<RedBoxItemRow[]>([]);
  const [providerNovelties, setProviderNovelties] = useState<ProviderNoveltyRow[]>([]);
  const [weightDiscrepancies, setWeightDiscrepancies] = useState<WeightDiscrepancyRow[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [createQty, setCreateQty] = useState('1');
  const [createOrigin, setCreateOrigin] = useState<RedBoxOriginStage>('inventario');
  const [createReason, setCreateReason] = useState<RedBoxReason>('calidad_fuera_estandar');
  const [createNotes, setCreateNotes] = useState('');
  const [createEvidenceUrl, setCreateEvidenceUrl] = useState('');
  const [uploadingCreatePhoto, setUploadingCreatePhoto] = useState(false);
  const [createQuarantine, setCreateQuarantine] = useState(true);
  const [creating, setCreating] = useState(false);

  // Closure modal state (foto + RCA obligatoria)
  const [closureTarget, setClosureTarget] = useState<{ item: RedBoxItemRow; action: RedBoxAction } | null>(null);
  const [closureEvidenceUrl, setClosureEvidenceUrl] = useState('');
  const [uploadingClosurePhoto, setUploadingClosurePhoto] = useState(false);
  const [closureRcaL1, setClosureRcaL1] = useState('');
  const [closureRcaL2, setClosureRcaL2] = useState('');
  const [closureResponsible, setClosureResponsible] = useState<RedBoxImputedResponsible>('proveedor');
  const [closureNotes, setClosureNotes] = useState('');

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const loadMetrics = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/ops/red-box/metrics?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`,
        { headers }
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setSummary(json.summary || null);
      setItems(Array.isArray(json.items) ? json.items : []);
      setProviderNovelties(Array.isArray(json.providerNovelties) ? json.providerNovelties : []);
      setWeightDiscrepancies(Array.isArray(json.weightDiscrepancies) ? json.weightDiscrepancies : []);
    } catch (err: unknown) {
      setFetchError(err instanceof Error ? err.message : 'Error cargando métricas de Caja Roja');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, getAuthHeaders]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  useEffect(() => {
    if (!showCreateForm || products.length > 0) return;
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('products')
        .select('id, name, accounting_id, unit_of_measure')
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (active && Array.isArray(data)) {
        setProducts(data as ProductOption[]);
      }
    })();
    return () => {
      active = false;
    };
  }, [showCreateForm, products.length]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase().replace(/^#/, '');
    if (!q) return products.slice(0, 30);
    return products
      .filter((p) => {
        const acc = p.accounting_id !== null && p.accounting_id !== undefined ? String(p.accounting_id) : '';
        return p.name.toLowerCase().includes(q) || acc.includes(q);
      })
      .slice(0, 30);
  }, [products, productQuery]);

  const visibleItems = useMemo(() => {
    if (statusFilter === 'open') return items.filter((i) => i.status === 'open_quarantine');
    if (statusFilter === 'closed') return items.filter((i) => i.status !== 'open_quarantine');
    return items;
  }, [items, statusFilter]);

  const selectedL1Obj = useMemo(
    () => RCA_CATEGORIES_L1.find((c) => c.code === closureRcaL1) || null,
    [closureRcaL1]
  );

  const executeTransition = async (
    id: string,
    toStage: RedBoxStage,
    action: RedBoxAction,
    extra?: {
      evidenceUrl?: string | null;
      rcaCategoryL1?: string | null;
      rcaCategoryL2?: string | null;
      imputedResponsible?: RedBoxImputedResponsible | null;
      notes?: string | null;
    }
  ) => {
    setActingId(id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/ops/red-box/${encodeURIComponent(id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ toStage, action, ...extra }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.error || `Error (${res.status})`, 'error');
        return false;
      }
      showToast(`Caja Roja actualizada (${RED_BOX_STAGE_LABELS[toStage] || toStage})`, 'success');
      await loadMetrics();
      return true;
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error ejecutando transición', 'error');
      return false;
    } finally {
      setActingId(null);
    }
  };

  const handleActionClick = (item: RedBoxItemRow, toStage: RedBoxStage, action: RedBoxAction) => {
    if (EVIDENCE_AND_RCA_REQUIRED_ACTIONS.includes(action)) {
      const defaultL1 = item.rca_category_l1 || RCA_CATEGORIES_L1[0]?.code || 'calidad_producto';
      const l1Obj = RCA_CATEGORIES_L1.find((c) => c.code === defaultL1);
      setClosureEvidenceUrl(item.evidence_url || '');
      setClosureRcaL1(defaultL1);
      setClosureRcaL2(item.rca_category_l2 || l1Obj?.subtypes[0]?.code || '');
      setClosureResponsible(
        item.imputed_responsible ||
          (l1Obj?.subtypes[0]?.typicalResponsible as RedBoxImputedResponsible) ||
          'proveedor'
      );
      setClosureNotes('');
      setClosureTarget({ item, action });
      return;
    }
    void executeTransition(item.id, toStage, action);
  };

  const handleConfirmClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closureTarget) return;
    if (!closureEvidenceUrl.trim()) {
      showToast('Debes subir una fotografía de evidencia (SPEC Regla 5).', 'error');
      return;
    }
    if (!closureRcaL1 || !closureResponsible) {
      showToast('Selecciona Macrocausa RCA (L1) y Responsable Imputado.', 'error');
      return;
    }
    const ok = await executeTransition(closureTarget.item.id, 'cerrado', closureTarget.action, {
      evidenceUrl: closureEvidenceUrl.trim(),
      rcaCategoryL1: closureRcaL1,
      rcaCategoryL2: closureRcaL2 || null,
      imputedResponsible: closureResponsible,
      notes: closureNotes.trim() || null,
    });
    if (ok) {
      setClosureTarget(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = Number(createQty.replace(',', '.'));
    if (!selectedProductId || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      showToast('Selecciona un producto e ingresa cantidad > 0', 'error');
      return;
    }
    const chosen = products.find((p) => p.id === selectedProductId);
    const shouldQuarantinePayload =
      createOrigin === 'devoluciones' || createOrigin === 'recogida' ? false : createQuarantine;
    setCreating(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ops/red-box', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          productId: selectedProductId,
          quantity: qtyNum,
          unit: chosen?.unit_of_measure || 'Kg',
          originStage: createOrigin,
          reason: createReason,
          notes: createNotes.trim() || null,
          evidenceUrl: createEvidenceUrl.trim() || null,
          quarantineFromAvailableStock: shouldQuarantinePayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.error || `Error creando Caja Roja (${res.status})`, 'error');
        return;
      }
      showToast(`Caja Roja ${json?.item?.red_box_code || ''} creada`, 'success');
      setShowCreateForm(false);
      setCreateNotes('');
      setCreateEvidenceUrl('');
      setCreateQty('1');
      setSelectedProductId('');
      await loadMetrics();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error creando Caja Roja', 'error');
    } finally {
      setCreating(false);
    }
  };

  const breakdown = summary?.dispositionBreakdown;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', paddingTop: '0.5rem' }}>
      {/* Barra de controles */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '14px',
          padding: '0.85rem 1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <AlertOctagon size={18} style={{ color: '#DC2626' }} />
          <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#0F172A' }}>
            Torre de Calidad Interna (Caja Roja Intramuros)
          </span>
          <span
            style={{
              fontSize: '0.7rem',
              fontWeight: 700,
              padding: '0.15rem 0.55rem',
              borderRadius: '999px',
              backgroundColor: '#FEF2F2',
              color: '#991B1B',
              border: '1px solid #FECACA',
            }}
          >
            Kardex Padre-Hijo 1x · Foto + RCA
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
            Desde
            <input
              type="date"
              value={fromDate}
              max={toDate}
              onChange={(e) => setFromDate(e.target.value || fromDate)}
              style={{
                marginLeft: '0.35rem',
                padding: '0.35rem 0.5rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.75rem',
              }}
            />
          </label>
          <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
            Hasta
            <input
              type="date"
              value={toDate}
              max={todayStr}
              onChange={(e) => setToDate(e.target.value || toDate)}
              style={{
                marginLeft: '0.35rem',
                padding: '0.35rem 0.5rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.75rem',
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void loadMetrics()}
            disabled={loading}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.45rem 0.75rem',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              backgroundColor: '#F8FAFC',
              color: '#334155',
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.45rem 0.85rem',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: '#DC2626',
              color: '#FFFFFF',
              fontSize: '0.75rem',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            {showCreateForm ? <X size={14} /> : <Plus size={14} />}
            <span>{showCreateForm ? 'Cerrar' : 'Nueva Caja Roja'}</span>
          </button>
        </div>
      </div>

      {/* Formulario crear Caja Roja */}
      {showCreateForm && (
        <form
          onSubmit={handleCreate}
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #FECACA',
            borderRadius: '14px',
            padding: '1rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <div style={{ gridColumn: '1 / -1', fontWeight: 800, fontSize: '0.85rem', color: '#991B1B' }}>
            Registrar Contención en Caja Roja (Escenario 614)
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
              Buscar producto (#ID Contable o nombre)
            </label>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: '10px', top: '10px', color: '#94A3B8' }} />
              <input
                type="text"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Ej: #211 o Aguacate"
                style={{
                  width: '100%',
                  padding: '0.45rem 0.6rem 0.45rem 1.9rem',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  fontSize: '0.78rem',
                }}
              />
            </div>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              required
              style={{
                padding: '0.45rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.78rem',
                backgroundColor: '#FFFFFF',
              }}
            >
              <option value="">Selecciona producto...</option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.accounting_id !== null && p.accounting_id !== undefined ? `#${p.accounting_id} ` : ''}
                  {p.name} ({p.unit_of_measure || 'Kg'})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Cantidad</label>
            <input
              type="text"
              inputMode="decimal"
              value={createQty}
              onChange={(e) => setCreateQty(e.target.value)}
              required
              style={{
                padding: '0.45rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.78rem',
              }}
            />
            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginTop: '0.25rem' }}>
              Etapa de Origen
            </label>
            <select
              value={createOrigin}
              onChange={(e) => setCreateOrigin(e.target.value as RedBoxOriginStage)}
              style={{
                padding: '0.45rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.78rem',
                backgroundColor: '#FFFFFF',
              }}
            >
              {ORIGIN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Motivo</label>
            <select
              value={createReason}
              onChange={(e) => setCreateReason(e.target.value as RedBoxReason)}
              style={{
                padding: '0.45rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.78rem',
                backgroundColor: '#FFFFFF',
              }}
            >
              {Object.entries(RED_BOX_REASON_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginTop: '0.25rem' }}>
              Notas
            </label>
            <input
              type="text"
              value={createNotes}
              onChange={(e) => setCreateNotes(e.target.value)}
              placeholder="Detalle de calidad observado"
              style={{
                padding: '0.45rem 0.6rem',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                fontSize: '0.78rem',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
              Foto de evidencia (opcional al abrir)
            </label>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.45rem 0.65rem',
                borderRadius: '8px',
                border: '1px dashed #94A3B8',
                backgroundColor: '#F8FAFC',
                fontSize: '0.75rem',
                fontWeight: 700,
                color: '#334155',
                cursor: 'pointer',
              }}
            >
              {uploadingCreatePhoto ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
              <span>{createEvidenceUrl ? 'Foto cargada (cambiar)' : 'Subir foto a Storage'}</span>
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingCreatePhoto(true);
                  try {
                    const url = await uploadRedBoxPhoto(file);
                    setCreateEvidenceUrl(url);
                    showToast('Foto subida correctamente', 'success');
                  } catch (err: unknown) {
                    showToast(err instanceof Error ? err.message : 'Error subiendo foto', 'error');
                  } finally {
                    setUploadingCreatePhoto(false);
                  }
                }}
              />
            </label>
          </div>

          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', fontWeight: 600, color: '#334155' }}>
              <input
                type="checkbox"
                checked={createOrigin === 'devoluciones' || createOrigin === 'recogida' ? false : createQuarantine}
                disabled={createOrigin === 'devoluciones' || createOrigin === 'recogida'}
                onChange={(e) => setCreateQuarantine(e.target.checked)}
              />
              <span>Aislar de stock disponible (available → in_process en raíz familiar)</span>
            </label>
            <button
              type="submit"
              disabled={creating || uploadingCreatePhoto}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.5rem 1rem',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#0D7A57',
                color: '#FFFFFF',
                fontSize: '0.78rem',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {creating ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>Crear Caja Roja</span>
            </button>
          </div>
        </form>
      )}

      {fetchError && (
        <div
          style={{
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#991B1B',
            padding: '0.75rem 1rem',
            borderRadius: '10px',
            fontSize: '0.8rem',
            fontWeight: 700,
          }}
        >
          {fetchError}
        </div>
      )}

      {/* 4 KPIs superiores */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '12px',
        }}
      >
        <div style={{ backgroundColor: '#FFFFFF', padding: '1rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase' }}>
            Tasa de Contención Interna
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0F172A', marginTop: '0.25rem' }}>
            {summary?.containmentRatePct !== null && summary?.containmentRatePct !== undefined
              ? `${summary.containmentRatePct}%`
              : 'N/A'}
          </div>
          <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '0.2rem' }}>
            Atajado antes de despacho vs total calidad
          </div>
        </div>

        <div style={{ backgroundColor: '#FFFFFF', padding: '1rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase' }}>
            Abiertos en Cuarentena
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#DC2626', marginTop: '0.25rem' }}>
            {summary?.openCount ?? 0}
          </div>
          <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '0.2rem' }}>
            Cerrados en ventana: {summary?.closedCount ?? 0}
          </div>
        </div>

        <div style={{ backgroundColor: '#FFFFFF', padding: '1rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase' }}>
            Recuperado a Proveedor
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0D7A57', marginTop: '0.25rem' }}>
            {summary?.providerRecoveryRatePct !== null && summary?.providerRecoveryRatePct !== undefined
              ? `${summary.providerRecoveryRatePct}%`
              : 'N/A'}
          </div>
          <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '0.2rem' }}>
            {breakdown?.returnedToProvider ?? 0} devueltos a proveedor
          </div>
        </div>

        <div style={{ backgroundColor: '#FFFFFF', padding: '1rem', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase' }}>
            Intramuros vs Extramuros (Kg)
          </div>
          <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#0F172A', marginTop: '0.25rem' }}>
            {summary?.intramurosRootKg ?? 0} / {summary?.extramurosQualityKg ?? 0} Kg
          </div>
          <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '0.2rem' }}>
            Masa raíz contenida vs devoluciones ruta
          </div>
        </div>
      </section>

      {/* Cola de Cajas Rojas */}
      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            {(['open', 'closed', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                style={{
                  padding: '0.38rem 0.75rem',
                  borderRadius: '8px',
                  border: statusFilter === tab ? 'none' : '1px solid #CBD5E1',
                  backgroundColor: statusFilter === tab ? '#0F172A' : '#FFFFFF',
                  color: statusFilter === tab ? '#FFFFFF' : '#475569',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {tab === 'open' ? 'Abiertos' : tab === 'closed' ? 'Cerrados' : 'Todos'}
              </button>
            ))}
          </div>

          {breakdown && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
              <span>OK: {breakdown.clearedOk}</span>
              <span>· Donado: {breakdown.donated}</span>
              <span>· Avería Col Q: {breakdown.scrappedMerma}</span>
              <span>· Basura Col R: {breakdown.cleanedWaste}</span>
              <span>· Proveedor: {breakdown.returnedToProvider}</span>
              <span>· Reposición: {breakdown.replacementRequested}</span>
            </div>
          )}
        </div>

        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
            Cargando casos de Caja Roja...
          </div>
        ) : visibleItems.length === 0 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
            Sin registros de Caja Roja para el filtro seleccionado.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
            {visibleItems.map((item) => {
              const upstreamTargets = UPSTREAM_STAGE_MAP[item.current_stage] || [];
              const isOpen = item.status === 'open_quarantine';
              const isBusy = actingId === item.id;
              const accId = item.product?.accounting_id;

              return (
                <div
                  key={item.id}
                  style={{
                    border: isOpen ? '1px solid #FECACA' : '1px solid #E2E8F0',
                    backgroundColor: isOpen ? '#FFFDFD' : '#F8FAFC',
                    borderRadius: '12px',
                    padding: '0.85rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.84rem', color: '#B91C1C' }}>
                        {item.red_box_code}
                      </span>
                      <span style={{ fontWeight: 800, fontSize: '0.86rem', color: '#0F172A' }}>
                        {accId !== null && accId !== undefined ? `#${accId} ` : ''}
                        {item.product?.name || 'Producto'}
                      </span>
                      <span
                        style={{
                          padding: '0.15rem 0.5rem',
                          borderRadius: '6px',
                          backgroundColor: '#E2E8F0',
                          color: '#1E293B',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                        }}
                      >
                        {item.quantity} {item.unit}
                        {item.root_quantity ? ` (Raíz: ${item.root_quantity} ${item.root_unit || 'Kg'})` : ''}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '0.15rem 0.55rem',
                          borderRadius: '999px',
                          backgroundColor: '#EFF6FF',
                          color: '#1D4ED8',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                        }}
                      >
                        {RED_BOX_STAGE_LABELS[item.origin_stage] || item.origin_stage} →{' '}
                        {RED_BOX_STAGE_LABELS[item.current_stage] || item.current_stage}
                      </span>
                      <span
                        style={{
                          padding: '0.15rem 0.55rem',
                          borderRadius: '999px',
                          backgroundColor: isOpen ? '#FEF2F2' : '#ECFDF5',
                          color: isOpen ? '#991B1B' : '#047857',
                          fontSize: '0.7rem',
                          fontWeight: 800,
                        }}
                      >
                        {RED_BOX_STATUS_LABELS[item.status as keyof typeof RED_BOX_STATUS_LABELS] || item.status}
                      </span>
                    </div>
                  </div>

                  <div style={{ fontSize: '0.74rem', color: '#475569', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
                    <span>Motivo: {RED_BOX_REASON_LABELS[item.reason] || item.reason}</span>
                    <span>
                      Fecha: {formatBogotaDate(item.created_at, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {item.quarantine_applied && <span>Stock aislado en in_process</span>}
                    {item.imputed_responsible && (
                      <span style={{ fontWeight: 700, color: '#0F172A' }}>
                        Imputado: {RESPONSIBLE_PARTIES[item.imputed_responsible]?.label || item.imputed_responsible}
                      </span>
                    )}
                    {item.rca_category_l1 && <span>RCA: {item.rca_category_l1}</span>}
                    {item.evidence_url && (
                      <a
                        href={item.evidence_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#2563EB', fontWeight: 700 }}
                      >
                        <ExternalLink size={12} />
                        <span>Ver foto</span>
                      </a>
                    )}
                    {item.notes && <span>Nota: {item.notes}</span>}
                  </div>

                  {isOpen && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', paddingTop: '0.25rem' }}>
                      {upstreamTargets.map((target) => (
                        <button
                          key={target}
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleActionClick(item, target, 'escalated_upstream')}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '0.35rem 0.65rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            color: '#1E293B',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          <ArrowUpLeft size={13} />
                          <span>Escalar a {RED_BOX_STAGE_LABELS[target] || target}</span>
                        </button>
                      ))}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'cleared_ok')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#0D7A57',
                          color: '#FFFFFF',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <ShieldCheck size={13} />
                        <span>Liberar OK</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'donated')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#2563EB',
                          color: '#FFFFFF',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <HeartHandshake size={13} />
                        <span>Donar (Col X)</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'scrapped_merma')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#DC2626',
                          color: '#FFFFFF',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <Trash2 size={13} />
                        <span>Avería (Col Q)</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'scrapped_cleaning')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#7C3AED',
                          color: '#FFFFFF',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <Brush size={13} />
                        <span>Basura / Descapote (Col R)</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'returned_provider')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#D97706',
                          color: '#FFFFFF',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <Undo2 size={13} />
                        <span>Devolver a Proveedor</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleActionClick(item, 'cerrado', 'replacement_triggered')}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.35rem 0.65rem',
                          borderRadius: '8px',
                          border: '1px solid #94A3B8',
                          backgroundColor: '#F1F5F9',
                          color: '#0F172A',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        <RotateCcw size={13} />
                        <span>Solicitar Reposición</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de Cierre Obligatorio con Foto + RCA */}
      {closureTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 250,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <form
            onSubmit={handleConfirmClosure}
            style={{
              width: '100%',
              maxWidth: '480px',
              backgroundColor: '#FFFFFF',
              borderRadius: '16px',
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.25)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 900, fontSize: '0.95rem', color: '#0F172A' }}>
                {ACTION_TITLES[closureTarget.action] || 'Cerrar Caja Roja'}
              </span>
              <button
                type="button"
                onClick={() => setClosureTarget(null)}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ fontSize: '0.78rem', color: '#475569' }}>
              Caso <strong>{closureTarget.item.red_box_code}</strong> ·{' '}
              {closureTarget.item.product?.accounting_id ? `#${closureTarget.item.product.accounting_id} ` : ''}
              {closureTarget.item.product?.name || 'Producto'} ({closureTarget.item.quantity} {closureTarget.item.unit})
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <label style={{ fontSize: '0.74rem', fontWeight: 800, color: '#0F172A' }}>
                Evidencia Fotográfica Obligatoria (SPEC Regla 5)
              </label>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '0.5rem 0.75rem',
                  borderRadius: '8px',
                  border: closureEvidenceUrl ? '1px solid #10B981' : '1.5px dashed #DC2626',
                  backgroundColor: closureEvidenceUrl ? '#ECFDF5' : '#FEF2F2',
                  color: closureEvidenceUrl ? '#047857' : '#991B1B',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {uploadingClosurePhoto ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                <span>{closureEvidenceUrl ? 'Foto cargada (clic para reemplazar)' : 'Subir foto de evidencia'}</span>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploadingClosurePhoto(true);
                    try {
                      const url = await uploadRedBoxPhoto(file);
                      setClosureEvidenceUrl(url);
                      showToast('Foto de evidencia subida', 'success');
                    } catch (err: unknown) {
                      showToast(err instanceof Error ? err.message : 'Error subiendo foto', 'error');
                    } finally {
                      setUploadingClosurePhoto(false);
                    }
                  }}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Macrocausa RCA (L1)</label>
                <select
                  value={closureRcaL1}
                  onChange={(e) => {
                    const code = e.target.value;
                    setClosureRcaL1(code);
                    const found = RCA_CATEGORIES_L1.find((c) => c.code === code);
                    setClosureRcaL2(found?.subtypes[0]?.code || '');
                  }}
                  required
                  style={{ padding: '0.45rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
                >
                  {RCA_CATEGORIES_L1.map((cat) => (
                    <option key={cat.code} value={cat.code}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Subtipo RCA (L2)</label>
                <select
                  value={closureRcaL2}
                  onChange={(e) => setClosureRcaL2(e.target.value)}
                  style={{ padding: '0.45rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
                >
                  {(selectedL1Obj?.subtypes || []).map((st) => (
                    <option key={st.code} value={st.code}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Responsable Imputado</label>
              <select
                value={closureResponsible}
                onChange={(e) => setClosureResponsible(e.target.value as RedBoxImputedResponsible)}
                required
                style={{ padding: '0.45rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
              >
                {Object.entries(RESPONSIBLE_PARTIES).map(([key, info]) => (
                  <option key={key} value={key}>
                    {info.label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Observaciones de Cierre</label>
              <input
                type="text"
                value={closureNotes}
                onChange={(e) => setClosureNotes(e.target.value)}
                placeholder="Detalle de disposición final"
                style={{ padding: '0.45rem 0.6rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
              <button
                type="button"
                onClick={() => setClosureTarget(null)}
                style={{
                  padding: '0.45rem 0.85rem',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#FFFFFF',
                  color: '#475569',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={actingId === closureTarget.item.id || uploadingClosurePhoto}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '0.45rem 0.95rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0D7A57',
                  color: '#FFFFFF',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {actingId === closureTarget.item.id ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>Confirmar Cierre</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Resumen compacto de novedades de proveedor y discrepancias de peso */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '0.84rem', color: '#0F172A', marginBottom: '0.6rem' }}>
            <Package size={15} />
            <span>Novedades de Proveedor ({providerNovelties.length})</span>
          </div>
          {providerNovelties.length === 0 ? (
            <div style={{ fontSize: '0.76rem', color: '#64748B' }}>Sin novedades registradas en el rango.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '220px', overflowY: 'auto' }}>
              {providerNovelties.slice(0, 15).map((n) => (
                <div key={n.id} style={{ fontSize: '0.74rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.35rem' }}>
                  <div style={{ fontWeight: 700, color: '#0F172A' }}>
                    {n.product?.accounting_id ? `#${n.product.accounting_id} ` : ''}
                    {n.product?.name || 'Producto'} · {n.quantity} {n.unit || 'Kg'}
                  </div>
                  <div style={{ color: '#64748B' }}>
                    {n.provider?.name || 'Proveedor'} · {n.reason || n.novelty_type} · {formatBogotaDate(n.created_at, { day: '2-digit', month: '2-digit' })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '0.84rem', color: '#0F172A', marginBottom: '0.6rem' }}>
            <Scale size={15} />
            <span>Discrepancias de Báscula ({weightDiscrepancies.length})</span>
          </div>
          {weightDiscrepancies.length === 0 ? (
            <div style={{ fontSize: '0.76rem', color: '#64748B' }}>Sin discrepancias de peso en el rango.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '220px', overflowY: 'auto' }}>
              {weightDiscrepancies.slice(0, 15).map((w) => (
                <div key={w.id} style={{ fontSize: '0.74rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.35rem' }}>
                  <div style={{ fontWeight: 700, color: '#0F172A' }}>
                    {w.product?.accounting_id ? `#${w.product.accounting_id} ` : ''}
                    {w.product?.name || 'Producto'} · Esperado {w.expected_quantity} / Recibido {w.received_quantity}
                  </div>
                  <div style={{ color: '#64748B', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <AlertTriangle size={12} style={{ color: '#D97706' }} />
                    <span>Excedente {w.excess_quantity} · {w.status} · {formatBogotaDate(w.created_at, { day: '2-digit', month: '2-digit' })}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
