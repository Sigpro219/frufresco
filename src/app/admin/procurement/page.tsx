'use client';

import React, { Suspense, useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  FileSpreadsheet,
  Calendar,
  CalendarRange,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  RefreshCw,
  Wallet,
  Receipt,
  Package,
  Truck,
  History,
  Search,
  ChevronRight,
  CheckSquare,
  Square,
  ShieldAlert,
  PenTool,
  Printer,
  X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME, formatMoney } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import {
  getBogotaDateString,
  addBogotaDays,
  getBogotaDayRangeUtcIso,
  formatBogotaDate,
} from '@/lib/dateUtils';
import { convertQtyToFamilyRoot } from '@/lib/inventory/productFamilyHierarchy';
import {
  downloadWorldOfficeProcurementXlsx,
  type WorldOfficeProcurementRowInput,
} from '@/lib/procurement/worldOfficeProcurementExport';

const CeoProcurementCashTab = dynamic(
  () => import('@/components/transport/CeoProcurementCashTab'),
  { ssr: false }
);

type ActiveTab = 'products' | 'services' | 'cash' | 'history';
type DateMode = 'day' | 'range';
type FilterPill =
  | 'all'
  | 'ready'
  | 'pending_reception'
  | 'coq'
  | 'missing_ids'
  | 'cash'
  | 'credit'
  | 'settled';

interface ProductRow {
  id: string;
  task_id?: string | null;
  product_id: string;
  provider_id: string | null;
  quantity: number;
  unit_price: number;
  total_cost: number;
  purchase_unit?: string | null;
  payment_method?: string | null;
  settlement_status?: string | null;
  settlement_batch_id?: string | null;
  dsi_number?: number | null;
  eq_number?: number | null;
  vendor_signature_url?: string | null;
  vendor_signature_data?: string | null;
  created_at: string;
  product?: {
    id: string;
    name: string;
    accounting_id?: number | string | null;
    unit_of_measure?: string | null;
    weight_kg?: number | null;
    parent_id?: string | null;
  } | null;
  provider?: {
    id: string;
    name: string;
    tax_id?: string | null;
    billing_type?: string | null;
    credit_days?: number | null;
    payment_condition?: string | null;
  } | null;
  task?: {
    id: string;
    delivery_date?: string | null;
  } | null;
}

interface ServiceRow {
  id: string;
  category: string;
  puc_code?: string | null;
  description: string;
  amount: number;
  payment_method?: string | null;
  voucher_url?: string | null;
  settlement_status?: string | null;
  settlement_batch_id?: string | null;
  dsi_number?: number | null;
  eq_number?: number | null;
  audit_status?: string | null;
  ap_payment_status?: string | null;
  created_at: string;
  provider_id?: string | null;
  provider?: {
    id: string;
    name: string;
    tax_id?: string | null;
    credit_days?: number | null;
    payment_condition?: string | null;
  } | null;
  vehicle?: {
    id: string;
    plate: string;
  } | null;
}

interface ComputedProductRow extends ProductRow {
  deliveryDate: string;
  payMethod: 'cash' | 'credit';
  netReceivedRootQty: number;
  woQuantity: number;
  woUnit: 'kg' | 'Und.';
  coqDeductions: number;
  hasOpenCoq: boolean;
  woTotalLine: number;
  woUnitValue: number;
  hasVendorSig: boolean;
  blockers: string[];
  isReady: boolean;
  isSettled: boolean;
}

interface ComputedServiceRow extends ServiceRow {
  deliveryDate: string;
  payMethod: 'cash' | 'credit';
  effectivePuc: string;
  blockers: string[];
  isReady: boolean;
  isSettled: boolean;
}

interface SettlementBatchRow {
  id: string;
  scope: 'products' | 'services';
  date_from: string;
  date_to: string;
  dsi_start: number;
  dsi_end: number;
  eq_start: number;
  eq_end: number;
  documents_count: number;
  items_count: number;
  total_cash: number;
  total_credit: number;
  created_at: string;
}

function computeProductReconciliation(
  purchases: ProductRow[],
  receptionMap: Record<string, number>,
  coqMap: Record<string, { pendingCount: number; deduction: number }>,
  allProductsById: Record<string, any>
): ComputedProductRow[] {
  return purchases.map((p) => {
    const deliveryDate = p.task?.delivery_date || getBogotaDateString(p.created_at);
    const payMethod: 'cash' | 'credit' =
      (p.payment_method || 'cash').toLowerCase() === 'credit' ? 'credit' : 'cash';
    const netReceivedRootQty = receptionMap[p.id] || 0;
    const product = p.product || allProductsById[p.product_id];
    const rootProduct = product?.parent_id
      ? allProductsById[product.parent_id] || product
      : product;
    const rootUom = String(
      rootProduct?.unit_of_measure || product?.unit_of_measure || 'Kg'
    ).toLowerCase();

    let woQuantity = netReceivedRootQty;
    let woUnit: 'kg' | 'Und.' = 'kg';
    if (rootUom === 'kg' || rootUom === 'kilo' || rootUom === 'kilogramo') {
      woQuantity = netReceivedRootQty;
      woUnit = 'kg';
    } else if (rootUom === 'lb' || rootUom === 'libra') {
      woQuantity = netReceivedRootQty * 0.5;
      woUnit = 'kg';
    } else if (Number(product?.weight_kg) > 0) {
      woQuantity = netReceivedRootQty * Number(product.weight_kg);
      woUnit = 'kg';
    } else {
      woQuantity = netReceivedRootQty;
      woUnit = 'Und.';
    }

    const coqInfo = coqMap[p.id] || { pendingCount: 0, deduction: 0 };
    const hasOpenCoq = coqInfo.pendingCount > 0;
    const coqDeductions = coqInfo.deduction;

    let woTotalLine = Number(p.total_cost) || 0;
    if (payMethod === 'credit') {
      const conv = convertQtyToFamilyRoot(
        Number(p.quantity) || 0,
        {
          id: p.product_id,
          unit_of_measure: p.purchase_unit || product?.unit_of_measure || 'Kg',
          weight_kg: product?.weight_kg,
          parent_id: product?.parent_id,
        },
        rootProduct
          ? {
              id: rootProduct.id,
              unit_of_measure: rootProduct.unit_of_measure,
              weight_kg: rootProduct.weight_kg,
              parent_id: rootProduct.parent_id,
            }
          : null
      );
      const expectedRootQty = conv.qty > 0 ? conv.qty : Number(p.quantity) || 0;
      const ratio = expectedRootQty > 0 ? netReceivedRootQty / expectedRootQty : 1;
      woTotalLine = Math.max(
        0,
        Math.round(((Number(p.total_cost) || 0) * ratio - coqDeductions) * 100) / 100
      );
    }

    const woUnitValue = woQuantity > 0 ? woTotalLine / woQuantity : 0;
    const hasVendorSig = Boolean(p.vendor_signature_url || p.vendor_signature_data);
    const isSettled = p.settlement_status === 'settled_wo';

    const blockers: string[] = [];
    if (!p.provider?.tax_id) blockers.push('Falta NIT / CC Proveedor');
    if (!product?.accounting_id) blockers.push('Falta ID Contable (#accounting_id)');
    if (woQuantity <= 0) blockers.push('Sin recepción en báscula (> 0)');
    if (hasOpenCoq) blockers.push('Novedad CoQ abierta');

    return {
      ...p,
      deliveryDate,
      payMethod,
      netReceivedRootQty,
      woQuantity,
      woUnit,
      coqDeductions,
      hasOpenCoq,
      woTotalLine,
      woUnitValue,
      hasVendorSig,
      blockers,
      isReady: !isSettled && blockers.length === 0,
      isSettled,
    };
  });
}

async function fetchReconciliationMapsForPurchaseIds(purchaseIds: string[]) {
  const recMap: Record<string, number> = {};
  const coqMap: Record<string, { pendingCount: number; deduction: number }> = {};
  if (purchaseIds.length === 0) return { recMap, coqMap };

  const [movsRes, novsRes] = await Promise.all([
    supabase
      .from('inventory_movements')
      .select('reference_id, type, status_from, status_to, quantity')
      .in('reference_id', purchaseIds)
      .eq('reference_type', 'purchase_reception'),
    supabase
      .from('provider_novelties')
      .select('purchase_id, settlement_status, refund_amount')
      .in('purchase_id', purchaseIds),
  ]);

  (movsRes.data || []).forEach((m: any) => {
    if (!m.reference_id) return;
    const isValidEntry =
      (m.type === 'entry' && m.status_to === 'available') ||
      (m.type === 'transfer' && m.status_from === 'in_process' && m.status_to === 'available');
    if (!isValidEntry) return;
    recMap[m.reference_id] = (recMap[m.reference_id] || 0) + (Number(m.quantity) || 0);
  });

  (novsRes.data || []).forEach((n: any) => {
    if (!n.purchase_id) return;
    if (!coqMap[n.purchase_id]) coqMap[n.purchase_id] = { pendingCount: 0, deduction: 0 };
    if (n.settlement_status === 'pending') {
      coqMap[n.purchase_id].pendingCount += 1;
      coqMap[n.purchase_id].deduction += Number(n.refund_amount) || 0;
    } else if (n.settlement_status === 'settled_credit') {
      coqMap[n.purchase_id].deduction += Number(n.refund_amount) || 0;
    }
  });

  return { recMap, coqMap };
}

function ComprasBodegaInner() {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get('tab') as ActiveTab | null;
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    initialTabParam && ['products', 'services', 'cash', 'history'].includes(initialTabParam)
      ? initialTabParam
      : 'products'
  );

  const todayBogota = useMemo(() => getBogotaDateString(), []);
  const yesterdayBogota = useMemo(() => addBogotaDays(todayBogota, -1), [todayBogota]);

  const [dateMode, setDateMode] = useState<DateMode>('day');
  const [singleDate, setSingleDate] = useState<string>(todayBogota);
  const [batchStartDate, setBatchStartDate] = useState<string>(addBogotaDays(todayBogota, -6));
  const [batchEndDate, setBatchEndDate] = useState<string>(todayBogota);

  const [filterPill, setFilterPill] = useState<FilterPill>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [rawPurchases, setRawPurchases] = useState<ProductRow[]>([]);
  const [rawServices, setRawServices] = useState<ServiceRow[]>([]);
  const [allProductsById, setAllProductsById] = useState<Record<string, any>>({});
  const [receptionQtyByPurchaseId, setReceptionQtyByPurchaseId] = useState<Record<string, number>>({});
  const [coqByPurchaseId, setCoqByPurchaseId] = useState<
    Record<string, { pendingCount: number; deduction: number }>
  >({});
  const [batches, setBatches] = useState<SettlementBatchRow[]>([]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [nextDsi, setNextDsi] = useState<string>('56200');
  const [nextEq, setNextEq] = useState<string>('225000');
  const [internalThirdParty, setInternalThirdParty] = useState<string>('456282');

  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [emitting, setEmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string; batchId?: string } | null>(
    null
  );

  const effectiveFrom = dateMode === 'day' ? singleDate : batchStartDate;
  const effectiveTo = dateMode === 'day' ? singleDate : batchEndDate;

  const purchaseSelect =
    'id, task_id, product_id, provider_id, quantity, unit_price, total_cost, purchase_unit, payment_method, settlement_status, settlement_batch_id, dsi_number, eq_number, vendor_signature_url, vendor_signature_data, created_at, product:products(id, name, accounting_id, unit_of_measure, weight_kg, parent_id), provider:providers(id, name, tax_id, billing_type, credit_days, payment_condition), task:procurement_tasks(id, delivery_date)';

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const { startUtcIso } = getBogotaDayRangeUtcIso(effectiveFrom);
      const { endUtcIso } = getBogotaDayRangeUtcIso(effectiveTo);

      const [settingsRes, prodsCatalogRes, tasksInRangeRes, rangePurchasesRes, servicesRes, batchesRes] =
        await Promise.all([
          supabase
            .from('app_settings')
            .select('key, value')
            .in('key', [
              'procurement_wo_next_dsi',
              'procurement_wo_next_eq',
              'procurement_wo_internal_third_party',
            ]),
          supabase
            .from('products')
            .select('id, name, accounting_id, unit_of_measure, weight_kg, parent_id'),
          supabase
            .from('procurement_tasks')
            .select('id')
            .gte('delivery_date', effectiveFrom)
            .lte('delivery_date', effectiveTo),
          supabase
            .from('purchases')
            .select(purchaseSelect)
            .is('voided_at', null)
            .gte('created_at', startUtcIso)
            .lte('created_at', endUtcIso)
            .order('created_at', { ascending: false }),
          supabase
            .from('cash_movements')
            .select(
              'id, category, puc_code, description, amount, payment_method, voucher_url, settlement_status, settlement_batch_id, dsi_number, eq_number, audit_status, ap_payment_status, created_at, provider_id, provider:providers(id, name, tax_id, credit_days, payment_condition), vehicle:fleet_vehicles(id, plate)'
            )
            .eq('type', 'expense')
            .neq('audit_status', 'rejected')
            .gte('created_at', startUtcIso)
            .lte('created_at', endUtcIso)
            .order('created_at', { ascending: false }),
          supabase
            .from('procurement_settlement_batches')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50),
        ]);

      (settingsRes.data || []).forEach((s: any) => {
        if (s.key === 'procurement_wo_next_dsi' && s.value) setNextDsi(String(s.value));
        if (s.key === 'procurement_wo_next_eq' && s.value) setNextEq(String(s.value));
        if (s.key === 'procurement_wo_internal_third_party' && s.value) {
          setInternalThirdParty(String(s.value));
        }
      });

      const prodMap: Record<string, any> = {};
      (prodsCatalogRes.data || []).forEach((p: any) => {
        prodMap[p.id] = p;
      });
      setAllProductsById(prodMap);

      // Incluir también pre-compras cuya tarea tiene delivery_date en el rango aunque se hayan creado >2 días antes
      const taskIds = (tasksInRangeRes.data || []).map((t: any) => t.id).filter(Boolean);
      let taskPurchasesData: ProductRow[] = [];
      if (taskIds.length > 0) {
        const { data: tpData } = await supabase
          .from('purchases')
          .select(purchaseSelect)
          .is('voided_at', null)
          .in('task_id', taskIds)
          .order('created_at', { ascending: false });
        taskPurchasesData = (tpData as unknown as ProductRow[]) || [];
      }

      const byId = new Map<string, ProductRow>();
      [...taskPurchasesData, ...((rangePurchasesRes.data as unknown as ProductRow[]) || [])].forEach(
        (p) => {
          const d = p.task?.delivery_date || getBogotaDateString(p.created_at);
          if (d >= effectiveFrom && d <= effectiveTo) {
            byId.set(p.id, p);
          }
        }
      );
      const loadedPurchases = Array.from(byId.values());
      setRawPurchases(loadedPurchases);

      setRawServices((servicesRes.data as unknown as ServiceRow[]) || []);
      setBatches((batchesRes.data as SettlementBatchRow[]) || []);

      const { recMap, coqMap } = await fetchReconciliationMapsForPurchaseIds(
        loadedPurchases.map((p) => p.id)
      );
      setReceptionQtyByPurchaseId(recMap);
      setCoqByPurchaseId(coqMap);
      setSelectedIds(new Set());
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando Compras Bodega.',
      });
    } finally {
      setLoading(false);
    }
  }, [effectiveFrom, effectiveTo]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const computedProducts = useMemo<ComputedProductRow[]>(
    () =>
      computeProductReconciliation(
        rawPurchases,
        receptionQtyByPurchaseId,
        coqByPurchaseId,
        allProductsById
      ),
    [rawPurchases, receptionQtyByPurchaseId, coqByPurchaseId, allProductsById]
  );

  const computedServices = useMemo<ComputedServiceRow[]>(() => {
    return rawServices.map((s) => {
      const deliveryDate = getBogotaDateString(s.created_at);
      const payMethod: 'cash' | 'credit' =
        (s.payment_method || 'cash').toLowerCase() === 'credit' ? 'credit' : 'cash';
      const effectivePuc = s.puc_code || (s.category === 'transporte' ? '523550' : '529595');
      const isSettled = s.settlement_status === 'settled_wo';
      const blockers: string[] = [];
      if (!s.provider?.tax_id) blockers.push('Falta NIT / CC Tercero');
      if (!effectivePuc) blockers.push('Falta Cuenta PUC');
      return {
        ...s,
        deliveryDate,
        payMethod,
        effectivePuc,
        blockers,
        isReady: !isSettled && blockers.length === 0,
        isSettled,
      };
    });
  }, [rawServices]);

  const productCounts = useMemo(
    () => ({
      all: computedProducts.length,
      ready: computedProducts.filter((r) => r.isReady).length,
      pending_reception: computedProducts.filter((r) => !r.isSettled && r.woQuantity <= 0).length,
      coq: computedProducts.filter((r) => r.hasOpenCoq).length,
      missing_ids: computedProducts.filter((r) => !r.provider?.tax_id || !r.product?.accounting_id)
        .length,
      cash: computedProducts.filter((r) => r.payMethod === 'cash').length,
      credit: computedProducts.filter((r) => r.payMethod === 'credit').length,
      settled: computedProducts.filter((r) => r.isSettled).length,
    }),
    [computedProducts]
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedProducts.filter((r) => {
      if (filterPill === 'ready' && !r.isReady) return false;
      if (filterPill === 'pending_reception' && (r.isSettled || r.woQuantity > 0)) return false;
      if (filterPill === 'coq' && !r.hasOpenCoq) return false;
      if (filterPill === 'missing_ids' && r.provider?.tax_id && r.product?.accounting_id)
        return false;
      if (filterPill === 'cash' && r.payMethod !== 'cash') return false;
      if (filterPill === 'credit' && r.payMethod !== 'credit') return false;
      if (filterPill === 'settled' && !r.isSettled) return false;
      if (!q) return true;
      return (
        String(r.product?.name || '').toLowerCase().includes(q) ||
        String(r.product?.accounting_id || '').toLowerCase().includes(q) ||
        String(r.provider?.name || '').toLowerCase().includes(q) ||
        String(r.provider?.tax_id || '').toLowerCase().includes(q)
      );
    });
  }, [computedProducts, filterPill, searchQuery]);

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedServices.filter((r) => {
      if (filterPill === 'ready' && !r.isReady) return false;
      if (filterPill === 'missing_ids' && r.provider?.tax_id && r.effectivePuc) return false;
      if (filterPill === 'cash' && r.payMethod !== 'cash') return false;
      if (filterPill === 'credit' && r.payMethod !== 'credit') return false;
      if (filterPill === 'settled' && !r.isSettled) return false;
      if (!q) return true;
      return (
        String(r.description || '').toLowerCase().includes(q) ||
        String(r.effectivePuc || '').toLowerCase().includes(q) ||
        String(r.provider?.name || '').toLowerCase().includes(q)
      );
    });
  }, [computedServices, filterPill, searchQuery]);

  const selectedProducts = useMemo(
    () => computedProducts.filter((r) => selectedIds.has(r.id) && r.isReady),
    [computedProducts, selectedIds]
  );
  const selectedServices = useMemo(
    () => computedServices.filter((r) => selectedIds.has(r.id) && r.isReady),
    [computedServices, selectedIds]
  );

  // Previsualización ordenada igual que SQL (deliveryDate, providerId, payMethod)
  const previewDocs = useMemo(() => {
    const startDsi = Math.max(1, parseInt(nextDsi, 10) || 56200);
    const startEq = Math.max(1, parseInt(nextEq, 10) || 225000);
    const groups = new Map<
      string,
      {
        key: string;
        deliveryDate: string;
        providerId: string;
        providerName: string;
        providerTaxId: string;
        payMethod: 'cash' | 'credit';
        itemsCount: number;
        total: number;
      }
    >();

    if (activeTab === 'products') {
      for (const item of selectedProducts) {
        const key = `${item.deliveryDate}__${item.provider_id}__${item.payMethod}`;
        const prev = groups.get(key) || {
          key,
          deliveryDate: item.deliveryDate,
          providerId: item.provider_id || '',
          providerName: item.provider?.name || 'Proveedor',
          providerTaxId: item.provider?.tax_id || '',
          payMethod: item.payMethod,
          itemsCount: 0,
          total: 0,
        };
        prev.itemsCount += 1;
        prev.total += item.woTotalLine;
        groups.set(key, prev);
      }
    } else if (activeTab === 'services') {
      for (const item of selectedServices) {
        const key = `${item.deliveryDate}__${item.provider_id}__${item.payMethod}`;
        const prev = groups.get(key) || {
          key,
          deliveryDate: item.deliveryDate,
          providerId: item.provider_id || '',
          providerName: item.provider?.name || 'Tercero',
          providerTaxId: item.provider?.tax_id || '',
          payMethod: item.payMethod,
          itemsCount: 0,
          total: 0,
        };
        prev.itemsCount += 1;
        prev.total += Number(item.amount) || 0;
        groups.set(key, prev);
      }
    }

    return Array.from(groups.values())
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((g, idx) => ({
        ...g,
        dsiNumber: startDsi + idx,
        eqNumber: startEq + idx,
      }));
  }, [activeTab, selectedProducts, selectedServices, nextDsi, nextEq]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllReady = () => {
    const readyList =
      activeTab === 'products'
        ? filteredProducts.filter((r) => r.isReady)
        : filteredServices.filter((r) => r.isReady);
    setSelectedIds(new Set(readyList.map((r) => r.id)));
  };

  const handleEmitAndExport = async () => {
    if (activeTab !== 'products' && activeTab !== 'services') return;
    const scope = activeTab;
    const itemIds =
      scope === 'products' ? selectedProducts.map((p) => p.id) : selectedServices.map((s) => s.id);
    if (itemIds.length === 0) return;

    setEmitting(true);
    setFeedback(null);
    try {
      const startDsiNum = parseInt(nextDsi, 10);
      const startEqNum = parseInt(nextEq, 10);

      const lineTotals: Record<string, number> = {};
      if (scope === 'products') {
        selectedProducts.forEach((p) => {
          lineTotals[p.id] = p.woTotalLine;
        });
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('emit_procurement_settlement_batch', {
        p_scope: scope,
        p_date_from: effectiveFrom,
        p_date_to: effectiveTo,
        p_item_ids: itemIds,
        p_start_dsi: Number.isFinite(startDsiNum) ? startDsiNum : null,
        p_start_eq: Number.isFinite(startEqNum) ? startEqNum : null,
        p_user_id: null,
        p_line_totals: scope === 'products' ? lineTotals : null,
      });

      if (rpcErr) throw rpcErr;
      const batchId = (rpcRes as any)?.batch_id as string;

      // Leer los consecutivos reales dsi_number / eq_number sellados por Postgres
      let woRows: WorldOfficeProcurementRowInput[] = [];
      if (scope === 'products') {
        const { data: settledRows, error: qErr } = await supabase
          .from('purchases')
          .select('id, dsi_number, eq_number')
          .eq('settlement_batch_id', batchId);
        if (qErr) throw qErr;
        const dbNumsById = new Map<string, { dsi: number; eq: number }>();
        (settledRows || []).forEach((r: any) => {
          dbNumsById.set(r.id, {
            dsi: Number(r.dsi_number) || startDsiNum,
            eq: Number(r.eq_number) || startEqNum,
          });
        });

        woRows = selectedProducts.map((p) => {
          const nums = dbNumsById.get(p.id) || { dsi: startDsiNum, eq: startEqNum };
          return {
            dsiNumber: nums.dsi,
            eqNumber: nums.eq,
            deliveryDate: p.deliveryDate,
            providerTaxId: p.provider?.tax_id || '',
            paymentMethod: p.payMethod,
            creditDays: p.provider?.credit_days,
            paymentCondition: p.provider?.payment_condition,
            productCode: p.product?.accounting_id || '',
            unitOfMeasure: p.woUnit,
            quantity: p.woQuantity,
            totalLine: p.woTotalLine,
            scope: 'products',
            internalThirdParty,
          };
        });
      } else {
        const { data: settledRows, error: qErr } = await supabase
          .from('cash_movements')
          .select('id, dsi_number, eq_number')
          .eq('settlement_batch_id', batchId);
        if (qErr) throw qErr;
        const dbNumsById = new Map<string, { dsi: number; eq: number }>();
        (settledRows || []).forEach((r: any) => {
          dbNumsById.set(r.id, {
            dsi: Number(r.dsi_number) || startDsiNum,
            eq: Number(r.eq_number) || startEqNum,
          });
        });

        woRows = selectedServices.map((s) => {
          const nums = dbNumsById.get(s.id) || { dsi: startDsiNum, eq: startEqNum };
          return {
            dsiNumber: nums.dsi,
            eqNumber: nums.eq,
            deliveryDate: s.deliveryDate,
            providerTaxId: s.provider?.tax_id || '',
            paymentMethod: s.payMethod,
            creditDays: s.provider?.credit_days,
            paymentCondition: s.provider?.payment_condition,
            productCode: s.effectivePuc,
            unitOfMeasure: 'Und.',
            quantity: 1,
            totalLine: Number(s.amount) || 0,
            conceptLabel: s.category,
            scope: 'services',
            internalThirdParty,
          };
        });
      }

      downloadWorldOfficeProcurementXlsx(
        woRows,
        `WO_COMPRAS_BODEGA_${scope.toUpperCase()}_${effectiveFrom}_${effectiveTo}.xlsx`
      );

      setShowPreviewModal(false);
      setFeedback({
        type: 'ok',
        text: `Lote causado: DSI ${(rpcRes as any)?.dsi_start}–${(rpcRes as any)?.dsi_end} | EQ ${(rpcRes as any)?.eq_start}–${(rpcRes as any)?.eq_end} (${(rpcRes as any)?.documents_count} documentos). Excel 45-Col descargado.`,
        batchId,
      });
      await loadData();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error emitiendo lote contable.',
      });
    } finally {
      setEmitting(false);
    }
  };

  const handleReexportBatch = async (batch: SettlementBatchRow) => {
    try {
      if (batch.scope === 'products') {
        const { data: pRows, error } = await supabase
          .from('purchases')
          .select(purchaseSelect)
          .eq('settlement_batch_id', batch.id);
        if (error) throw error;
        const rawBatchPurchases = (pRows as unknown as ProductRow[]) || [];
        const { recMap, coqMap } = await fetchReconciliationMapsForPurchaseIds(
          rawBatchPurchases.map((p) => p.id)
        );
        const reconciled = computeProductReconciliation(
          rawBatchPurchases,
          recMap,
          coqMap,
          allProductsById
        );

        const rows: WorldOfficeProcurementRowInput[] = reconciled.map((p) => ({
          dsiNumber: Number(p.dsi_number) || batch.dsi_start,
          eqNumber: Number(p.eq_number) || batch.eq_start,
          deliveryDate: p.deliveryDate,
          providerTaxId: p.provider?.tax_id || '',
          paymentMethod: p.payMethod,
          creditDays: p.provider?.credit_days,
          paymentCondition: p.provider?.payment_condition,
          productCode: p.product?.accounting_id || '',
          unitOfMeasure: p.woUnit,
          quantity: p.woQuantity,
          totalLine: p.woTotalLine,
          scope: 'products',
          internalThirdParty,
        }));
        downloadWorldOfficeProcurementXlsx(
          rows,
          `WO_REEXPORT_DSI_${batch.dsi_start}_${batch.dsi_end}.xlsx`
        );
      } else {
        const { data: sRows, error } = await supabase
          .from('cash_movements')
          .select(
            'id, category, puc_code, amount, payment_method, dsi_number, eq_number, created_at, provider:providers(tax_id, credit_days, payment_condition)'
          )
          .eq('settlement_batch_id', batch.id);
        if (error) throw error;
        const rows: WorldOfficeProcurementRowInput[] = (sRows || []).map((s: any) => ({
          dsiNumber: Number(s.dsi_number) || batch.dsi_start,
          eqNumber: Number(s.eq_number) || batch.eq_start,
          deliveryDate: getBogotaDateString(s.created_at),
          providerTaxId: s.provider?.tax_id || '',
          paymentMethod:
            (s.payment_method || 'cash').toLowerCase() === 'credit' ? 'credit' : 'cash',
          creditDays: s.provider?.credit_days,
          paymentCondition: s.provider?.payment_condition,
          productCode: s.puc_code || (s.category === 'transporte' ? '523550' : '529595'),
          unitOfMeasure: 'Und.',
          quantity: 1,
          totalLine: Number(s.amount) || 0,
          conceptLabel: s.category,
          scope: 'services',
          internalThirdParty,
        }));
        downloadWorldOfficeProcurementXlsx(
          rows,
          `WO_REEXPORT_SERVICIOS_DSI_${batch.dsi_start}_${batch.dsi_end}.xlsx`
        );
      }
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error re-exportando lote.',
      });
    }
  };

  return (
    <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '1.25rem 1.5rem 4rem' }}>
      {/* Clean Header */}
      <div style={{ marginBottom: '1.15rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
          <FileSpreadsheet size={24} color={THEME.colors.primary} />
          <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 900, color: THEME.colors.textMain }}>
            Compras Bodega
          </h1>
        </div>
        <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: THEME.colors.textSecondary }}>
          Triple conciliación (Plaza vs. Báscula vs. Caja Roja), causación WorldOffice 45-Col (FC/DSI/EQ) y control de caja menor.
        </p>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
        <button
          type="button"
          onClick={() => {
            setActiveTab('products');
            setSelectedIds(new Set());
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            padding: '0.55rem 1rem',
            borderRadius: '10px',
            border: `1px solid ${activeTab === 'products' ? THEME.colors.primary : THEME.colors.border}`,
            backgroundColor: activeTab === 'products' ? '#065F46' : 'white',
            color: activeTab === 'products' ? 'white' : THEME.colors.textMain,
            fontWeight: 800,
            fontSize: '0.84rem',
            cursor: 'pointer',
          }}
        >
          <Package size={16} /> Productos (Costo · {computedProducts.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('services');
            setSelectedIds(new Set());
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            padding: '0.55rem 1rem',
            borderRadius: '10px',
            border: `1px solid ${activeTab === 'services' ? '#0284C7' : THEME.colors.border}`,
            backgroundColor: activeTab === 'services' ? '#0369A1' : 'white',
            color: activeTab === 'services' ? 'white' : THEME.colors.textMain,
            fontWeight: 800,
            fontSize: '0.84rem',
            cursor: 'pointer',
          }}
        >
          <Truck size={16} /> Gastos & Servicios ({computedServices.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cash')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            padding: '0.55rem 1rem',
            borderRadius: '10px',
            border: `1px solid ${activeTab === 'cash' ? '#D97706' : THEME.colors.border}`,
            backgroundColor: activeTab === 'cash' ? '#B45309' : 'white',
            color: activeTab === 'cash' ? 'white' : THEME.colors.textMain,
            fontWeight: 800,
            fontSize: '0.84rem',
            cursor: 'pointer',
          }}
        >
          <Wallet size={16} /> Caja Menor & CoQ
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            padding: '0.55rem 1rem',
            borderRadius: '10px',
            border: `1px solid ${activeTab === 'history' ? '#6D28D9' : THEME.colors.border}`,
            backgroundColor: activeTab === 'history' ? '#5B21B6' : 'white',
            color: activeTab === 'history' ? 'white' : THEME.colors.textMain,
            fontWeight: 800,
            fontSize: '0.84rem',
            cursor: 'pointer',
          }}
        >
          <History size={16} /> Historial Lotes ({batches.length})
        </button>
      </div>

      {/* Date Segmenters (solo cuando no está en Caja Menor, que tiene su propio selector) */}
      {activeTab !== 'cash' && (
        <div
          style={{
            backgroundColor: 'white',
            border: `1px solid ${THEME.colors.border}`,
            borderRadius: '14px',
            padding: '0.85rem 1.1rem',
            marginBottom: '1rem',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem' }}>
            <button
              type="button"
              onClick={() => {
                setDateMode('day');
                setSingleDate(todayBogota);
              }}
              style={{
                padding: '0.42rem 0.8rem',
                borderRadius: '8px',
                border: `1px solid ${dateMode === 'day' && singleDate === todayBogota ? THEME.colors.primary : THEME.colors.border}`,
                backgroundColor: dateMode === 'day' && singleDate === todayBogota ? '#ECFDF5' : 'white',
                color: dateMode === 'day' && singleDate === todayBogota ? '#065F46' : THEME.colors.textMain,
                fontWeight: 800,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode('day');
                setSingleDate(yesterdayBogota);
              }}
              style={{
                padding: '0.42rem 0.8rem',
                borderRadius: '8px',
                border: `1px solid ${dateMode === 'day' && singleDate === yesterdayBogota ? THEME.colors.primary : THEME.colors.border}`,
                backgroundColor: dateMode === 'day' && singleDate === yesterdayBogota ? '#ECFDF5' : 'white',
                color: dateMode === 'day' && singleDate === yesterdayBogota ? '#065F46' : THEME.colors.textMain,
                fontWeight: 800,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              Ayer
            </button>

            <div
              style={{
                display: 'inline-flex',
                borderRadius: '8px',
                border: `1px solid ${THEME.colors.border}`,
                overflow: 'hidden',
              }}
            >
              <button
                type="button"
                onClick={() => setDateMode('day')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: '0.4rem 0.7rem',
                  border: 'none',
                  backgroundColor: dateMode === 'day' ? '#0F172A' : 'white',
                  color: dateMode === 'day' ? 'white' : THEME.colors.textMain,
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                <Calendar size={13} /> Día
              </button>
              <button
                type="button"
                onClick={() => setDateMode('range')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.3rem',
                  padding: '0.4rem 0.7rem',
                  border: 'none',
                  backgroundColor: dateMode === 'range' ? '#0F172A' : 'white',
                  color: dateMode === 'range' ? 'white' : THEME.colors.textMain,
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                <CalendarRange size={13} /> Rango
              </button>
            </div>

            {dateMode === 'day' ? (
              <input
                type="date"
                value={singleDate}
                onChange={(e) => setSingleDate(e.target.value)}
                style={{
                  padding: '0.38rem 0.65rem',
                  borderRadius: '8px',
                  border: `1px solid ${THEME.colors.border}`,
                  fontSize: '0.82rem',
                  fontWeight: 700,
                }}
              />
            ) : (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                <input
                  type="date"
                  value={batchStartDate}
                  onChange={(e) => setBatchStartDate(e.target.value)}
                  style={{
                    padding: '0.38rem 0.6rem',
                    borderRadius: '8px',
                    border: `1px solid ${THEME.colors.border}`,
                    fontSize: '0.82rem',
                    fontWeight: 700,
                  }}
                />
                <ChevronRight size={15} color={THEME.colors.textSecondary} />
                <input
                  type="date"
                  value={batchEndDate}
                  onChange={(e) => setBatchEndDate(e.target.value)}
                  style={{
                    padding: '0.38rem 0.6rem',
                    borderRadius: '8px',
                    border: `1px solid ${THEME.colors.border}`,
                    fontSize: '0.82rem',
                    fontWeight: 700,
                  }}
                />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {activeTab === 'services' && (
              <Link
                href="/ops/gastos"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.45rem 0.8rem',
                  borderRadius: '8px',
                  border: `1px solid ${THEME.colors.border}`,
                  backgroundColor: '#FFFBEB',
                  color: '#92400E',
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  textDecoration: 'none',
                }}
              >
                <Receipt size={14} /> + Registrar Gasto OPS
              </Link>
            )}
            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                color={THEME.colors.textSecondary}
                style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                placeholder="Buscar #ID, producto, proveedor o NIT..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  padding: '0.44rem 0.75rem 0.44rem 2rem',
                  borderRadius: '8px',
                  border: `1px solid ${THEME.colors.border}`,
                  fontSize: '0.82rem',
                  minWidth: '240px',
                }}
              />
            </div>
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                padding: '0.44rem 0.8rem',
                borderRadius: '8px',
                border: `1px solid ${THEME.colors.border}`,
                backgroundColor: 'white',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Actualizar
            </button>
          </div>
        </div>
      )}

      {/* Feedback Banner (with contextual Imprimir Equivalentes after emission) */}
      {feedback && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            padding: '0.8rem 1rem',
            borderRadius: '12px',
            marginBottom: '1rem',
            backgroundColor: feedback.type === 'ok' ? '#ECFDF5' : '#FEF2F2',
            border: `1px solid ${feedback.type === 'ok' ? '#10B981' : '#EF4444'}`,
            color: feedback.type === 'ok' ? '#065F46' : '#991B1B',
            fontSize: '0.85rem',
            fontWeight: 700,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {feedback.type === 'ok' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
            <span>{feedback.text}</span>
          </div>
          {feedback.batchId && (
            <Link
              href={`/admin/procurement/equivalents-print?mode=equivalents&batchId=${feedback.batchId}`}
              target="_blank"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                padding: '0.42rem 0.85rem',
                borderRadius: '8px',
                backgroundColor: '#065F46',
                color: 'white',
                fontWeight: 800,
                fontSize: '0.78rem',
                textDecoration: 'none',
              }}
            >
              <Printer size={14} /> Imprimir Equivalentes
            </Link>
          )}
        </div>
      )}

      {/* Tab 3: Caja Menor & CoQ */}
      {activeTab === 'cash' ? (
        <CeoProcurementCashTab />
      ) : (
        <>
          {/* Reactive Pills */}
          {activeTab !== 'history' && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.6rem',
                marginBottom: '1rem',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                {(
                  [
                    {
                      id: 'all',
                      label: 'Todos',
                      count: activeTab === 'products' ? productCounts.all : computedServices.length,
                    },
                    {
                      id: 'ready',
                      label: 'Listos para Causar',
                      count:
                        activeTab === 'products'
                          ? productCounts.ready
                          : computedServices.filter((s) => s.isReady).length,
                    },
                    ...(activeTab === 'products'
                      ? [
                          {
                            id: 'pending_reception',
                            label: 'Pendiente Recepción',
                            count: productCounts.pending_reception,
                          },
                          {
                            id: 'coq',
                            label: 'Con Novedad / CoQ',
                            count: productCounts.coq,
                          },
                        ]
                      : []),
                    {
                      id: 'missing_ids',
                      label: 'Falta NIT / ID',
                      count:
                        activeTab === 'products'
                          ? productCounts.missing_ids
                          : computedServices.filter((s) => !s.provider?.tax_id || !s.effectivePuc)
                              .length,
                    },
                    {
                      id: 'cash',
                      label: 'Contado',
                      count:
                        activeTab === 'products'
                          ? productCounts.cash
                          : computedServices.filter((s) => s.payMethod === 'cash').length,
                    },
                    {
                      id: 'credit',
                      label: 'Crédito',
                      count:
                        activeTab === 'products'
                          ? productCounts.credit
                          : computedServices.filter((s) => s.payMethod === 'credit').length,
                    },
                    {
                      id: 'settled',
                      label: 'Causados (WO)',
                      count:
                        activeTab === 'products'
                          ? productCounts.settled
                          : computedServices.filter((s) => s.isSettled).length,
                    },
                  ] as Array<{ id: FilterPill; label: string; count: number }>
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setFilterPill(pill.id)}
                    style={{
                      padding: '0.35rem 0.75rem',
                      borderRadius: '999px',
                      border: `1px solid ${filterPill === pill.id ? '#0F172A' : THEME.colors.border}`,
                      backgroundColor: filterPill === pill.id ? '#0F172A' : 'white',
                      color: filterPill === pill.id ? 'white' : THEME.colors.textMain,
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {loading ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        {pill.label} <AntigravityDotsSpinner size="xs" color="current" label={`Cargando ${pill.label}`} />
                      </span>
                    ) : (
                      `${pill.label} (${pill.count})`
                    )}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={selectAllReady}
                  style={{
                    padding: '0.45rem 0.85rem',
                    borderRadius: '8px',
                    border: `1px solid ${THEME.colors.border}`,
                    backgroundColor: 'white',
                    fontWeight: 700,
                    fontSize: '0.78rem',
                    cursor: 'pointer',
                  }}
                >
                  Seleccionar Listos
                </button>
                <button
                  type="button"
                  disabled={selectedIds.size === 0}
                  onClick={() => setShowPreviewModal(true)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    padding: '0.5rem 1rem',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: selectedIds.size > 0 ? '#059669' : '#CBD5E1',
                    color: 'white',
                    fontWeight: 900,
                    fontSize: '0.82rem',
                    cursor: selectedIds.size > 0 ? 'pointer' : 'not-allowed',
                  }}
                >
                  <FileSpreadsheet size={15} /> Previsualizar y Causar ({selectedIds.size})
                </button>
              </div>
            </div>
          )}

          {/* Tables */}
          <div
            style={{
              backgroundColor: 'white',
              border: `1px solid ${THEME.colors.border}`,
              borderRadius: '14px',
              overflow: 'hidden',
            }}
          >
            {loading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
                <Loader2 size={26} className="animate-spin" style={{ margin: '0 auto 0.5rem' }} />
                Cargando conciliación de Compras Bodega...
              </div>
            ) : activeTab === 'products' ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead>
                    <tr
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        textAlign: 'left',
                      }}
                    >
                      <th style={{ padding: '0.65rem' }}>Sel</th>
                      <th style={{ padding: '0.65rem' }}>Entrega</th>
                      <th style={{ padding: '0.65rem' }}>#ID Contable / Producto</th>
                      <th style={{ padding: '0.65rem' }}>Proveedor / NIT</th>
                      <th style={{ padding: '0.65rem' }}>Pago</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Plaza</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Báscula (WO)</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Total Liquidado</th>
                      <th style={{ padding: '0.65rem' }}>Firma</th>
                      <th style={{ padding: '0.65rem' }}>Estado / Semáforo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td
                          colSpan={10}
                          style={{ padding: '2rem', textAlign: 'center', color: THEME.colors.textSecondary }}
                        >
                          No hay compras de productos en este filtro/rango.
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((row) => {
                        const isChecked = selectedIds.has(row.id);
                        return (
                          <tr key={row.id} style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                            <td style={{ padding: '0.65rem' }}>
                              {row.isReady ? (
                                <button
                                  type="button"
                                  onClick={() => toggleSelect(row.id)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: isChecked ? '#059669' : '#94A3B8',
                                  }}
                                >
                                  {isChecked ? <CheckSquare size={18} /> : <Square size={18} />}
                                </button>
                              ) : (
                                <span style={{ color: '#CBD5E1' }}>—</span>
                              )}
                            </td>
                            <td style={{ padding: '0.65rem', fontWeight: 700 }}>{row.deliveryDate}</td>
                            <td style={{ padding: '0.65rem' }}>
                              <div style={{ fontWeight: 800 }}>
                                {row.product?.accounting_id ? `#${row.product.accounting_id}` : 'SIN ID'}{' '}
                                {row.product?.name || 'Producto'}
                              </div>
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              <div style={{ fontWeight: 700 }}>{row.provider?.name || 'Sin proveedor'}</div>
                              <div
                                style={{
                                  fontSize: '0.72rem',
                                  color: row.provider?.tax_id ? THEME.colors.textSecondary : '#DC2626',
                                }}
                              >
                                NIT/CC: {row.provider?.tax_id || 'FALTA NIT'}
                              </div>
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 800,
                                  padding: '0.18rem 0.5rem',
                                  borderRadius: '6px',
                                  backgroundColor: row.payMethod === 'credit' ? '#E0F2FE' : '#FEF3C7',
                                  color: row.payMethod === 'credit' ? '#0369A1' : '#92400E',
                                }}
                              >
                                {row.payMethod === 'credit' ? 'Crédito' : 'Contado'}
                              </span>
                            </td>
                            <td style={{ padding: '0.65rem', textAlign: 'right' }}>
                              {row.quantity} {row.purchase_unit || row.product?.unit_of_measure || 'Kg'}
                            </td>
                            <td style={{ padding: '0.65rem', textAlign: 'right', fontWeight: 800 }}>
                              {row.woQuantity.toLocaleString('es-CO', { maximumFractionDigits: 2 })}{' '}
                              {row.woUnit}
                            </td>
                            <td style={{ padding: '0.65rem', textAlign: 'right', fontWeight: 900 }}>
                              {formatMoney(row.woTotalLine)}
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              {row.hasVendorSig ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    color: '#059669',
                                    fontSize: '0.72rem',
                                    fontWeight: 700,
                                  }}
                                >
                                  <PenTool size={12} /> Firmada
                                </span>
                              ) : row.payMethod === 'cash' ? (
                                <span style={{ color: '#D97706', fontSize: '0.72rem', fontWeight: 700 }}>
                                  Sin firma
                                </span>
                              ) : (
                                <span style={{ color: '#94A3B8', fontSize: '0.72rem' }}>N/A</span>
                              )}
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              {row.isSettled ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.2rem 0.55rem',
                                    borderRadius: '6px',
                                    backgroundColor: '#EDE9FE',
                                    color: '#5B21B6',
                                    fontWeight: 800,
                                    fontSize: '0.72rem',
                                  }}
                                >
                                  <CheckCircle2 size={12} /> DSI {row.dsi_number} / EQ {row.eq_number}
                                </span>
                              ) : row.isReady ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.2rem 0.55rem',
                                    borderRadius: '6px',
                                    backgroundColor: '#ECFDF5',
                                    color: '#065F46',
                                    fontWeight: 800,
                                    fontSize: '0.72rem',
                                  }}
                                >
                                  <CheckCircle2 size={12} /> Listo para Causar
                                </span>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                  {row.blockers.map((b, i) => (
                                    <span
                                      key={i}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        color: '#DC2626',
                                        fontSize: '0.71rem',
                                        fontWeight: 700,
                                      }}
                                    >
                                      <XCircle size={11} /> {b}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            ) : activeTab === 'services' ? (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead>
                    <tr
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        textAlign: 'left',
                      }}
                    >
                      <th style={{ padding: '0.65rem' }}>Sel</th>
                      <th style={{ padding: '0.65rem' }}>Fecha</th>
                      <th style={{ padding: '0.65rem' }}>Concepto / PUC</th>
                      <th style={{ padding: '0.65rem' }}>Tercero / NIT</th>
                      <th style={{ padding: '0.65rem' }}>Vehículo</th>
                      <th style={{ padding: '0.65rem' }}>Pago / CxP</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Monto</th>
                      <th style={{ padding: '0.65rem' }}>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServices.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          style={{ padding: '2rem', textAlign: 'center', color: THEME.colors.textSecondary }}
                        >
                          No hay gastos o servicios registrados en este rango.
                        </td>
                      </tr>
                    ) : (
                      filteredServices.map((row) => {
                        const isChecked = selectedIds.has(row.id);
                        return (
                          <tr key={row.id} style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                            <td style={{ padding: '0.65rem' }}>
                              {row.isReady ? (
                                <button
                                  type="button"
                                  onClick={() => toggleSelect(row.id)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: isChecked ? '#0284C7' : '#94A3B8',
                                  }}
                                >
                                  {isChecked ? <CheckSquare size={18} /> : <Square size={18} />}
                                </button>
                              ) : (
                                <span style={{ color: '#CBD5E1' }}>—</span>
                              )}
                            </td>
                            <td style={{ padding: '0.65rem', fontWeight: 700 }}>{row.deliveryDate}</td>
                            <td style={{ padding: '0.65rem' }}>
                              <div style={{ fontWeight: 800 }}>
                                PUC {row.effectivePuc} · {row.category}
                              </div>
                              <div style={{ fontSize: '0.74rem', color: THEME.colors.textSecondary }}>
                                {row.description}
                              </div>
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              <div style={{ fontWeight: 700 }}>{row.provider?.name || 'Sin tercero'}</div>
                              <div
                                style={{
                                  fontSize: '0.72rem',
                                  color: row.provider?.tax_id ? THEME.colors.textSecondary : '#DC2626',
                                }}
                              >
                                NIT/CC: {row.provider?.tax_id || 'FALTA NIT'}
                              </div>
                            </td>
                            <td style={{ padding: '0.65rem' }}>{row.vehicle?.plate || '—'}</td>
                            <td style={{ padding: '0.65rem' }}>
                              <span
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 800,
                                  padding: '0.18rem 0.5rem',
                                  borderRadius: '6px',
                                  backgroundColor: row.payMethod === 'credit' ? '#E0F2FE' : '#FEF3C7',
                                  color: row.payMethod === 'credit' ? '#0369A1' : '#92400E',
                                }}
                              >
                                {row.payMethod === 'credit'
                                  ? `Crédito (${row.ap_payment_status || 'external_wo'})`
                                  : 'Contado'}
                              </span>
                            </td>
                            <td style={{ padding: '0.65rem', textAlign: 'right', fontWeight: 900 }}>
                              {formatMoney(Number(row.amount) || 0)}
                            </td>
                            <td style={{ padding: '0.65rem' }}>
                              {row.isSettled ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.2rem 0.55rem',
                                    borderRadius: '6px',
                                    backgroundColor: '#EDE9FE',
                                    color: '#5B21B6',
                                    fontWeight: 800,
                                    fontSize: '0.72rem',
                                  }}
                                >
                                  <CheckCircle2 size={12} /> DSI {row.dsi_number} / EQ {row.eq_number}
                                </span>
                              ) : row.isReady ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.2rem 0.55rem',
                                    borderRadius: '6px',
                                    backgroundColor: '#ECFDF5',
                                    color: '#065F46',
                                    fontWeight: 800,
                                    fontSize: '0.72rem',
                                  }}
                                >
                                  <CheckCircle2 size={12} /> Listo
                                </span>
                              ) : (
                                row.blockers.map((b, i) => (
                                  <span
                                    key={i}
                                    style={{
                                      display: 'block',
                                      color: '#DC2626',
                                      fontSize: '0.71rem',
                                      fontWeight: 700,
                                    }}
                                  >
                                    {b}
                                  </span>
                                ))
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                  <thead>
                    <tr
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        textAlign: 'left',
                      }}
                    >
                      <th style={{ padding: '0.65rem' }}>Fecha Emisión</th>
                      <th style={{ padding: '0.65rem' }}>Alcance</th>
                      <th style={{ padding: '0.65rem' }}>Corte</th>
                      <th style={{ padding: '0.65rem' }}>Rango DSI / EQ</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Docs / Ítems</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Contado</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Crédito</th>
                      <th style={{ padding: '0.65rem', textAlign: 'right' }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          style={{ padding: '2rem', textAlign: 'center', color: THEME.colors.textSecondary }}
                        >
                          Aún no se han emitido lotes contables hacia WorldOffice.
                        </td>
                      </tr>
                    ) : (
                      batches.map((b) => (
                        <tr key={b.id} style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                          <td style={{ padding: '0.65rem' }}>
                            {formatBogotaDate(b.created_at, {
                              day: '2-digit',
                              month: '2-digit',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td style={{ padding: '0.65rem', fontWeight: 800 }}>
                            {b.scope === 'products' ? 'Productos (Costo)' : 'Servicios (Gasto)'}
                          </td>
                          <td style={{ padding: '0.65rem' }}>
                            {b.date_from} → {b.date_to}
                          </td>
                          <td style={{ padding: '0.65rem', fontWeight: 800 }}>
                            DSI {b.dsi_start}–{b.dsi_end} | EQ {b.eq_start}–{b.eq_end}
                          </td>
                          <td style={{ padding: '0.65rem', textAlign: 'right' }}>
                            {b.documents_count} docs / {b.items_count} ítems
                          </td>
                          <td style={{ padding: '0.65rem', textAlign: 'right', fontWeight: 700 }}>
                            {formatMoney(Number(b.total_cash) || 0)}
                          </td>
                          <td
                            style={{
                              padding: '0.65rem',
                              textAlign: 'right',
                              fontWeight: 700,
                              color: '#0369A1',
                            }}
                          >
                            {formatMoney(Number(b.total_credit) || 0)}
                          </td>
                          <td style={{ padding: '0.65rem', textAlign: 'right' }}>
                            <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                              <button
                                type="button"
                                onClick={() => handleReexportBatch(b)}
                                style={{
                                  padding: '0.35rem 0.65rem',
                                  borderRadius: '7px',
                                  border: `1px solid ${THEME.colors.border}`,
                                  backgroundColor: 'white',
                                  fontWeight: 700,
                                  fontSize: '0.74rem',
                                  cursor: 'pointer',
                                }}
                              >
                                Descargar XLSX 45-Col
                              </button>
                              <Link
                                href={`/admin/procurement/equivalents-print?mode=equivalents&batchId=${b.id}`}
                                target="_blank"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '0.35rem 0.65rem',
                                  borderRadius: '7px',
                                  backgroundColor: '#ECFDF5',
                                  color: '#065F46',
                                  fontWeight: 800,
                                  fontSize: '0.74rem',
                                  textDecoration: 'none',
                                }}
                              >
                                <Printer size={12} /> Imprimir Equivalentes
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Preview & Atomic Emit Modal */}
      {showPreviewModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.7)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'white',
              borderRadius: '16px',
              maxWidth: '780px',
              width: '100%',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '1rem 1.25rem',
                borderBottom: `1px solid ${THEME.colors.border}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <ShieldAlert size={20} color="#059669" />
                <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900 }}>
                  Previsualización de Documentos Equivalentes (FC / DSI / EQ)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <div
              style={{
                padding: '1rem 1.25rem',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.9rem',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Consecutivo Inicial DSI (Encab: Documento Número)
                  </label>
                  <input
                    type="number"
                    value={nextDsi}
                    onChange={(e) => setNextDsi(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.7rem',
                      borderRadius: '8px',
                      border: `1px solid ${THEME.colors.border}`,
                      fontWeight: 800,
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                    Consecutivo Inicial EQ (Encab: No. Dto Ext)
                  </label>
                  <input
                    type="number"
                    value={nextEq}
                    onChange={(e) => setNextEq(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.5rem 0.7rem',
                      borderRadius: '8px',
                      border: `1px solid ${THEME.colors.border}`,
                      fontWeight: 800,
                    }}
                  />
                </div>
              </div>

              <div style={{ border: `1px solid ${THEME.colors.border}`, borderRadius: '10px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem' }}>
                  <thead>
                    <tr
                      style={{
                        backgroundColor: '#F8FAFC',
                        borderBottom: `1px solid ${THEME.colors.border}`,
                        textAlign: 'left',
                      }}
                    >
                      <th style={{ padding: '0.55rem' }}>DSI</th>
                      <th style={{ padding: '0.55rem' }}>EQ</th>
                      <th style={{ padding: '0.55rem' }}>Entrega</th>
                      <th style={{ padding: '0.55rem' }}>Proveedor</th>
                      <th style={{ padding: '0.55rem' }}>Forma</th>
                      <th style={{ padding: '0.55rem', textAlign: 'right' }}>Ítems</th>
                      <th style={{ padding: '0.55rem', textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewDocs.map((doc) => (
                      <tr key={doc.key} style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                        <td style={{ padding: '0.55rem', fontWeight: 800 }}>DSI {doc.dsiNumber}</td>
                        <td style={{ padding: '0.55rem', fontWeight: 800 }}>EQ {doc.eqNumber}</td>
                        <td style={{ padding: '0.55rem' }}>{doc.deliveryDate}</td>
                        <td style={{ padding: '0.55rem' }}>
                          <div style={{ fontWeight: 700 }}>{doc.providerName}</div>
                          <div style={{ fontSize: '0.7rem', color: THEME.colors.textSecondary }}>
                            {doc.providerTaxId}
                          </div>
                        </td>
                        <td style={{ padding: '0.55rem' }}>
                          {doc.payMethod === 'credit' ? 'Credito' : 'Contado'}
                        </td>
                        <td style={{ padding: '0.55rem', textAlign: 'right' }}>{doc.itemsCount}</td>
                        <td style={{ padding: '0.55rem', textAlign: 'right', fontWeight: 800 }}>
                          {formatMoney(doc.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div
              style={{
                padding: '0.9rem 1.25rem',
                borderTop: `1px solid ${THEME.colors.border}`,
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '0.6rem',
              }}
            >
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                style={{
                  padding: '0.55rem 1rem',
                  borderRadius: '8px',
                  border: `1px solid ${THEME.colors.border}`,
                  backgroundColor: 'white',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={emitting || previewDocs.length === 0}
                onClick={handleEmitAndExport}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  padding: '0.55rem 1.1rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#059669',
                  color: 'white',
                  fontWeight: 900,
                  cursor: emitting ? 'not-allowed' : 'pointer',
                }}
              >
                {emitting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
                {emitting
                  ? 'Emitiendo Lote...'
                  : `Causar ${previewDocs.length} Docs y Descargar XLSX 45-Col`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ComprasBodegaPage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: '3rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
          Cargando Compras Bodega...
        </div>
      }
    >
      <ComprasBodegaInner />
    </Suspense>
  );
}
