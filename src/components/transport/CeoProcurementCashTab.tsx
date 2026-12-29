'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Wallet,
  Users,
  ShieldAlert,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Save,
  RefreshCw,
  Sliders,
  Banknote,
  CreditCard,
  Loader2,
  Search,
  X,
  Printer,
} from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import VendorSignaturePad from '@/components/ops/VendorSignaturePad';
import { reportErrorToBlackBox } from '@/lib/telemetry/gembaBlackBox';
import { THEME, formatMoney } from '@/lib/adminTheme';
import { getBogotaDateString, getBogotaDayRangeUtcIso, addBogotaDays } from '@/lib/dateUtils';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { ADMIN_EDIT_CUTOFF_HOUR } from '@/lib/constants';
import {
  OPERATIONAL_BUYER_ROLES,
  DEFAULT_CASH_ROLLOVER_POLICY,
  SublistAssignmentMap,
  CashRolloverPolicy,
  CashBudgetStatus,
  evaluateCashBalance,
  summarizeCashMovementsForBalance,
  EvaluableCashMovement,
  detectPurchaseAnomalies,
  computeWeeklyMedianPriceByProduct,
  filterLivePurchases,
  isActiveCashBudgetStatus,
  parseAppSettingJson,
  PurchaseAnomaly,
} from '@/lib/procurement/doubleEntryCashEngine';

const formatCopInput = (rawDigits: string): string => {
  const digits = String(rawDigits || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  return `$ ${Number(digits).toLocaleString('es-CO')}`;
};

interface BuyerProfile {
  id: string;
  contact_name: string | null;
  company_name: string | null;
  role: string | null;
  email: string | null;
  isProfile?: boolean;
}

interface CashBudgetRow {
  id: string;
  target_date: string;
  amount: number;
  status: CashBudgetStatus;
  notes: string | null;
  buyer_id?: string | null;
  buyer_name?: string | null;
  rollover_in_amount?: number | null;
  rollover_streak_days?: number | null;
  declared_return_amount?: number | null;
  declared_rollover_amount?: number | null;
  dispute_note?: string | null;
}

interface PurchaseRow {
  id: string;
  product_id: string;
  purchase_unit?: string | null;
  status?: string | null;
  provider_id: string | null;
  quantity: number;
  unit_price: number;
  total_cost: number;
  payment_method: string | null;
  notes: string | null;
  budget_id: string | null;
  voided_at?: string | null;
  created_at: string;
}

const PRIORITY_BUYER_TOKENS = ['julio', 'camilo', 'nelson'];

function getBuyerDisplayName(p: BuyerProfile): string {
  return (p.contact_name || p.company_name || p.email || 'Comprador').trim();
}

function parseNotesMeta(notes: unknown): { buyer_id?: string; buyer_name?: string } {
  if (!notes) return {};
  if (typeof notes === 'object') return notes as { buyer_id?: string; buyer_name?: string };
  if (typeof notes === 'string') {
    try {
      return JSON.parse(notes);
    } catch {
      return {};
    }
  }
  return {};
}

const STATUS_BADGE_MAP: Record<
  string,
  { label: string; bg: string; color: string; border: string }
> = {
  pending_acceptance: {
    label: 'Pendiente Aceptar',
    bg: '#FEF3C7',
    color: '#92400E',
    border: '#FDE68A',
  },
  accepted: {
    label: 'Aceptado',
    bg: '#DCFCE7',
    color: '#166534',
    border: '#BBF7D0',
  },
  authorized: {
    label: 'Autorizado',
    bg: '#DCFCE7',
    color: '#166534',
    border: '#BBF7D0',
  },
  pending_close: {
    label: 'Cierre Declarado',
    bg: '#E0F2FE',
    color: '#075985',
    border: '#BAE6FD',
  },
  closed_verified: {
    label: 'Verificado',
    bg: '#F1F5F9',
    color: '#334155',
    border: '#CBD5E1',
  },
  closed: {
    label: 'Cerrado',
    bg: '#F1F5F9',
    color: '#475569',
    border: '#CBD5E1',
  },
  disputed: {
    label: 'En Disputa',
    bg: '#FEE2E2',
    color: '#991B1B',
    border: '#FECACA',
  },
  pending: {
    label: 'Pendiente',
    bg: '#FEF3C7',
    color: '#92400E',
    border: '#FDE68A',
  },
};

function normalizeSearchText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function BuyerSearchCombobox({
  buyers,
  value,
  onSelect,
}: {
  buyers: BuyerProfile[];
  value: string;
  onSelect: (buyerId: string) => void;
}) {
  const selectedBuyer = useMemo(() => buyers.find((b) => b.id === value) || null, [buyers, value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(-1);

  const filteredBuyers = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return buyers;
    return buyers.filter((b) => {
      const hay = normalizeSearchText(
        `${getBuyerDisplayName(b)} ${b.role || ''} ${b.email || ''}`
      );
      return hay.includes(q);
    });
  }, [buyers, query]);

  const displayText = open
    ? query
    : selectedBuyer
      ? `${getBuyerDisplayName(selectedBuyer)} (${selectedBuyer.role || ''})`
      : '';

  return (
    <div style={{ position: 'relative', minWidth: '320px', flex: '1 1 360px', maxWidth: '520px' }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <Search
          size={13}
          style={{
            position: 'absolute',
            left: '0.6rem',
            color: THEME.colors.textSecondary,
            pointerEvents: 'none',
          }}
        />
        <input
          type="text"
          value={displayText}
          placeholder="Buscar comprador..."
          onFocus={() => {
            setQuery('');
            setOpen(true);
            setActiveIdx(-1);
          }}
          onBlur={() => {
            setTimeout(() => {
              setOpen(false);
              setQuery('');
              setActiveIdx(-1);
            }, 180);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIdx(0);
          }}
          onKeyDown={(e) => {
            if (!open) {
              if (e.key === 'ArrowDown') {
                setOpen(true);
                setActiveIdx(0);
              }
              return;
            }
            const total = filteredBuyers.length + 1;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((prev) => (prev + 1) % total);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((prev) => (prev - 1 + total) % total);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (activeIdx === 0) {
                onSelect('');
                setOpen(false);
                setQuery('');
              } else if (activeIdx > 0 && filteredBuyers[activeIdx - 1]) {
                onSelect(filteredBuyers[activeIdx - 1].id);
                setOpen(false);
                setQuery('');
              }
            } else if (e.key === 'Escape') {
              setOpen(false);
              setQuery('');
            }
          }}
          style={{
            width: '100%',
            padding: '0.38rem 1.7rem 0.38rem 1.75rem',
            borderRadius: '6px',
            border: `1px solid ${open ? THEME.colors.primary : THEME.colors.border}`,
            backgroundColor: 'white',
            fontSize: '0.78rem',
            fontWeight: selectedBuyer ? 700 : 500,
            color: THEME.colors.textMain,
            outline: 'none',
          }}
        />
        {value && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect('');
              setQuery('');
              setOpen(false);
            }}
            title="Quitar asignación"
            style={{
              position: 'absolute',
              right: '0.4rem',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: THEME.colors.textSecondary,
              padding: '2px',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            backgroundColor: 'white',
            border: `1px solid ${THEME.colors.border}`,
            borderRadius: '8px',
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
            zIndex: 50,
            maxHeight: '220px',
            overflowY: 'auto',
          }}
        >
          <div
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect('');
              setOpen(false);
              setQuery('');
            }}
            style={{
              padding: '0.45rem 0.7rem',
              fontSize: '0.76rem',
              fontWeight: 700,
              color: THEME.colors.textSecondary,
              backgroundColor: activeIdx === 0 ? '#F1F5F9' : 'white',
              borderBottom: `1px solid ${THEME.colors.border}`,
              cursor: 'pointer',
            }}
          >
            -- Sin asignar (Todos) --
          </div>
          {filteredBuyers.length === 0 ? (
            <div style={{ padding: '0.6rem 0.7rem', fontSize: '0.75rem', color: THEME.colors.textSecondary }}>
              Sin coincidencias
            </div>
          ) : (
            filteredBuyers.map((b, i) => {
              const isSelected = b.id === value;
              const isHighlighted = activeIdx === i + 1;
              return (
                <div
                  key={b.id}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(b.id);
                    setOpen(false);
                    setQuery('');
                  }}
                  style={{
                    padding: '0.45rem 0.7rem',
                    fontSize: '0.77rem',
                    cursor: 'pointer',
                    backgroundColor: isSelected
                      ? '#ECFDF5'
                      : isHighlighted
                        ? '#F8FAFC'
                        : 'white',
                    color: isSelected ? '#065F46' : THEME.colors.textMain,
                    fontWeight: isSelected ? 800 : 600,
                    borderBottom: '1px solid #F1F5F9',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <span>{getBuyerDisplayName(b)}</span>
                    {b.isProfile === false && (
                      <span style={{ fontSize: '0.64rem', fontWeight: 700, padding: '1px 6px', borderRadius: '99px', backgroundColor: '#FEF3C7', color: '#92400E' }}>
                        Sin usuario onFRU
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: THEME.colors.textSecondary, fontWeight: 500 }}>
                    {b.role}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export default function CeoProcurementCashTab() {
  const [selectedDate, setSelectedDate] = useState<string>(() => getOperationalTargetDate(ADMIN_EDIT_CUTOFF_HOUR));
  const [loading, setLoading] = useState(true);
  const [savingAssignment, setSavingAssignment] = useState<string | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [buyers, setBuyers] = useState<BuyerProfile[]>([]);
  const [sublists, setSublists] = useState<string[]>([]);
  const [assignments, setAssignments] = useState<SublistAssignmentMap>({});
  const [policy, setPolicy] = useState<CashRolloverPolicy>(DEFAULT_CASH_ROLLOVER_POLICY);

  const [budgets, setBudgets] = useState<CashBudgetRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [cashMovements, setCashMovements] = useState<EvaluableCashMovement[]>([]);
  const [receptionByPurchaseId, setReceptionByPurchaseId] = useState<Record<string, number>>({});
  const [productNameById, setProductNameById] = useState<Record<string, string>>({});
  const [providerTypeById, setProviderTypeById] = useState<Record<string, string>>({});
  const [refPriceByProduct, setRefPriceByProduct] = useState<Record<string, number>>({});
  const [weeklyMedianByKey, setWeeklyMedianByKey] = useState<Record<string, number>>({});

  const [verifyingBudgetId, setVerifyingBudgetId] = useState<string | null>(null);
  const [arqueoModalTarget, setArqueoModalTarget] = useState<{
    budgetId: string;
    buyerId: string;
    buyerName: string;
    expectedCashInHand: number;
  } | null>(null);
  const [arqueoCountedInput, setArqueoCountedInput] = useState<string>('');
  const [arqueoVarianceReason, setArqueoVarianceReason] = useState<string>('');
  const [arqueoSignatureData, setArqueoSignatureData] = useState<string | null>(null);
  const [inlineAmounts, setInlineAmounts] = useState<Record<string, string>>({});
  const [assigningInlineBuyerId, setAssigningInlineBuyerId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { endUtcIso } = getBogotaDayRangeUtcIso(selectedDate);
      const { startUtcIso: weekStartUtcIso } = getBogotaDayRangeUtcIso(addBogotaDays(selectedDate, -7));

      const [
        profilesRes,
        collabsRes,
        productsRes,
        settingsRes,
        budgetsRes,
        tasksDayRes,
        weekPurchasesRes,
        providersRes,
        costMatrixRes,
      ] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, contact_name, company_name, role, email')
          .not('role', 'in', '("b2b_client","b2c_client","client","customer")'),
        supabase
          .from('collaborators_directory_public')
          .select('id, contact_name, role, is_active')
          .eq('is_active', true),
        supabase
          .from('products')
          .select('id, name, purchase_sublist')
          .eq('is_active', true),
        supabase
          .from('app_settings')
          .select('key, value')
          .in('key', ['procurement_sublist_assignments', 'procurement_cash_rollover_policy']),
        supabase
          .from('cash_budgets')
          .select('*')
          .eq('target_date', selectedDate),
        supabase
          .from('procurement_tasks')
          .select('id')
          .eq('delivery_date', selectedDate),
        supabase
          .from('purchases')
          .select('product_id, purchase_unit, unit_price, created_at, status, voided_at')
          .gte('created_at', weekStartUtcIso)
          .lte('created_at', endUtcIso),
        supabase.from('providers').select('id, type'),
        supabase
          .from('commercial_cost_matrix')
          .select('product_id, manual_cost')
          .eq('is_active', true),
      ]);

      // 1. Todos los colaboradores de FruFresco (profiles + collaborators deduplicados), Julio/Camilo/Nelson arriba
      const rawProfiles: BuyerProfile[] = (profilesRes.data || [])
        .filter((p: any) => !['b2b_client', 'b2c_client', 'client', 'customer'].includes((p.role || '').toLowerCase()))
        .map((p: any) => ({ ...p, isProfile: true }));
      const existingNames = new Set(
        rawProfiles.map((p) => normalizeSearchText(getBuyerDisplayName(p)))
      );
      const extraCollabs: BuyerProfile[] = (collabsRes.data || [])
        .filter((c: any) => {
          const nm = normalizeSearchText(c.contact_name || '');
          return nm && !existingNames.has(nm);
        })
        .map((c: any) => ({
          id: c.id,
          contact_name: c.contact_name,
          company_name: null,
          role: c.role || 'Colaborador',
          email: null,
          isProfile: false,
        }));
      const unifiedStaff = [...rawProfiles, ...extraCollabs];
      const sortedBuyers = [...unifiedStaff].sort((a, b) => {
        const na = getBuyerDisplayName(a).toLowerCase();
        const nb = getBuyerDisplayName(b).toLowerCase();
        const ia = PRIORITY_BUYER_TOKENS.findIndex((t) => na.includes(t));
        const ib = PRIORITY_BUYER_TOKENS.findIndex((t) => nb.includes(t));
        if (ia !== -1 && ib === -1) return -1;
        if (ia === -1 && ib !== -1) return 1;
        if (ia !== -1 && ib !== -1 && ia !== ib) return ia - ib;
        return na.localeCompare(nb, 'es');
      });
      setBuyers(sortedBuyers);

      // 2. Active sublists + product names
      const sublistSet = new Set<string>();
      const prodNames: Record<string, string> = {};
      (productsRes.data || []).forEach((p: any) => {
        prodNames[p.id] = p.name;
        const sl = (p.purchase_sublist || '').trim();
        if (sl) sublistSet.add(sl);
      });
      setProductNameById(prodNames);
      setSublists(Array.from(sublistSet).sort((a, b) => a.localeCompare(b, 'es')));

      // 3. Settings
      const settingsMap: Record<string, unknown> = {};
      (settingsRes.data || []).forEach((s: any) => {
        settingsMap[s.key] = s.value;
      });
      setAssignments(
        parseAppSettingJson<SublistAssignmentMap>(
          settingsMap['procurement_sublist_assignments'],
          {}
        )
      );
      setPolicy(
        parseAppSettingJson<CashRolloverPolicy>(
          settingsMap['procurement_cash_rollover_policy'],
          DEFAULT_CASH_ROLLOVER_POLICY
        )
      );

      // 4. Budgets & Purchases cruzados por turno operativo (procurement_tasks.delivery_date o budget_id)
      const dayBudgets = (budgetsRes.data || []) as CashBudgetRow[];
      setBudgets(dayBudgets);
      const dayBudgetIds = dayBudgets.map((b) => b.id).filter(Boolean) as string[];
      const dayTaskIds = (tasksDayRes.data || []).map((t: any) => t.id).filter(Boolean) as string[];
      const purchaseCols =
        'id, product_id, purchase_unit, status, provider_id, quantity, unit_price, total_cost, payment_method, notes, budget_id, created_at, voided_at';

      let loadedPurchases: PurchaseRow[] = [];
      if (dayTaskIds.length > 0 || dayBudgetIds.length > 0) {
        let q = supabase
          .from('purchases')
          .select(purchaseCols)
          .is('voided_at', null);
        if (dayTaskIds.length > 0 && dayBudgetIds.length > 0) {
          q = q.or(`task_id.in.(${dayTaskIds.join(',')}),budget_id.in.(${dayBudgetIds.join(',')})`);
        } else if (dayTaskIds.length > 0) {
          q = q.in('task_id', dayTaskIds);
        } else {
          q = q.in('budget_id', dayBudgetIds);
        }
        const purchasesRes = await q;
        if (purchasesRes.error) {
          const fallbackCols = 'id, product_id, provider_id, quantity, unit_price, total_cost, payment_method, notes, budget_id, created_at';
          let fq = supabase.from('purchases').select(fallbackCols);
          if (dayTaskIds.length > 0 && dayBudgetIds.length > 0) {
            fq = fq.or(`task_id.in.(${dayTaskIds.join(',')}),budget_id.in.(${dayBudgetIds.join(',')})`);
          } else if (dayTaskIds.length > 0) {
            fq = fq.in('task_id', dayTaskIds);
          } else {
            fq = fq.in('budget_id', dayBudgetIds);
          }
          const fallbackPurchases = await fq;
          loadedPurchases = (fallbackPurchases.data || []) as PurchaseRow[];
        } else {
          loadedPurchases = (purchasesRes.data || []) as PurchaseRow[];
        }
      }
      setPurchases(loadedPurchases);

      // 4a. Gastos operativos & recuperaciones CoQ (cash_movements) del día o cajas activas
      const { startUtcIso: dayStartIso, endUtcIso: dayEndIso } = getBogotaDayRangeUtcIso(selectedDate);
      const movRes = await supabase
        .from('cash_movements')
        .select('id, type, category, amount, payment_method, budget_id, audit_status')
        .gte('created_at', dayStartIso)
        .lte('created_at', dayEndIso);
      setCashMovements((movRes.data as EvaluableCashMovement[]) || []);

      // 4b. Recepciones en báscula (inventory_movements) para detectar desfases de cantidad
      const liveIds = filterLivePurchases(loadedPurchases).map((p) => p.id);
      if (liveIds.length > 0) {
        const { data: recRows } = await supabase
          .from('inventory_movements')
          .select('reference_id, quantity')
          .in('reference_id', liveIds)
          .eq('reference_type', 'purchase_reception');
        const recMap: Record<string, number> = {};
        (recRows || []).forEach((mv: any) => {
          if (mv.reference_id) {
            recMap[mv.reference_id] = (recMap[mv.reference_id] || 0) + (Number(mv.quantity) || 0);
          }
        });
        setReceptionByPurchaseId(recMap);
      } else {
        setReceptionByPurchaseId({});
      }

      // 5. Providers & Ref prices
      const provMap: Record<string, string> = {};
      (providersRes.data || []).forEach((pr: any) => {
        if (pr.id && pr.type) provMap[pr.id] = pr.type;
      });
      setProviderTypeById(provMap);

      const refMap: Record<string, number> = {};
      (costMatrixRes.data || []).forEach((cm: any) => {
        if (cm.product_id && Number(cm.manual_cost) > 0) {
          refMap[cm.product_id] = Number(cm.manual_cost);
        }
      });
      setRefPriceByProduct(refMap);
      setWeeklyMedianByKey(computeWeeklyMedianPriceByProduct((weekPurchasesRes.data || []) as any[]));
    } catch (err) {
      console.error('Error cargando CeoProcurementCashTab:', err);
      reportErrorToBlackBox({
        source: 'client',
        severity: 'error',
        module: 'ceo-procurement-cash-tab',
        error: err,
      });
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const showTempFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 3000);
  };

  const handleAssignSublist = async (sublistName: string, buyerId: string) => {
    const selectedBuyer = buyers.find((b) => b.id === buyerId);
    const canonicalProfileId = selectedBuyer?.isProfile !== false ? (buyerId || null) : null;
    const nextMap: SublistAssignmentMap = {
      ...assignments,
      [sublistName]: {
        buyer_id: canonicalProfileId,
        buyer_name: selectedBuyer ? getBuyerDisplayName(selectedBuyer) : 'Sin asignar',
      },
    };
    setAssignments(nextMap);
    setSavingAssignment(sublistName);
    try {
      const { error } = await supabase.from('app_settings').upsert(
        {
          key: 'procurement_sublist_assignments',
          value: JSON.stringify(nextMap),
        },
        { onConflict: 'key' }
      );
      if (error) throw error;
      showTempFeedback(`Sublista "${sublistName}" asignada.`);
    } catch (err: any) {
      reportErrorToBlackBox({
        source: 'client',
        severity: 'error',
        module: 'ceo-procurement-assign-sublist',
        error: err,
      });
      showTempFeedback('Error guardando asignación: ' + (err?.message || err));
    } finally {
      setSavingAssignment(null);
    }
  };

  const handleSavePolicy = async () => {
    setSavingPolicy(true);
    try {
      const cleanPolicy: CashRolloverPolicy = {
        max_consecutive_days: 0,
        max_rollover_amount: 0,
        price_alert_threshold_pct: Math.max(1, Number(policy.price_alert_threshold_pct) || 15),
      };
      setPolicy(cleanPolicy);
      const { error } = await supabase.from('app_settings').upsert(
        {
          key: 'procurement_cash_rollover_policy',
          value: JSON.stringify(cleanPolicy),
        },
        { onConflict: 'key' }
      );
      if (error) throw error;
      showTempFeedback('Umbral de sobreprecio actualizado.');
    } catch (err: any) {
      showTempFeedback('Error guardando política: ' + (err?.message || err));
    } finally {
      setSavingPolicy(false);
    }
  };

  // Compradores elegibles para recibir efectivo: únicamente quienes tienen >= 1 sublista asignada
  const eligibleBuyersForCash = useMemo(() => {
    const byBuyer = new Map<string, { buyerId: string; buyerName: string; sublists: string[]; isProfile: boolean }>();
    Object.entries(assignments).forEach(([sublist, entry]) => {
      if (!entry?.buyer_id) return;
      const bid = String(entry.buyer_id);
      const staff = buyers.find((b) => b.id === bid);
      const isProfile = staff ? staff.isProfile !== false : true;
      const existing = byBuyer.get(bid);
      if (existing) {
        if (!existing.sublists.includes(sublist)) existing.sublists.push(sublist);
      } else {
        byBuyer.set(bid, {
          buyerId: bid,
          buyerName: entry.buyer_name || (staff ? getBuyerDisplayName(staff) : 'Comprador'),
          sublists: [sublist],
          isProfile,
        });
      }
    });
    return Array.from(byBuyer.values()).sort((a, b) => a.buyerName.localeCompare(b.buyerName, 'es'));
  }, [assignments, buyers]);

  const handleInlineAssignCash = async (buyer: { buyerId: string; buyerName: string; isProfile: boolean }) => {
    if (!buyer.isProfile) {
      showTempFeedback(`${buyer.buyerName} no tiene perfil de usuario en profiles.id; no se puede asignar caja hasta crearle acceso.`);
      return;
    }
    const raw = inlineAmounts[buyer.buyerId] || '';
    const cleanAmount = Number(String(raw).replace(/[^\d]/g, ''));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      showTempFeedback(`Ingresa un monto en COP mayor a $0 para ${buyer.buyerName}.`);
      return;
    }
    setAssigningInlineBuyerId(buyer.buyerId);
    try {
      const { error } = await supabase.from('cash_budgets').insert({
        buyer_id: buyer.buyerId,
        buyer_name: buyer.buyerName,
        target_date: selectedDate,
        amount: cleanAmount,
        rollover_in_amount: 0,
        rollover_streak_days: 0,
        status: 'pending_acceptance',
        notes: null,
      });
      if (error) throw error;
      setInlineAmounts((prev) => ({ ...prev, [buyer.buyerId]: '' }));
      showTempFeedback(`Caja de ${formatMoney(cleanAmount)} asignada a ${buyer.buyerName} (${selectedDate}, pendiente aceptar turno).`);
      await loadData();
    } catch (err: any) {
      reportErrorToBlackBox({
        source: 'client',
        severity: 'error',
        module: 'ceo-procurement-assign-cash',
        error: err,
      });
      showTempFeedback('Error asignando efectivo: ' + (err?.message || err));
    } finally {
      setAssigningInlineBuyerId(null);
    }
  };

  const openArqueoModal = (
    budgetId: string,
    buyerId: string,
    buyerName: string,
    expectedCashInHand: number,
    declaredReturnTotal: number
  ) => {
    const initialCount = declaredReturnTotal > 0 ? declaredReturnTotal : Math.max(0, expectedCashInHand);
    setArqueoCountedInput(String(Math.round(initialCount)));
    setArqueoVarianceReason('');
    setArqueoSignatureData(null);
    setArqueoModalTarget({ budgetId, buyerId, buyerName, expectedCashInHand });
  };

  const handleConfirmArqueoModal = async () => {
    if (!arqueoModalTarget) return;
    const verifiedAmount = Number(arqueoCountedInput) || 0;
    const variance = verifiedAmount - arqueoModalTarget.expectedCashInHand;
    if (Math.abs(variance) > 0.009 && !arqueoVarianceReason.trim()) {
      showTempFeedback('Debes ingresar el motivo de la diferencia en el arqueo.');
      return;
    }

    setVerifyingBudgetId(arqueoModalTarget.budgetId);
    try {
      let closingSigUrl = '';
      if (arqueoSignatureData) {
        try {
          const res = await fetch(arqueoSignatureData);
          const blob = await res.blob();
          const path = `arqueo-signatures/${selectedDate}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
          const { error: upErr } = await supabase.storage.from('vouchers').upload(path, blob, {
            contentType: 'image/png',
            upsert: false,
          });
          if (!upErr) {
            const { data: pub } = supabase.storage.from('vouchers').getPublicUrl(path);
            closingSigUrl = pub?.publicUrl || arqueoSignatureData;
          } else {
            closingSigUrl = arqueoSignatureData;
          }
        } catch {
          closingSigUrl = arqueoSignatureData;
        }
      }

      const { data, error } = await supabase.rpc('close_cash_budgets_arqueo', {
        p_buyer_id: arqueoModalTarget.buyerId,
        p_target_date: selectedDate,
        p_verified_return_amount: verifiedAmount,
        p_variance_amount: variance,
        p_variance_reason: arqueoVarianceReason.trim(),
        p_closing_signature_url: closingSigUrl,
      });
      if (error) throw error;
      const arqNum = (data as any)?.arqueo_voucher_number || 'ARQ';
      setArqueoModalTarget(null);
      showTempFeedback(`Cierre de caja verificado y sellado (${arqNum}).`);
      await loadData();
    } catch (err: any) {
      showTempFeedback('Error verificando cierre: ' + (err?.message || err));
    } finally {
      setVerifyingBudgetId(null);
    }
  };

  // Agrupar tablero en vivo por comprador
  const buyerLedgerCards = useMemo(() => {
    const livePurchases = filterLivePurchases(purchases);
    const ledgerByBuyer = new Map<
      string,
      {
        buyerId: string;
        buyerName: string;
        rolloverIn: number;
        delivered: number;
        pendingAcceptance: number;
        cashSpent: number;
        creditSpent: number;
        statuses: string[];
        purchases: PurchaseRow[];
        disputeNotes: string[];
        pendingCloseBudgetIds: string[];
        declaredReturnTotal: number;
      }
    >();

    const ensureEntry = (id: string, name: string) => {
      if (!ledgerByBuyer.has(id)) {
        ledgerByBuyer.set(id, {
          buyerId: id,
          buyerName: name,
          rolloverIn: 0,
          delivered: 0,
          pendingAcceptance: 0,
          cashSpent: 0,
          creditSpent: 0,
          statuses: [],
          purchases: [],
          disputeNotes: [],
          pendingCloseBudgetIds: [],
          declaredReturnTotal: 0,
        });
      }
      return ledgerByBuyer.get(id)!;
    };

    budgets.forEach((b) => {
      const meta = parseNotesMeta(b.notes);
      const rawName = b.buyer_name || meta.buyer_name || '';
      const id = b.buyer_id || meta.buyer_id || (rawName ? `name:${rawName.toLowerCase().trim()}` : 'general');
      const name =
        rawName ||
        (id === 'general' ? 'Bolsa General Plaza' : 'Comprador');
      const entry = ensureEntry(id, name);
      const isCountable =
        isActiveCashBudgetStatus(b.status) ||
        b.status === 'closed' ||
        b.status === 'closed_verified' ||
        b.status === 'pending_close';
      if (isCountable) {
        entry.rolloverIn += Number(b.rollover_in_amount) || 0;
        entry.delivered += Number(b.amount) || 0;
      } else if (b.status === 'pending_acceptance') {
        entry.pendingAcceptance += (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0);
      }
      entry.statuses.push(b.status);
      if (b.dispute_note) entry.disputeNotes.push(b.dispute_note);
      if (b.status === 'pending_close' && b.id) entry.pendingCloseBudgetIds.push(b.id);
      if (b.declared_return_amount != null) entry.declaredReturnTotal += Number(b.declared_return_amount) || 0;
    });

    livePurchases.forEach((p) => {
      const meta = parseNotesMeta(p.notes);
      const id = meta.buyer_id || 'general';
      const name = meta.buyer_name || (id === 'general' ? 'Compras Sin Asignar' : 'Comprador');
      const entry = ensureEntry(id, name);
      const cost = Number(p.total_cost) || 0;
      if ((p.payment_method || 'cash') === 'credit') {
        entry.creditSpent += cost;
      } else {
        entry.cashSpent += cost;
      }
      entry.purchases.push(p);
    });

    return Array.from(ledgerByBuyer.values()).map((entry) => {
      const buyerBudgetIds = new Set(
        budgets
          .filter((b) => {
            const meta = parseNotesMeta(b.notes);
            const rawName = b.buyer_name || meta.buyer_name || '';
            const id = b.buyer_id || meta.buyer_id || (rawName ? `name:${rawName.toLowerCase().trim()}` : 'general');
            return id === entry.buyerId;
          })
          .map((b) => b.id)
          .filter(Boolean) as string[]
      );
      const buyerMovements = cashMovements.filter(
        (m) => m.budget_id && buyerBudgetIds.has(m.budget_id)
      );
      const movSummary = summarizeCashMovementsForBalance(buyerMovements);
      const balance = evaluateCashBalance({
        rolloverIn: entry.rolloverIn,
        delivered: entry.delivered,
        cashSpent: entry.cashSpent,
        creditSpent: entry.creditSpent,
        cashExpenses: movSummary.cashExpenses,
        coqRecoveries: movSummary.coqRecoveries,
      });
      const receptionByProduct: Record<string, number> = {};
      entry.purchases.forEach((p) => {
        const recQty = receptionByPurchaseId[p.id] || 0;
        if (recQty > 0) {
          receptionByProduct[p.product_id] = (receptionByProduct[p.product_id] || 0) + recQty;
        }
      });
      const anomalies = detectPurchaseAnomalies({
        purchases: entry.purchases.map((p) => ({
          ...p,
          product_name: productNameById[p.product_id] || 'Producto',
        })),
        receptionByProduct,
        referencePriceByProduct: refPriceByProduct,
        weeklyMedianByProductUnit: weeklyMedianByKey,
        providerTypeById,
        priceAlertPct: policy.price_alert_threshold_pct,
      });
      const statusPriority = [
        'disputed',
        'pending_close',
        'accepted',
        'authorized',
        'pending_acceptance',
        'closed',
        'closed_verified',
      ];
      const primaryStatus =
        statusPriority.find((st) => entry.statuses.includes(st)) || entry.statuses[0] || 'pending';
      return { ...entry, balance, anomalies, primaryStatus };
    });
  }, [budgets, purchases, cashMovements, receptionByPurchaseId, productNameById, refPriceByProduct, weeklyMedianByKey, providerTypeById, policy]);

  const allAnomalies: Array<PurchaseAnomaly & { buyerName: string }> = useMemo(() => {
    const out: Array<PurchaseAnomaly & { buyerName: string }> = [];
    buyerLedgerCards.forEach((c) => {
      c.anomalies.forEach((a) => out.push({ ...a, buyerName: c.buyerName }));
    });
    return out;
  }, [buyerLedgerCards]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Header Barra CEO */}
      <div
        style={{
          backgroundColor: THEME.colors.surface,
          border: `1px solid ${THEME.colors.border}`,
          borderRadius: THEME.radius.md,
          padding: '1rem 1.25rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              backgroundColor: '#ECFDF5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: THEME.colors.primary,
            }}
          >
            <Wallet size={20} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: THEME.colors.textMain }}>
              Gobernanza CEO: Sublistas Persistentes & Caja Partida Doble
            </h2>
            <p style={{ margin: '2px 0 0 0', fontSize: '0.76rem', color: THEME.colors.textSecondary }}>
              Asigna sublistas y carga el efectivo diario sin arrastre; audita compras, devoluciones y sobreprecios al centavo.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            style={{
              padding: '0.45rem 0.7rem',
              borderRadius: '8px',
              border: `1px solid ${THEME.colors.border}`,
              fontSize: '0.82rem',
              fontWeight: 700,
              color: THEME.colors.textMain,
              backgroundColor: THEME.colors.background,
            }}
          />
          <button
            type="button"
            onClick={loadData}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.45rem 0.8rem',
              borderRadius: '8px',
              border: `1px solid ${THEME.colors.border}`,
              backgroundColor: 'white',
              color: THEME.colors.textMain,
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} /> Actualizar
          </button>
          <Link
            href={`/admin/procurement/equivalents-print?mode=cash-delivery&date=${selectedDate}`}
            target="_blank"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.45rem 0.8rem',
              borderRadius: '8px',
              border: `1px solid ${THEME.colors.border}`,
              backgroundColor: '#ECFDF5',
              color: '#065F46',
              fontSize: '0.78rem',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Printer size={14} /> Actas CAJ
          </Link>
          <Link
            href={`/admin/procurement/equivalents-print?mode=cash-arqueo&date=${selectedDate}`}
            target="_blank"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '0.45rem 0.8rem',
              borderRadius: '8px',
              border: `1px solid ${THEME.colors.border}`,
              backgroundColor: '#EFF6FF',
              color: '#1D4ED8',
              fontSize: '0.78rem',
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Printer size={14} /> Arqueos ARQ
          </Link>
        </div>
      </div>

      {feedbackMsg && (
        <div
          style={{
            padding: '0.65rem 1rem',
            borderRadius: '8px',
            backgroundColor: '#ECFDF5',
            border: '1px solid #A7F3D0',
            color: '#065F46',
            fontSize: '0.82rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <CheckCircle2 size={16} /> {feedbackMsg}
        </div>
      )}

      {loading ? (
        <div style={{ padding: '3rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
          <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 0.5rem auto', color: THEME.colors.primary }} />
          Cargando tablero de compras y caja...
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1.25rem' }}>
          {/* Bloque 1: Matriz Persistente de Sublistas */}
          <div
            style={{
              backgroundColor: THEME.colors.surface,
              border: `1px solid ${THEME.colors.border}`,
              borderRadius: THEME.radius.md,
              padding: '1.1rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
              <Users size={17} color={THEME.colors.primary} />
              <h3 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 800, color: THEME.colors.textMain }}>
                Asignación Persistente de Sublistas
              </h3>
            </div>
            <p style={{ margin: '0 0 0.85rem 0', fontSize: '0.75rem', color: THEME.colors.textSecondary }}>
              Permanece activa día tras día hasta que hagas un nuevo cambio. Los productos se agrupan desde el Maestro de Productos.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {sublists.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary, padding: '1rem 0' }}>
                  No hay sublistas activas configuradas en productos.
                </div>
              ) : (
                sublists.map((sl) => {
                  const currentBuyerId = assignments[sl]?.buyer_id || '';
                  return (
                    <div
                      key={sl}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '0.65rem',
                        padding: '0.55rem 0.75rem',
                        borderRadius: '8px',
                        border: `1px solid ${THEME.colors.border}`,
                        backgroundColor: THEME.colors.background,
                      }}
                    >
                      <span style={{ fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, minWidth: '150px' }}>
                        {sl}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 340px', justifyContent: 'flex-end' }}>
                        {savingAssignment === sl && <Loader2 size={13} className="animate-spin" color={THEME.colors.primary} />}
                        <BuyerSearchCombobox
                          buyers={buyers}
                          value={currentBuyerId}
                          onSelect={(buyerId) => handleAssignSublist(sl, buyerId)}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Bloque 2: Política Editable de Arrastre y Antifraude */}
          <div
            style={{
              backgroundColor: THEME.colors.surface,
              border: `1px solid ${THEME.colors.border}`,
              borderRadius: THEME.radius.md,
              padding: '1.1rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                <Sliders size={17} color={THEME.colors.primary} />
                <h3 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 800, color: THEME.colors.textMain }}>
                  Alertas de Sobreprecio & Caja Diaria
                </h3>
              </div>
              <p style={{ margin: '0 0 1rem 0', fontSize: '0.75rem', color: THEME.colors.textSecondary }}>
                Operación cero-arrastre: todo sobrante se devuelve al cierre. Configura el umbral vs mediana de los últimos 7 días.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: THEME.colors.textMain, marginBottom: '4px' }}>
                    Umbral alerta sobreprecio vs mediana 7d (%)
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '0.5rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={policy.price_alert_threshold_pct}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                        const parsed = Number(cleaned);
                        setPolicy((prev) => ({
                          ...prev,
                          price_alert_threshold_pct: Number.isFinite(parsed) && parsed > 0 ? Math.min(100, parsed) : 15,
                        }));
                      }}
                      style={{
                        width: '100%',
                        padding: '0.5rem 0.7rem',
                        borderRadius: '8px',
                        border: `1px solid ${THEME.colors.border}`,
                        fontSize: '0.85rem',
                        fontWeight: 700,
                      }}
                    />
                    <button
                      type="button"
                      disabled={savingPolicy}
                      onClick={handleSavePolicy}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '0.52rem 0.9rem',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: THEME.colors.primary,
                        color: 'white',
                        fontSize: '0.78rem',
                        fontWeight: 800,
                        cursor: savingPolicy ? 'not-allowed' : 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {savingPolicy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                      Guardar Umbral
                    </button>
                  </div>
                </div>

                <div style={{ padding: '0.75rem 0.85rem', borderRadius: '8px', backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}` }}>
                  <div style={{ fontSize: '0.74rem', fontWeight: 800, color: THEME.colors.textMain, marginBottom: '0.5rem' }}>
                    Asignar Efectivo Diario ({selectedDate}) · Compradores habilitados ({eligibleBuyersForCash.length})
                  </div>
                  {eligibleBuyersForCash.length === 0 ? (
                    <div style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>
                      Asigna al menos una sublista en el panel izquierdo para habilitar compradores.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                      {eligibleBuyersForCash.map((eb) => {
                        const rawVal = inlineAmounts[eb.buyerId] || '';
                        const isBusy = assigningInlineBuyerId === eb.buyerId;
                        return (
                          <div
                            key={eb.buyerId}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(0, 1fr) 145px auto',
                              alignItems: 'center',
                              gap: '0.5rem',
                              padding: '0.45rem 0.55rem',
                              borderRadius: '8px',
                              backgroundColor: 'white',
                              border: `1px solid ${THEME.colors.border}`,
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: '0.74rem', color: eb.isProfile ? THEME.colors.textMain : '#B91C1C', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {eb.buyerName}
                              </div>
                              <div style={{ fontSize: '0.67rem', color: eb.isProfile ? THEME.colors.textSecondary : '#B91C1C', fontWeight: 600 }}>
                                {eb.sublists.length} listas{!eb.isProfile ? ' · Sin perfil de usuario' : ''}
                              </div>
                            </div>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`Asignar efectivo para ${eb.buyerName}`}
                              disabled={!eb.isProfile || isBusy}
                              placeholder="$ 0"
                              value={formatCopInput(rawVal)}
                              onChange={(e) => {
                                const digits = e.target.value.replace(/[^\d]/g, '');
                                setInlineAmounts((prev) => ({ ...prev, [eb.buyerId]: digits }));
                              }}
                              style={{
                                width: '100%',
                                padding: '0.4rem 0.55rem',
                                borderRadius: '6px',
                                border: `1px solid ${THEME.colors.border}`,
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                textAlign: 'right',
                              }}
                            />
                            <button
                              type="button"
                              disabled={!eb.isProfile || isBusy}
                              onClick={() => handleInlineAssignCash(eb)}
                              style={{
                                padding: '0.42rem 0.7rem',
                                borderRadius: '6px',
                                border: 'none',
                                backgroundColor: eb.isProfile ? THEME.colors.primary : '#CBD5E1',
                                color: 'white',
                                fontSize: '0.73rem',
                                fontWeight: 800,
                                cursor: !eb.isProfile || isBusy ? 'not-allowed' : 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {isBusy ? '...' : 'Asignar'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bloque 3: Tablero en Vivo Partida Doble por Comprador */}
      {!loading && (
        <div
          style={{
            backgroundColor: THEME.colors.surface,
            border: `1px solid ${THEME.colors.border}`,
            borderRadius: THEME.radius.md,
            padding: '1.1rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Banknote size={18} color={THEME.colors.primary} />
              <h3 style={{ margin: 0, fontSize: '0.96rem', fontWeight: 800, color: THEME.colors.textMain }}>
                Partida Doble en Vivo por Comprador ({selectedDate})
              </h3>
            </div>
            <span style={{ fontSize: '0.74rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>
              Fórmula: Entregado Hoy − Gastado Efectivo = Saldo en Mano (a devolver)
            </span>
          </div>

          {buyerLedgerCards.length === 0 ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: THEME.colors.textSecondary, fontSize: '0.84rem' }}>
              Sin presupuestos ni compras registradas para {selectedDate}.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '0.9rem' }}>
              {buyerLedgerCards.map((card) => {
                const badge = STATUS_BADGE_MAP[card.primaryStatus] || STATUS_BADGE_MAP.pending;
                return (
                  <div
                    key={card.buyerId}
                    style={{
                      border: `1px solid ${THEME.colors.border}`,
                      borderRadius: '10px',
                      padding: '0.9rem',
                      backgroundColor: THEME.colors.background,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.55rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.9rem', fontWeight: 800, color: THEME.colors.textMain }}>
                        {card.buyerName}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {card.pendingAcceptance > 0 && (
                          <span
                            style={{
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '99px',
                              backgroundColor: '#FEF3C7',
                              color: '#B45309',
                              border: '1px solid #FDE68A',
                            }}
                          >
                            Por aceptar: {formatMoney(card.pendingAcceptance)}
                          </span>
                        )}
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '99px',
                            backgroundColor: badge.bg,
                            color: badge.color,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    {card.balance.expectedCashInHand <= 0 && (card.delivered > 0 || card.cashSpent > 0) && (
                      <div
                        style={{
                          padding: '0.38rem 0.6rem',
                          borderRadius: '8px',
                          backgroundColor: '#FEF2F2',
                          border: '1px solid #FECACA',
                          color: '#B91C1C',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <AlertTriangle size={13} />
                        {card.balance.expectedCashInHand < 0
                          ? 'Sobregiro de caja — Asignar refuerzo'
                          : 'Saldo agotado — Asignar refuerzo'}
                      </div>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', fontSize: '0.76rem' }}>
                      <div style={{ color: THEME.colors.textSecondary }}>
                        Entregado hoy:
                        <div style={{ fontWeight: 800, color: THEME.colors.textMain }}>{formatMoney(card.delivered)}</div>
                      </div>
                      <div style={{ color: THEME.colors.textSecondary }}>
                        Gastado efectivo:
                        <div style={{ fontWeight: 800, color: '#DC2626' }}>-{formatMoney(card.cashSpent)}</div>
                      </div>
                      <div style={{ color: THEME.colors.textSecondary }}>
                        Saldo en mano:
                        <div
                          style={{
                            fontWeight: 900,
                            color: card.balance.expectedCashInHand < 0 ? '#DC2626' : '#059669',
                          }}
                        >
                          {formatMoney(card.balance.expectedCashInHand)}
                        </div>
                      </div>
                      <div style={{ color: THEME.colors.textSecondary }}>
                        Devolución declarada:
                        <div style={{ fontWeight: 800, color: THEME.colors.textMain }}>
                          {card.declaredReturnTotal > 0 ? formatMoney(card.declaredReturnTotal) : '—'}
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        borderTop: `1px solid ${THEME.colors.border}`,
                        paddingTop: '0.45rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.75rem',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0369A1', fontWeight: 700 }}>
                        <CreditCard size={13} /> Créditos (CxP): {formatMoney(card.balance.creditTotal)}
                      </span>
                      <span style={{ color: THEME.colors.textSecondary, fontWeight: 600 }}>
                        {card.purchases.length} compras
                      </span>
                    </div>

                    {card.pendingCloseBudgetIds.length > 0 && (
                      <button
                        type="button"
                        disabled={verifyingBudgetId === card.pendingCloseBudgetIds[0]}
                        onClick={() =>
                          openArqueoModal(
                            card.pendingCloseBudgetIds[0],
                            card.buyerId,
                            card.buyerName,
                            card.balance.expectedCashInHand,
                            card.declaredReturnTotal
                          )
                        }
                        style={{
                          padding: '0.45rem 0.7rem',
                          borderRadius: '8px',
                          border: 'none',
                          backgroundColor: '#059669',
                          color: 'white',
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {verifyingBudgetId === card.pendingCloseBudgetIds[0]
                          ? 'Verificando...'
                          : 'Verificar Cierre y Sellar (ARQ)'}
                      </button>
                    )}

                    {card.disputeNotes.length > 0 && (
                      <div
                        style={{
                          padding: '0.45rem 0.6rem',
                          borderRadius: '6px',
                          backgroundColor: '#FEE2E2',
                          color: '#991B1B',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                        }}
                      >
                        Disputa: {card.disputeNotes.join(' | ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Alertas Antifraude */}
          {allAnomalies.length > 0 && (
            <div
              style={{
                marginTop: '1rem',
                padding: '0.85rem 1rem',
                borderRadius: '10px',
                backgroundColor: '#FEF2F2',
                border: '1px solid #FECACA',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#991B1B', fontWeight: 800, fontSize: '0.82rem', marginBottom: '0.5rem' }}>
                <ShieldAlert size={16} /> Alertas Antifraude Detectadas ({allAnomalies.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {allAnomalies.slice(0, 12).map((a, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontSize: '0.75rem',
                      color: a.severity === 'red' ? '#991B1B' : '#92400E',
                      fontWeight: 600,
                    }}
                  >
                    <AlertTriangle size={13} />
                    <span>
                      <strong>{a.buyerName}</strong> · {a.productName || 'Producto'}: {a.message}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {arqueoModalTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.7)',
            zIndex: 1100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'white',
              borderRadius: '14px',
              maxWidth: '460px',
              width: '100%',
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.8rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 900 }}>
                Arqueo Físico y Cierre (ARQ)
              </h3>
              <button
                type="button"
                onClick={() => setArqueoModalTarget(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
              Comprador: <strong>{arqueoModalTarget.buyerName}</strong> · Saldo esperado:{' '}
              <strong>{formatMoney(arqueoModalTarget.expectedCashInHand)}</strong>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Efectivo físico contado (COP) *
              </label>
              <input
                type="number"
                value={arqueoCountedInput}
                onChange={(e) => setArqueoCountedInput(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.7rem',
                  borderRadius: '8px',
                  border: `1px solid ${THEME.colors.border}`,
                  fontWeight: 800,
                }}
              />
            </div>
            {Math.abs((Number(arqueoCountedInput) || 0) - arqueoModalTarget.expectedCashInHand) > 0.009 && (
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#DC2626', marginBottom: '0.25rem' }}>
                  Diferencia:{' '}
                  {formatMoney((Number(arqueoCountedInput) || 0) - arqueoModalTarget.expectedCashInHand)}
                </div>
                <input
                  type="text"
                  placeholder="Motivo obligatorio de la diferencia *"
                  value={arqueoVarianceReason}
                  onChange={(e) => setArqueoVarianceReason(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.5rem 0.7rem',
                    borderRadius: '8px',
                    border: '1px solid #F59E0B',
                    fontSize: '0.82rem',
                  }}
                />
              </div>
            )}
            <VendorSignaturePad
              value={arqueoSignatureData}
              onChange={setArqueoSignatureData}
              defaultOpen={true}
              capturedLabel="Firma de arqueo capturada (cambiar)"
              emptyButtonLabel="Firmar Arqueo ARQ"
              modalTitle="Firma de Verificación de Arqueo"
              placeholderLabel="Firma Tesorería / Comprador aquí"
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => setArqueoModalTarget(null)}
                style={{
                  padding: '0.5rem 0.9rem',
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
                disabled={verifyingBudgetId === arqueoModalTarget.budgetId}
                onClick={handleConfirmArqueoModal}
                style={{
                  padding: '0.5rem 1rem',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#059669',
                  color: 'white',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {verifyingBudgetId === arqueoModalTarget.budgetId ? 'Sellando...' : 'Sellar Arqueo (ARQ)'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
