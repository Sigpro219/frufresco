'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { getBogotaDateString, addBogotaDays, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { isActiveCashBudgetStatus, summarizeCashMovementsForBalance, EvaluableCashMovement } from '@/lib/procurement/doubleEntryCashEngine';
import Link from 'next/link';
import {
  Coins,
  ArrowLeft,
  FileText,
  Search,
  X,
  Calendar,
  TrendingDown,
  DollarSign,
  Check,
  RefreshCw,
  AlertCircle,
  Eye,
  ExternalLink,
  CheckCircle2,
} from 'lucide-react';
import { formatMoney } from '@/lib/adminTheme';

interface BuyerVoucher {
  id: string;
  product_name: string;
  provider_name: string;
  quantity: number;
  unit_price: number;
  unit: string;
  total_cost: number;
  voucher_image_url?: string;
  payment_method: string;
  created_at: string;
}

interface BuyerSummary {
  key: string;
  budgetIds: string[];
  activeBudgetIds: string[];
  buyerId: string;
  buyerName: string;
  zone: string;
  assignedAmount: number;
  pendingAcceptanceAmount: number;
  cashPurchasesTotal: number;
  creditPurchasesTotal: number;
  cashExpensesTotal: number;
  coqRecoveriesTotal: number;
  arqueoVoucherNumber?: string | null;
  cashPurchasesCount: number;
  vouchers: BuyerVoucher[];
  status: 'active' | 'pending_acceptance' | 'closed' | 'closed_verified' | 'disputed' | 'orphan';
}

const parseBuyerIdentity = (notesVal: any, directBuyerId?: string | null, directBuyerName?: string | null) => {
  let buyerId = directBuyerId ? String(directBuyerId) : '';
  let buyerName = directBuyerName ? String(directBuyerName) : '';
  let zone = 'Corabastos';

  try {
    if (notesVal && typeof notesVal === 'object') {
      buyerId = buyerId || String(notesVal.buyer_id || '');
      buyerName = buyerName || String(notesVal.buyer_name || '');
      zone = notesVal.zone || zone;
    } else if (typeof notesVal === 'string' && (notesVal.startsWith('{') || notesVal.startsWith('['))) {
      const parsed = JSON.parse(notesVal);
      buyerId = buyerId || String(parsed.buyer_id || '');
      buyerName = buyerName || String(parsed.buyer_name || '');
      zone = parsed.zone || zone;
    } else if (typeof notesVal === 'string' && notesVal.trim()) {
      buyerName = buyerName || notesVal.replace('Comprador:', '').trim();
    }
  } catch {
    if (!buyerName && typeof notesVal === 'string') {
      buyerName = notesVal.replace('Comprador:', '').trim();
    }
  }

  return {
    buyerId: buyerId.trim(),
    buyerName: (buyerName || 'Comprador').trim(),
    zone,
  };
};

const normName = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export default function OpsControlCajaPage() {
  const { profile, user } = useAuth();
  const todayBogota = useMemo(() => getBogotaDateString(), []);
  const tomorrowBogota = useMemo(() => addBogotaDays(todayBogota, 1), [todayBogota]);

  const [selectedDate, setSelectedDate] = useState<string>(() => getOperationalTargetDate());
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [buyersData, setBuyersData] = useState<BuyerSummary[]>([]);

  // Vouchers modal & image zoom
  const [activeReceiptsBuyer, setActiveReceiptsBuyer] = useState<BuyerSummary | null>(null);
  const [receiptsFilter, setReceiptsFilter] = useState<'cash' | 'all'>('cash');
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);

  useEffect(() => {
    if (!zoomedImage && !activeReceiptsBuyer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomedImage) {
          setZoomedImage(null);
        } else if (activeReceiptsBuyer) {
          setActiveReceiptsBuyer(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedImage, activeReceiptsBuyer]);

  // Reconcile inline confirmation & toast (zero window.confirm / alert)
  const [confirmReconcileBuyer, setConfirmReconcileBuyer] = useState<BuyerSummary | null>(null);
  const [verifiedReturnInput, setVerifiedReturnInput] = useState<string>('');
  const [varianceReason, setVarianceReason] = useState<string>('');
  const [reconcilingKey, setReconcilingKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const loadData = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) return;
    try {
      setLoading(true);

      // 1. Presupuestos de la fecha operativa + Tareas de la misma fecha operativa + Movimientos de caja
      const { startUtcIso: dayStartIso, endUtcIso: dayEndIso } = getBogotaDayRangeUtcIso(selectedDate);
      const [budgetsRes, tasksRes, movementsRes] = await Promise.all([
        supabase
          .from('cash_budgets')
          .select('*')
          .eq('target_date', selectedDate)
          .order('created_at', { ascending: false }),
        supabase
          .from('procurement_tasks')
          .select('id')
          .eq('delivery_date', selectedDate),
        supabase
          .from('cash_movements')
          .select('id, type, category, amount, payment_method, budget_id, audit_status')
          .gte('created_at', dayStartIso)
          .lte('created_at', dayEndIso),
      ]);

      if (budgetsRes.error) throw budgetsRes.error;
      if (tasksRes.error) throw tasksRes.error;

      const dayCashMovements = (movementsRes.data as EvaluableCashMovement[]) || [];

      const budgets = budgetsRes.data || [];
      const budgetIds = budgets.map((b: any) => b.id).filter(Boolean);
      const taskIds = (tasksRes.data || []).map((t: any) => t.id).filter(Boolean);

      // 2. Compras vivas asociadas a las tareas de selectedDate o a sus cash_budgets
      let purchases: any[] = [];
      const purchaseSelect = `
        id, task_id, product_id, provider_id, quantity, unit_price, purchase_unit, total_cost,
        voucher_image_url, payment_method, budget_id, created_at, notes, status, rejection_reason,
        products(name, unit_of_measure, accounting_id),
        providers(name)
      `;

      if (taskIds.length > 0 && budgetIds.length > 0) {
        const { data, error } = await supabase
          .from('purchases')
          .select(purchaseSelect)
          .is('voided_at', null)
          .or(`task_id.in.(${taskIds.join(',')}),budget_id.in.(${budgetIds.join(',')})`)
          .order('created_at', { ascending: false });
        if (error) throw error;
        purchases = data || [];
      } else if (taskIds.length > 0) {
        const { data, error } = await supabase
          .from('purchases')
          .select(purchaseSelect)
          .is('voided_at', null)
          .in('task_id', taskIds)
          .order('created_at', { ascending: false });
        if (error) throw error;
        purchases = data || [];
      } else if (budgetIds.length > 0) {
        const { data, error } = await supabase
          .from('purchases')
          .select(purchaseSelect)
          .is('voided_at', null)
          .in('budget_id', budgetIds)
          .order('created_at', { ascending: false });
        if (error) throw error;
        purchases = data || [];
      }

      // 3. Consolidar múltiples entregas por comprador (sin duplicar compras)
      const groupMap = new Map<
        string,
        {
          key: string;
          buyerId: string;
          buyerName: string;
          zone: string;
          budgets: any[];
          purchases: any[];
        }
      >();

      const resolveGroupKey = (buyerId: string, buyerName: string) =>
        buyerId ? `id:${buyerId}` : `name:${normName(buyerName)}`;

      for (const b of budgets) {
        const idInfo = parseBuyerIdentity(b.notes, b.buyer_id, b.buyer_name);
        const key = resolveGroupKey(idInfo.buyerId, idInfo.buyerName);
        const existing = groupMap.get(key);
        if (existing) {
          existing.budgets.push(b);
          if (!existing.buyerId && idInfo.buyerId) existing.buyerId = idInfo.buyerId;
          if (existing.buyerName === 'Comprador' && idInfo.buyerName !== 'Comprador') {
            existing.buyerName = idInfo.buyerName;
          }
        } else {
          groupMap.set(key, {
            key,
            buyerId: idInfo.buyerId,
            buyerName: idInfo.buyerName,
            zone: idInfo.zone,
            budgets: [b],
            purchases: [],
          });
        }
      }

      const budgetIdToGroupKey = new Map<string, string>();
      for (const g of groupMap.values()) {
        for (const b of g.budgets) {
          budgetIdToGroupKey.set(String(b.id), g.key);
        }
      }

      for (const p of purchases) {
        let targetKey = p.budget_id ? budgetIdToGroupKey.get(String(p.budget_id)) : undefined;
        const pInfo = parseBuyerIdentity(p.notes);

        if (!targetKey) {
          const candidateKey = resolveGroupKey(pInfo.buyerId, pInfo.buyerName);
          if (groupMap.has(candidateKey)) {
            targetKey = candidateKey;
          } else if (pInfo.buyerName) {
            const byName = Array.from(groupMap.values()).find(
              (g) => normName(g.buyerName) === normName(pInfo.buyerName)
            );
            if (byName) targetKey = byName.key;
          }
        }

        if (!targetKey) {
          targetKey = resolveGroupKey(pInfo.buyerId, pInfo.buyerName);
          groupMap.set(targetKey, {
            key: targetKey,
            buyerId: pInfo.buyerId,
            buyerName: pInfo.buyerName,
            zone: 'Sin presupuesto previo',
            budgets: [],
            purchases: [],
          });
        }

        groupMap.get(targetKey)!.purchases.push(p);
      }

      const consolidated: BuyerSummary[] = Array.from(groupMap.values()).map((g) => {
        const activeBudgets = g.budgets.filter((b: any) => isActiveCashBudgetStatus(b.status));
        const closedBudgets = g.budgets.filter(
          (b: any) => b.status === 'closed' || b.status === 'closed_verified'
        );
        const pendingBudgets = g.budgets.filter((b: any) => b.status === 'pending_acceptance');
        const disputedBudgets = g.budgets.filter((b: any) => b.status === 'disputed');

        const countableBudgets = [...activeBudgets, ...closedBudgets];
        const assignedAmount = countableBudgets.reduce(
          (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
          0
        );
        const pendingAcceptanceAmount = pendingBudgets.reduce(
          (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
          0
        );

        const cashPurchases = g.purchases.filter((p: any) => !p.payment_method || p.payment_method === 'cash');
        const creditPurchases = g.purchases.filter((p: any) => p.payment_method === 'credit');
        const cashPurchasesTotal = cashPurchases.reduce(
          (sum: number, it: any) => sum + (Number(it.total_cost) || 0),
          0
        );
        const creditPurchasesTotal = creditPurchases.reduce(
          (sum: number, it: any) => sum + (Number(it.total_cost) || 0),
          0
        );

        const gBudgetIdSet = new Set(g.budgets.map((b: any) => String(b.id)));
        const buyerMovements = dayCashMovements.filter(
          (m) => m.budget_id && gBudgetIdSet.has(String(m.budget_id))
        );
        const movSummary = summarizeCashMovementsForBalance(buyerMovements);
        const arqueoVoucherNumber =
          g.budgets.find((b: any) => b.arqueo_voucher_number)?.arqueo_voucher_number || null;

        let status: BuyerSummary['status'] = 'orphan';
        if (g.budgets.length === 0) {
          status = 'orphan';
        } else if (activeBudgets.length > 0) {
          status = 'active';
        } else if (pendingBudgets.length > 0) {
          status = 'pending_acceptance';
        } else if (disputedBudgets.length > 0) {
          status = 'disputed';
        } else if (closedBudgets.every((b: any) => b.status === 'closed_verified')) {
          status = 'closed_verified';
        } else if (closedBudgets.length > 0) {
          status = 'closed';
        }

        const vouchers: BuyerVoucher[] = g.purchases.map((p: any) => ({
          id: p.id,
          product_name: p.products?.accounting_id
            ? `#${p.products.accounting_id} ${p.products?.name || 'Producto Agrícola'}`
            : (p.products?.name || 'Producto Agrícola'),
          provider_name: p.providers?.name || 'Proveedor de Plaza',
          quantity: Number(p.quantity) || 0,
          unit_price: Number(p.unit_price) || 0,
          unit: p.purchase_unit || p.products?.unit_of_measure || 'Kg',
          total_cost: Number(p.total_cost) || 0,
          voucher_image_url: p.voucher_image_url,
          payment_method: p.payment_method || 'cash',
          created_at: p.created_at,
        }));

        return {
          key: g.key,
          budgetIds: g.budgets.map((b: any) => String(b.id)),
          activeBudgetIds: activeBudgets.map((b: any) => String(b.id)),
          buyerId: g.buyerId,
          buyerName: g.buyerName,
          zone: g.zone,
          assignedAmount,
          pendingAcceptanceAmount,
          cashPurchasesTotal,
          creditPurchasesTotal,
          cashExpensesTotal: movSummary.cashExpenses,
          coqRecoveriesTotal: movSummary.coqRecoveries,
          arqueoVoucherNumber,
          cashPurchasesCount: cashPurchases.length,
          vouchers,
          status,
        };
      });

      setBuyersData(consolidated);
    } catch (err) {
      console.error('Error cargando control de caja:', err);
      showToast('No se pudo cargar el arqueo de caja.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  const filteredBuyers = useMemo(() => {
    const q = searchTerm.toLowerCase().trim();
    const list = !q
      ? buyersData
      : buyersData.filter(
          (b) => b.buyerName.toLowerCase().includes(q) || b.zone.toLowerCase().includes(q)
        );
    return [...list].sort((a, b) => {
      if (a.status === 'orphan' && b.status !== 'orphan') return -1;
      if (b.status === 'orphan' && a.status !== 'orphan') return 1;
      return a.buyerName.localeCompare(b.buyerName, 'es');
    });
  }, [buyersData, searchTerm]);

  const totals = useMemo(() => {
    const withBudget = buyersData.filter((b) => b.budgetIds.length > 0);
    const totalAssigned = buyersData.reduce((acc, b) => acc + b.assignedAmount, 0);
    const totalPendingAcceptance = buyersData.reduce((acc, b) => acc + b.pendingAcceptanceAmount, 0);
    const totalCashSpent = buyersData.reduce((acc, b) => acc + b.cashPurchasesTotal + b.cashExpensesTotal, 0);
    const totalRecoveries = buyersData.reduce((acc, b) => acc + b.coqRecoveriesTotal, 0);
    const totalReturns = totalAssigned - totalCashSpent + totalRecoveries;
    const totalReceipts = buyersData.reduce((acc, b) => acc + b.cashPurchasesCount, 0);
    const totalClosed = withBudget.filter(
      (b) => b.status === 'closed' || b.status === 'closed_verified'
    ).length;
    const orphanCount = buyersData.filter((b) => b.status === 'orphan').length;

    return {
      totalAssigned,
      totalPendingAcceptance,
      totalCashSpent,
      totalReturns,
      totalReceipts,
      totalClosed,
      totalBuyers: withBudget.length,
      orphanCount,
    };
  }, [buyersData]);

  const openReconcileModal = (b: BuyerSummary) => {
    const expected = b.assignedAmount - b.cashPurchasesTotal - b.cashExpensesTotal + b.coqRecoveriesTotal;
    setVerifiedReturnInput(String(Math.max(0, Math.round(expected))));
    setVarianceReason('');
    setConfirmReconcileBuyer(b);
  };

  const handleConfirmReconcile = async (b: BuyerSummary) => {
    if (b.activeBudgetIds.length === 0 || !b.buyerId) return;
    const expectedReturn =
      b.assignedAmount - b.cashPurchasesTotal - b.cashExpensesTotal + b.coqRecoveriesTotal;
    const verifiedAmount = Number(verifiedReturnInput) || 0;
    const variance = verifiedAmount - expectedReturn;
    if (Math.abs(variance) > 0.009 && !varianceReason.trim()) {
      showToast('Debes ingresar el motivo de la diferencia en el arqueo.', 'error');
      return;
    }
    setReconcilingKey(b.key);
    try {
      const { data, error } = await supabase.rpc('close_cash_budgets_arqueo', {
        p_buyer_id: b.buyerId,
        p_target_date: selectedDate,
        p_verified_return_amount: verifiedAmount,
        p_variance_amount: variance,
        p_variance_reason: varianceReason.trim(),
        p_closing_signature_url: '',
      });

      if (error) throw error;
      const arqNum = (data as any)?.arqueo_voucher_number || 'ARQ';
      setConfirmReconcileBuyer(null);
      showToast(`Caja de ${b.buyerName} cerrada y sellada (${arqNum}).`, 'success');
      await loadData();
    } catch (err: any) {
      showToast('Error al conciliar caja: ' + (err?.message || err), 'error');
    } finally {
      setReconcilingKey(null);
    }
  };

  return (
    <main
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--ops-bg)',
        color: 'var(--ops-text)',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        paddingBottom: 'calc(7rem + env(safe-area-inset-bottom))',
      }}
    >
      {/* Toast Inline No Bloqueante */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            top: '76px',
            right: '16px',
            zIndex: 1200,
            padding: '0.7rem 1rem',
            borderRadius: '10px',
            fontSize: '0.82rem',
            fontWeight: 800,
            backgroundColor: toast.type === 'error' ? '#EF4444' : '#10B981',
            color: toast.type === 'error' ? '#FFFFFF' : '#031810',
            boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
          }}
        >
          {toast.message}
        </div>
      )}

      {/* Cabecera Sticky Operativa */}
      <div
        style={{
          backgroundColor: 'var(--ops-surface)',
          borderBottom: '1px solid var(--ops-border)',
          padding: '0.85rem 1rem',
          position: 'sticky',
          top: 0,
          zIndex: 30,
        }}
      >
        <div
          style={{
            maxWidth: '1600px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <Link
              href="/ops/compras"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text)',
                textDecoration: 'none',
              }}
              title="Volver a Compras"
            >
              <ArrowLeft size={18} strokeWidth={2} />
            </Link>
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: '1.2rem',
                  fontWeight: 900,
                  letterSpacing: '-0.02em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  color: 'var(--ops-text)',
                }}
              >
                Control de Caja <span style={{ color: 'var(--ops-primary)' }}>Gemba</span>
              </h1>
              <p style={{ margin: 0, fontSize: '0.74rem', color: 'var(--ops-text-muted)', fontWeight: 600 }}>
                Arqueo y recibos en muelle • Solo auditoría (cargas en Compras &amp; Caja)
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setSelectedDate(todayBogota)}
              style={{
                fontSize: '0.75rem',
                fontWeight: 800,
                padding: '6px 10px',
                borderRadius: '8px',
                border:
                  selectedDate === todayBogota
                    ? '1.5px solid var(--ops-primary)'
                    : '1px solid var(--ops-border)',
                backgroundColor:
                  selectedDate === todayBogota ? 'rgba(16, 185, 129, 0.16)' : 'var(--ops-chip-bg)',
                color:
                  selectedDate === todayBogota
                    ? 'var(--ops-text-stock, #10B981)'
                    : 'var(--ops-text-secondary)',
                cursor: 'pointer',
              }}
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(tomorrowBogota)}
              style={{
                fontSize: '0.75rem',
                fontWeight: 800,
                padding: '6px 10px',
                borderRadius: '8px',
                border:
                  selectedDate === tomorrowBogota
                    ? '1.5px solid var(--ops-card-partial-accent, #F59E0B)'
                    : '1px solid var(--ops-border)',
                backgroundColor:
                  selectedDate === tomorrowBogota
                    ? 'var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.16))'
                    : 'var(--ops-chip-bg)',
                color:
                  selectedDate === tomorrowBogota
                    ? 'var(--ops-pill-partial-text, #F59E0B)'
                    : 'var(--ops-text-secondary)',
                cursor: 'pointer',
              }}
            >
              Mañana
            </button>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
                borderRadius: '8px',
                padding: '5px 8px',
              }}
            >
              <Calendar size={14} color="var(--ops-text-muted)" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
                  setSelectedDate(val);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--ops-text)',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  outline: 'none',
                  cursor: 'pointer',
                }}
              />
            </div>
            <button
              type="button"
              onClick={loadData}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '34px',
                height: '34px',
                borderRadius: '8px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text-secondary)',
                cursor: 'pointer',
              }}
              title="Recargar"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <Link
              href="/admin/procurement?tab=cash"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.45rem 0.85rem',
                borderRadius: '8px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text)',
                fontWeight: 800,
                fontSize: '0.78rem',
                textDecoration: 'none',
              }}
            >
              Ir a Compras &amp; Caja <ExternalLink size={13} />
            </Link>
          </div>
        </div>
      </div>

      <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '1rem' }}>
        {/* 3 Tarjetas KPI Principales */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '0.75rem',
            marginBottom: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--ops-surface)',
              borderRadius: '14px',
              padding: '1rem',
              border: '1px solid var(--ops-border)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>
                Total Aceptado en Mano
              </span>
              <Coins size={16} color="#0EA5E9" />
            </div>
            <div style={{ fontSize: '1.4rem', fontWeight: 900, color: 'var(--ops-text)', fontVariantNumeric: 'tabular-nums' }}>
              {formatMoney(totals.totalAssigned)}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)', fontWeight: 600 }}>
              {totals.totalBuyers} compradores con caja
              {totals.totalPendingAcceptance > 0
                ? ` · Por aceptar: ${formatMoney(totals.totalPendingAcceptance)}`
                : ''}
            </span>
          </div>

          <div
            style={{
              backgroundColor: 'var(--ops-surface)',
              borderRadius: '14px',
              padding: '1rem',
              border: '1px solid var(--ops-border)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>
                Compras Efectivo
              </span>
              <TrendingDown size={16} color="#EF4444" />
            </div>
            <div style={{ fontSize: '1.4rem', fontWeight: 900, color: '#EF4444', fontVariantNumeric: 'tabular-nums' }}>
              {formatMoney(totals.totalCashSpent)}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)', fontWeight: 600 }}>
              {totals.totalReceipts} recibos vivos
            </span>
          </div>

          <div
            style={{
              backgroundColor: 'var(--ops-surface)',
              borderRadius: '14px',
              padding: '1rem',
              border: '1.5px solid var(--ops-primary)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--ops-primary)', textTransform: 'uppercase' }}>
                Vueltas por Recibir
              </span>
              <DollarSign size={16} color="var(--ops-primary)" />
            </div>
            <div
              style={{
                fontSize: '1.45rem',
                fontWeight: 900,
                color: totals.totalReturns < 0 ? '#EF4444' : 'var(--ops-primary)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {formatMoney(totals.totalReturns)}
            </div>
            <span style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)', fontWeight: 600 }}>
              {totals.totalClosed} de {totals.totalBuyers} conciliados
            </span>
          </div>
        </div>

        {/* Alerta Andon: Compras sin presupuesto previo */}
        {totals.orphanCount > 0 && (
          <div
            style={{
              backgroundColor: 'var(--ops-card-partial-bg)',
              border: '1px solid var(--ops-card-partial-border)',
              borderRadius: '12px',
              padding: '0.85rem 1rem',
              marginBottom: '1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <AlertCircle size={20} color="var(--ops-card-partial-accent, #F59E0B)" />
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.86rem', color: 'var(--ops-text)' }}>
                  Alerta Andon: {totals.orphanCount}{' '}
                  {totals.orphanCount === 1
                    ? 'comprador registró compras sin fondo asignado'
                    : 'compradores registraron compras sin fondo asignado'}
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--ops-text-secondary)' }}>
                  La asignación de efectivo se realiza únicamente desde Compras &amp; Caja (Escenario 536).
                </div>
              </div>
            </div>
            <Link
              href="/admin/procurement?tab=cash"
              style={{
                padding: '0.45rem 0.85rem',
                borderRadius: '8px',
                backgroundColor: '#F59E0B',
                color: '#031810',
                fontWeight: 900,
                fontSize: '0.76rem',
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              Ir a Compras &amp; Caja <ExternalLink size={13} />
            </Link>
          </div>
        )}

        {/* Buscador */}
        <div style={{ marginBottom: '1rem', position: 'relative' }}>
          <Search
            size={16}
            color="var(--ops-text-muted)"
            style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            placeholder="Buscar comprador o zona..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              width: '100%',
              padding: '0.65rem 0.75rem 0.65rem 2.4rem',
              borderRadius: '10px',
              border: '1px solid var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text)',
              fontSize: '0.85rem',
              outline: 'none',
            }}
          />
        </div>

        {/* Tabla Consolidada por Comprador */}
        <div
          style={{
            backgroundColor: 'var(--ops-surface)',
            borderRadius: '14px',
            border: '1px solid var(--ops-border)',
            overflow: 'hidden',
          }}
        >
          {loading ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--ops-text-muted)' }}>
              <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 0.5rem auto' }} />
              <p style={{ margin: 0, fontSize: '0.85rem' }}>Cargando arqueo de cuadrilla...</p>
            </div>
          ) : filteredBuyers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--ops-text-muted)' }}>
              <Coins size={32} style={{ margin: '0 auto 0.75rem auto', opacity: 0.6 }} />
              <h3 style={{ margin: '0 0 0.4rem 0', color: 'var(--ops-text)', fontSize: '1rem' }}>
                No hay cajas ni compras registradas para {selectedDate}
              </h3>
              <p style={{ margin: 0, fontSize: '0.8rem', maxWidth: '380px', marginInline: 'auto' }}>
                Asigna efectivo diario desde <strong>Transporte → Compras &amp; Caja</strong>.
              </p>
            </div>
          ) : (
            <div>
              <div
                className="table-header-desktop"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '2fr 1.1fr 1fr 1.1fr 1fr 1.2fr',
                  padding: '0.8rem 1rem',
                  borderBottom: '1px solid var(--ops-border)',
                  fontSize: '0.7rem',
                  fontWeight: 800,
                  color: 'var(--ops-text-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.04em',
                }}
              >
                <span>Comprador / Zona</span>
                <span style={{ textAlign: 'right' }}>Aceptado</span>
                <span style={{ textAlign: 'right' }}>Compras Efec.</span>
                <span style={{ textAlign: 'right' }}>Vueltas a Devolver</span>
                <span style={{ textAlign: 'center' }}>Soportes</span>
                <span style={{ textAlign: 'right' }}>Estado / Acción</span>
              </div>

              {filteredBuyers.map((b) => {
                const isOrphan = b.status === 'orphan';
                const isClosed = b.status === 'closed' || b.status === 'closed_verified';
                const expectedReturn = b.assignedAmount - b.cashPurchasesTotal;

                return (
                  <div
                    key={b.key}
                    style={{
                      borderBottom: '1px solid var(--ops-border)',
                      padding: '0.85rem 1rem',
                      backgroundColor: isOrphan
                        ? 'var(--ops-card-partial-bg)'
                        : isClosed
                          ? 'rgba(16, 185, 129, 0.04)'
                          : 'transparent',
                    }}
                  >
                    <div
                      className="row-desktop"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '2fr 1.1fr 1fr 1.1fr 1fr 1.2fr',
                        alignItems: 'center',
                        gap: '0.5rem',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--ops-text)', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {b.buyerName}
                          {isOrphan && (
                            <span style={{ fontSize: '0.66rem', fontWeight: 800, backgroundColor: 'var(--ops-pill-partial-bg)', color: 'var(--ops-pill-partial-text)', padding: '2px 6px', borderRadius: '4px' }}>
                              Sin Asignar
                            </span>
                          )}
                          {b.pendingAcceptanceAmount > 0 && (
                            <span style={{ fontSize: '0.66rem', fontWeight: 800, backgroundColor: 'var(--ops-pill-partial-bg)', color: 'var(--ops-pill-partial-text)', padding: '2px 6px', borderRadius: '4px' }}>
                              Por aceptar: {formatMoney(b.pendingAcceptanceAmount)}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>
                          {b.zone}
                          {b.budgetIds.length > 1 ? ` · ${b.budgetIds.length} entregas` : ''}
                        </div>
                      </div>

                      <div style={{ textAlign: 'right', fontWeight: 700, fontSize: '0.85rem', color: 'var(--ops-text)', fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(b.assignedAmount)}
                      </div>

                      <div style={{ textAlign: 'right', fontWeight: 700, fontSize: '0.85rem', color: '#EF4444', fontVariantNumeric: 'tabular-nums' }}>
                        - {formatMoney(b.cashPurchasesTotal)}
                      </div>

                      <div
                        style={{
                          textAlign: 'right',
                          fontWeight: 900,
                          fontSize: '0.96rem',
                          color: expectedReturn < 0 ? '#EF4444' : isClosed ? 'var(--ops-text-muted)' : 'var(--ops-primary)',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {formatMoney(expectedReturn)}
                      </div>

                      <div style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setActiveReceiptsBuyer(b)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 9px',
                            borderRadius: '8px',
                            backgroundColor: 'var(--ops-pill-pending-bg, rgba(14, 165, 233, 0.14))',
                            color: 'var(--ops-pill-pending-text, #0284C7)',
                            border: '1px solid var(--ops-card-pending-border, rgba(14, 165, 233, 0.35))',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          <FileText size={12} /> {b.cashPurchasesCount}{' '}
                          {b.cashPurchasesCount === 1 ? 'Recibo' : 'Recibos'}
                        </button>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        {isOrphan ? (
                          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-card-partial-accent, #F59E0B)' }}>
                            Pendiente caja
                          </span>
                        ) : isClosed ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 800, color: 'var(--ops-primary)', padding: '4px 8px', borderRadius: '8px', backgroundColor: 'rgba(16, 185, 129, 0.12)' }}>
                              <Check size={14} strokeWidth={3} /> {b.arqueoVoucherNumber || 'Conciliado'}
                            </span>
                            {b.buyerId && (
                              <Link
                                href={`/admin/procurement/equivalents-print?mode=cash-arqueo&date=${selectedDate}&buyerId=${b.buyerId}`}
                                target="_blank"
                                style={{ fontSize: '0.72rem', fontWeight: 700, color: '#38BDF8', textDecoration: 'none' }}
                              >
                                Imprimir
                              </Link>
                            )}
                          </div>
                        ) : b.activeBudgetIds.length > 0 ? (
                          <button
                            type="button"
                            disabled={reconcilingKey === b.key}
                            onClick={() => openReconcileModal(b)}
                            style={{
                              padding: '0.42rem 0.8rem',
                              borderRadius: '8px',
                              backgroundColor: '#10B981',
                              color: '#031810',
                              border: 'none',
                              fontWeight: 900,
                              fontSize: '0.76rem',
                              cursor: 'pointer',
                            }}
                          >
                            Recibir {formatMoney(expectedReturn)}
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--ops-text-muted)' }}>
                            Sin aceptar aún
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Móvil */}
                    <div className="row-mobile">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '0.9rem', color: 'var(--ops-text)' }}>
                            {b.buyerName}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>{b.zone}</div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)' }}>Vueltas</div>
                          <div style={{ fontWeight: 900, fontSize: '0.95rem', color: expectedReturn < 0 ? '#EF4444' : 'var(--ops-primary)' }}>
                            {formatMoney(expectedReturn)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.74rem', color: 'var(--ops-text-secondary)' }}>
                          Aceptado: <strong>{formatMoney(b.assignedAmount)}</strong> · Efec: <strong>{formatMoney(b.cashPurchasesTotal)}</strong>
                        </span>
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <button
                            type="button"
                            onClick={() => setActiveReceiptsBuyer(b)}
                            style={{
                              padding: '4px 8px',
                              borderRadius: '8px',
                              backgroundColor: 'var(--ops-chip-bg)',
                              border: '1px solid var(--ops-border)',
                              color: 'var(--ops-text)',
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {b.cashPurchasesCount} Recibos
                          </button>
                          {b.activeBudgetIds.length > 0 && !isClosed && (
                            <button
                              type="button"
                              onClick={() => openReconcileModal(b)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '8px',
                                backgroundColor: '#10B981',
                                color: '#031810',
                                border: 'none',
                                fontSize: '0.72rem',
                                fontWeight: 900,
                                cursor: 'pointer',
                              }}
                            >
                              Recibir
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal Confirmación Conciliación (reemplaza window.confirm) */}
      {confirmReconcileBuyer && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.78)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--ops-surface)',
              border: '1px solid var(--ops-border)',
              borderRadius: '16px',
              maxWidth: '420px',
              width: '100%',
              padding: '1.25rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.6rem' }}>
              <CheckCircle2 size={20} color="#10B981" />
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                Arqueo Físico y Cierre (ARQ)
              </h3>
            </div>
            {(() => {
              const expected =
                confirmReconcileBuyer.assignedAmount -
                confirmReconcileBuyer.cashPurchasesTotal -
                confirmReconcileBuyer.cashExpensesTotal +
                confirmReconcileBuyer.coqRecoveriesTotal;
              const counted = Number(verifiedReturnInput) || 0;
              const diff = counted - expected;
              return (
                <>
                  <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.84rem', color: 'var(--ops-text-secondary)', lineHeight: 1.45 }}>
                    Comprador: <strong>{confirmReconcileBuyer.buyerName}</strong> · Vueltas esperadas:{' '}
                    <strong style={{ color: 'var(--ops-text)' }}>{formatMoney(expected)}</strong>
                    {confirmReconcileBuyer.cashExpensesTotal > 0 && (
                      <span> (incluye -{formatMoney(confirmReconcileBuyer.cashExpensesTotal)} gastos)</span>
                    )}
                    {confirmReconcileBuyer.coqRecoveriesTotal > 0 && (
                      <span> (incluye +{formatMoney(confirmReconcileBuyer.coqRecoveriesTotal)} recup. CoQ)</span>
                    )}
                  </p>
                  <div style={{ marginBottom: '0.75rem' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.25rem' }}>
                      Efectivo físico contado (COP) *
                    </label>
                    <input
                      type="number"
                      value={verifiedReturnInput}
                      onChange={(e) => setVerifiedReturnInput(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '0.55rem 0.75rem',
                        borderRadius: '8px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'var(--ops-bg)',
                        color: 'var(--ops-text)',
                        fontWeight: 800,
                        fontSize: '0.95rem',
                      }}
                    />
                  </div>
                  {Math.abs(diff) > 0.009 && (
                    <div style={{ marginBottom: '0.75rem' }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 800, color: diff < 0 ? '#EF4444' : '#F59E0B', marginBottom: '0.3rem' }}>
                        Diferencia detectada: {diff > 0 ? 'Sobrante' : 'Faltante'} {formatMoney(Math.abs(diff))}
                      </div>
                      <input
                        type="text"
                        placeholder="Motivo obligatorio de la diferencia *"
                        value={varianceReason}
                        onChange={(e) => setVarianceReason(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '0.55rem 0.75rem',
                          borderRadius: '8px',
                          border: '1px solid #F59E0B',
                          backgroundColor: 'var(--ops-bg)',
                          color: 'var(--ops-text)',
                          fontSize: '0.84rem',
                        }}
                      />
                    </div>
                  )}
                </>
              );
            })()}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setConfirmReconcileBuyer(null)}
                style={{
                  padding: '0.55rem 0.9rem',
                  borderRadius: '8px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-chip-bg)',
                  color: 'var(--ops-text)',
                  fontWeight: 700,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={reconcilingKey === confirmReconcileBuyer.key}
                onClick={() => handleConfirmReconcile(confirmReconcileBuyer)}
                style={{
                  padding: '0.55rem 1rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#10B981',
                  color: '#031810',
                  fontWeight: 900,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                {reconcilingKey === confirmReconcileBuyer.key ? 'Conciliando...' : 'Sí, Confirmar Cierre'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Auditoría de Recibos */}
      {activeReceiptsBuyer && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.78)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--ops-surface)',
              borderRadius: '16px',
              border: '1px solid var(--ops-border)',
              width: '100%',
              maxWidth: '640px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '1rem 1.25rem',
                borderBottom: '1px solid var(--ops-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                  Recibos de {activeReceiptsBuyer.buyerName}
                </h3>
                <p style={{ margin: 0, fontSize: '0.74rem', color: 'var(--ops-text-muted)' }}>
                  {activeReceiptsBuyer.cashPurchasesCount} en efectivo ({formatMoney(activeReceiptsBuyer.cashPurchasesTotal)}) · {activeReceiptsBuyer.vouchers.length} compras totales
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveReceiptsBuyer(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '0.65rem 1.25rem 0', display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setReceiptsFilter('cash')}
                style={{
                  padding: '0.35rem 0.75rem',
                  borderRadius: '8px',
                  border: receiptsFilter === 'cash' ? '1.5px solid var(--ops-primary)' : '1px solid var(--ops-border)',
                  backgroundColor: receiptsFilter === 'cash' ? 'rgba(16,185,129,0.16)' : 'var(--ops-chip-bg)',
                  color: receiptsFilter === 'cash' ? 'var(--ops-primary)' : 'var(--ops-text-muted)',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Solo Efectivo ({activeReceiptsBuyer.cashPurchasesCount})
              </button>
              <button
                type="button"
                onClick={() => setReceiptsFilter('all')}
                style={{
                  padding: '0.35rem 0.75rem',
                  borderRadius: '8px',
                  border: receiptsFilter === 'all' ? '1.5px solid #0EA5E9' : '1px solid var(--ops-border)',
                  backgroundColor: receiptsFilter === 'all' ? 'rgba(14,165,233,0.16)' : 'var(--ops-chip-bg)',
                  color: receiptsFilter === 'all' ? '#0EA5E9' : 'var(--ops-text-muted)',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Todas ({activeReceiptsBuyer.vouchers.length})
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {(() => {
                const visibleVouchers = receiptsFilter === 'cash'
                  ? activeReceiptsBuyer.vouchers.filter((v) => !v.payment_method || v.payment_method === 'cash')
                  : activeReceiptsBuyer.vouchers;
                if (visibleVouchers.length === 0) {
                  return (
                    <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--ops-text-muted)' }}>
                      No hay compras en este filtro.
                    </div>
                  );
                }
                return visibleVouchers.map((v, i) => (
                  <div
                    key={v.id || i}
                    style={{
                      backgroundColor: 'var(--ops-chip-bg)',
                      borderRadius: '12px',
                      padding: '0.8rem',
                      border: '1px solid var(--ops-border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '1rem',
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                        <span style={{ fontSize: '0.85rem', fontWeight: 800, color: 'var(--ops-text)' }}>
                          {v.product_name}
                        </span>
                        <span
                          style={{
                            fontSize: '0.65rem',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '4px',
                            backgroundColor:
                              v.payment_method === 'cash'
                                ? 'rgba(16,185,129,0.16)'
                                : 'rgba(14,165,233,0.16)',
                            color: v.payment_method === 'cash' ? 'var(--ops-primary)' : '#0EA5E9',
                          }}
                        >
                          {v.payment_method === 'cash' ? 'EFECTIVO' : 'CRÉDITO'}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)' }}>
                        Proveedor: {v.provider_name}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', marginTop: '3px' }}>
                        <span
                          style={{
                            fontSize: '0.88rem',
                            fontWeight: 900,
                            color: v.payment_method === 'credit' ? '#0EA5E9' : '#EF4444',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {formatMoney(v.total_cost)}
                        </span>
                        {v.quantity > 0 && v.unit_price > 0 && (
                          <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--ops-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                            ({v.quantity} {v.unit} × {formatMoney(v.unit_price)}/{v.unit})
                          </span>
                        )}
                      </div>
                    </div>

                    {v.voucher_image_url && (
                      <div
                        onClick={() => setZoomedImage(v.voucher_image_url || null)}
                        style={{
                          width: '60px',
                          height: '60px',
                          borderRadius: '10px',
                          overflow: 'hidden',
                          border: '1px solid var(--ops-border)',
                          flexShrink: 0,
                          cursor: 'pointer',
                          position: 'relative',
                        }}
                        title="Tocar para ampliar"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={v.voucher_image_url}
                          alt="Recibo"
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        <div
                          style={{
                            position: 'absolute',
                            inset: 0,
                            backgroundColor: 'rgba(0,0,0,0.35)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Eye size={16} color="#FFFFFF" />
                        </div>
                      </div>
                    )}
                  </div>
                ));
              })()}
            </div>

            <div
              style={{
                padding: '0.9rem 1.25rem',
                borderTop: '1px solid var(--ops-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.3rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.76rem', color: 'var(--ops-text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                <span>
                  Aceptado: <strong style={{ color: 'var(--ops-text)' }}>{formatMoney(activeReceiptsBuyer.assignedAmount)}</strong> · Efectivo: <strong style={{ color: '#EF4444' }}>{formatMoney(activeReceiptsBuyer.cashPurchasesTotal)}</strong>
                </span>
                {activeReceiptsBuyer.creditPurchasesTotal > 0 && (
                  <span>
                    Crédito CxP: <strong style={{ color: '#0EA5E9' }}>{formatMoney(activeReceiptsBuyer.creditPurchasesTotal)}</strong>
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--ops-text-secondary)' }}>
                  Vueltas calculadas:
                </span>
                <span style={{ fontSize: '1.15rem', fontWeight: 900, color: 'var(--ops-primary)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(activeReceiptsBuyer.assignedAmount - activeReceiptsBuyer.cashPurchasesTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Foto Ampliada */}
      {zoomedImage && (
        <div
          onClick={() => setZoomedImage(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.92)',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            cursor: 'pointer',
          }}
        >
          <button
            type="button"
            onClick={() => setZoomedImage(null)}
            style={{
              position: 'absolute',
              top: '16px',
              right: '16px',
              backgroundColor: 'rgba(255,255,255,0.2)',
              border: 'none',
              color: '#FFFFFF',
              borderRadius: '50%',
              width: '40px',
              height: '40px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={22} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomedImage}
            alt="Recibo Ampliado"
            style={{
              maxWidth: '95vw',
              maxHeight: '90vh',
              objectFit: 'contain',
              borderRadius: '12px',
            }}
          />
        </div>
      )}

      <style jsx>{`
        @media (max-width: 767px) {
          .table-header-desktop,
          .row-desktop {
            display: none !important;
          }
          .row-mobile {
            display: block !important;
          }
        }
        @media (min-width: 768px) {
          .table-header-desktop,
          .row-desktop {
            display: grid !important;
          }
          .row-mobile {
            display: none !important;
          }
        }
      `}</style>
    </main>
  );
}
