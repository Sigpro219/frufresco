"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import OpsAndonStrip from '@/components/ops/OpsAndonStrip';
import { useOpsAndonAlerts } from '@/hooks/useOpsAndonAlerts';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { useAuth } from "../../../lib/authContext";
import { isAbortError } from "@/lib/errorUtils";
import { reportErrorToBlackBox } from "@/lib/telemetry/gembaBlackBox";
import { REVERSE_CATEGORY_MAP, DEFAULT_CUTOFF_HOUR, LAUNCHED_OPERATIONAL_STATUSES, PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { getStructuredSpecKey } from '@/lib/orderUtils';
import { getCanonicalProcurementSpec, normalizeDemandToKg, calculateProcurementNetting, type NettingOrderItem } from '@/lib/procurement/procurementNettingEngine';
import {
  fetchNicknamesMap,
  lookupNicknameException,
  resolveEffectiveSelectedOptions,
} from '@/lib/procurement/nicknameOptions';
import { formatBogotaDate, getBogotaDateString, parseBogotaDate, addBogotaDays, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { resolveInitialInventory } from '@/lib/inventory/resolveInitialInventory';
import {
  buildHierarchicalPurchaseRows,
  type CatalogFamilyMember,
  type HierarchicalPurchaseRow
} from '@/lib/procurement/buildHierarchicalPurchaseRows';
import {
  buildBuyerCardGroups,
  isChildCoveredByFamily,
  type BuyerCardGroup as PureBuyerCardGroup,
} from '@/lib/procurement/buyerCardGroups';
import {
  computeBuyerRouteRanks,
  sortBuyerGroups,
  type BuyerRouteHistoryRow,
  type BuyerGroupSortMode,
  type BuyerSortMode,
} from '@/lib/procurement/buyerRouteLearning';
import OpsMobileHudBar from '@/components/ops/OpsMobileHudBar';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import { estimatePurchaseWeightKg } from '@/lib/ops/recogidaWaveEngine';
import { buildDispatchUpdateOnPurchaseVoid } from '@/lib/ops/recogidaHelpers';
import OpsMenuSheet from '@/components/ops/OpsMenuSheet';
import TodayPurchasesSheet from '@/components/ops/TodayPurchasesSheet';
import CancelPurchaseSheet, { type CancellablePurchase, type CancelPurchaseResolution } from '@/components/ops/CancelPurchaseSheet';
import { captureBodegaGpsSampleSilent, resolveBodegaAndPuesto } from '@/lib/ops/recogidaWaveEngine';
import ProcurementAccountingVoucherPrint, { type VoucherPurchaseRow } from '@/components/ops/ProcurementAccountingVoucherPrint';
import VendorSignaturePad from '@/components/ops/VendorSignaturePad';
import {
  isActiveCashBudgetStatus,
  filterLivePurchases,
  buildWeeklyMedianKey,
  computeWeeklyMedianPriceByProduct,
  summarizeCashMovementsForBalance,
  DEFAULT_CASH_ROLLOVER_POLICY,
  parseAppSettingJson,
  type CashRolloverPolicy,
  type SublistAssignmentMap,
  type EvaluableCashMovement,
} from '@/lib/procurement/doubleEntryCashEngine';
import { 
  BookOpen, 
  List, 
  RefreshCw, 
  Search, 
  AlertCircle, 
  AlertTriangle, 
  Info, 
  ShoppingCart,
  User,
  Clock,
  Coins,
  Sparkles,
  Flag,
  Zap,
  X,
  Check,
  CheckCircle2,
  Truck,
  Ban,
  CreditCard,
  Banknote,
  ArrowUp,
  ArrowUpDown,
  MapPin,
  Printer,
  Home,
  Receipt,
  Calculator,
  RotateCcw
} from 'lucide-react';

interface ProcurementTask {
  id: string;
  product_name: string;
  total_requested: number;
  total_purchased: number;
  unit: string;
  status: "pending" | "partial" | "completed";
  category: string;
  product_id: string;
  accounting_id?: number | string | null;
  variant_label?: string;
  delivery_date?: string;
  original_product_id?: string;
  created_at?: string;
  parent_id?: string;
  parent_name?: string;
  min_inventory_level?: number;
  raw_order_qty?: number;
  applied_stock?: number;
  meta_neteo?: number;
  hasRejection?: boolean;
  hasDeficit?: boolean;
  hasWarning?: boolean;
  isShortage?: boolean;
  shortageQty?: number;
  shortageReason?: string;
}

function formatNumber(num: number | string | null | undefined, maxDecimals = 2): string {
  if (num === null || num === undefined || isNaN(Number(num))) return '0';
  const parsed = Number(num);
  
  if (parsed % 1 === 0) {
    return parsed.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  
  const formatted = parsed.toFixed(maxDecimals);
  const parts = formatted.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  
  let decimalPart = parts[1] || '';
  while (decimalPart.endsWith('0')) {
    decimalPart = decimalPart.slice(0, -1);
  }
  
  if (decimalPart.length > 0) {
    return `${parts[0]},${decimalPart}`;
  }
  return parts[0];
}

function formatMoney(num: number | string | null | undefined): string {
  if (num === null || num === undefined || isNaN(Number(num))) return '$0';
  const parsed = Number(num);
  
  if (parsed % 1 === 0) {
    return `$${parsed.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  }
  
  const formatted = parsed.toFixed(2);
  const parts = formatted.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  
  let decimalPart = parts[1] || '';
  while (decimalPart.endsWith('0')) {
    decimalPart = decimalPart.slice(0, -1);
  }
  
  if (decimalPart.length > 0) {
    return `$${parts[0]},${decimalPart}`;
  }
  return `$${parts[0]}`;
}

interface ConsolidatedOrderItemRow {
  id: string;
  quantity: number;
  unit?: string | null;
  product_id: string;
  variant_label?: string | null;
  nickname?: string | null;
  selected_options?: Record<string, unknown> | null;
  products: {
    id: string;
    name: string;
    unit_of_measure: string;
    weight_kg?: number | null;
    parent_id?: string | null;
    min_inventory_level?: number | null;
  } | null;
  orders: {
    delivery_date: string;
    status: string;
    profile_id?: string | null;
    profiles?: {
      parent_id?: string | null;
    } | null;
  } | null;
}

export default function ProcurementPage() {
  console.log("ProcurementPage rendering...");
  const { user, profile } = useAuth();
  const [tasks, setTasks] = useState<ProcurementTask[]>([]);
  const [taskPurchases, setTaskPurchases] = useState<any[]>([]);
  const [novelties, setNovelties] = useState<any[]>([]);
  const [settlingNoveltyId, setSettlingNoveltyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [selectedTask, setSelectedTask] = useState<ProcurementTask | null>(
    null,
  );
  const [providers, setProviders] = useState<any[]>([]);
  const [filterCategory, setFilterCategory] = useState<string>("");
  const [conversions, setConversions] = useState<any[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const {
    alerts: andonAlerts,
    urgentSeverityByProduct,
    resolveOrSnooze: resolveOrSnoozeAndon,
  } = useOpsAndonAlerts('compras', selectedDate || undefined);
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const selectedDateRef = useRef<string>("");
  const filterCategoryRef = useRef<string>("");
  const consolidationInFlightRef = useRef<Promise<{ hasChanges: boolean; syncedDates: string[] }> | null>(null);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    filterCategoryRef.current = filterCategory;
  }, [filterCategory]);

  // Onboarding Guide States
  const [showGuide, setShowGuide] = useState(false);
  const [guideStep, setGuideStep] = useState(0);

  // Substitution states
  const [isSubstituting, setIsSubstituting] = useState(false);
  const [isReprogramming, setIsReprogramming] = useState(false);
  const [searchSub, setSearchSub] = useState("");
  const [subResults, setSubResults] = useState<any[]>([]);

  // Shortage states (Columna K de Inventario)
  const [isShortageModalOpen, setIsShortageModalOpen] = useState(false);
  const [shortageReason, setShortageReason] = useState("Agotado en plaza / No lo hay");
  const [shortageQty, setShortageQty] = useState("");
  const [isSubmittingShortage, setIsSubmittingShortage] = useState(false);
  const [isReopeningShortage, setIsReopeningShortage] = useState(false);
  const lastAutoProviderIdRef = useRef<string>("");

  // Form states
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [selectedProvider, setSelectedProvider] = useState("");
  const [providerSearchText, setProviderSearchText] = useState("");
  const [showProviderDropdown, setShowProviderDropdown] = useState(false);
  const [activeOptionIndex, setActiveOptionIndex] = useState(-1);

  useEffect(() => {
    if (selectedProvider) {
      const prov = providers.find(p => p.id === selectedProvider);
      if (prov) {
        setProviderSearchText(`${prov.product ? prov.product.toUpperCase() : "PRODUCTO"} - ${prov.name}`);
        if (prov.warehouse_location || prov.puesto) {
          const parts = [];
          if (prov.warehouse_location) parts.push(`Bodega ${prov.warehouse_location}`);
          if (prov.puesto) parts.push(`Puesto ${prov.puesto}`);
          setLocation(parts.join(" · "));

          setContingencyBodega(prov.warehouse_location ? String(prov.warehouse_location) : "");
          setContingencyPuesto(prov.puesto ? String(prov.puesto) : "");
        } else if (prov.location) {
          setLocation(prov.location);
          setContingencyBodega("");
          setContingencyPuesto("");
        } else {
          setLocation("");
          setContingencyBodega("");
          setContingencyPuesto("");
        }

        if (lastAutoProviderIdRef.current !== selectedProvider) {
          lastAutoProviderIdRef.current = selectedProvider;
          if (prov.type === 'credito') {
            setPaymentMethod('credit');
          } else {
            setPaymentMethod('cash');
          }
        }
      }
    } else {
      lastAutoProviderIdRef.current = "";
      setProviderSearchText("");
      setLocation("");
    }
  }, [selectedProvider, providers]);

  const [location, setLocation] = useState("");
  const [showLocationContingency, setShowLocationContingency] = useState(false);
  const [contingencyBodega, setContingencyBodega] = useState("");
  const [contingencyPuesto, setContingencyPuesto] = useState("");
  const [availableBodegas, setAvailableBodegas] = useState<string[]>([]);
  const [availablePuestos, setAvailablePuestos] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'credit'>('cash');
  const [vendorSignatureData, setVendorSignatureData] = useState<string | null>(null);
  const [sublistAssignments, setSublistAssignments] = useState<SublistAssignmentMap>({});
  const [selectedBuyerFilter, setSelectedBuyerFilter] = useState<string>('ALL');
  const [rolloverPolicy, setRolloverPolicy] = useState<CashRolloverPolicy>(DEFAULT_CASH_ROLLOVER_POLICY);
  const [showCloseCashModal, setShowCloseCashModal] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 320);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const [declaredReturnStr, setDeclaredReturnStr] = useState("");
  const [cashActionLoading, setCashActionLoading] = useState(false);
  const [weeklyMedianByKey, setWeeklyMedianByKey] = useState<Record<string, number>>({});

  // Quick Provider states
  const [isQuickProvider, setIsQuickProvider] = useState(false);
  const [newProviderName, setNewProviderName] = useState("");
  const [newProviderLoc, setNewProviderLoc] = useState("");
  const [newProviderTaxId, setNewProviderTaxId] = useState("");
  const [newProviderPhone, setNewProviderPhone] = useState("");
  const [newProviderEmail, setNewProviderEmail] = useState("");

  // Logistics states
  const [purchaseUnit, setPurchaseUnit] = useState("Kg");
  const [pickupTimeMinutes, setPickupTimeMinutes] = useState<number | null>(0);
  const [modalTargetQty, setModalTargetQty] = useState<number | null>(null);
  const [showPickupTimeOptions, setShowPickupTimeOptions] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [targetDateLabel, setTargetDateLabel] = useState("");
  const [purchaseSuccess, setPurchaseSuccess] = useState(false);

  // Escenario 539: Calculadora Rápida Opcional (conversión a Kg / Unidad)
  const [showCalc, setShowCalc] = useState(false);
  const [calcUnit, setCalcUnit] = useState("Bulto");
  const [calcQty, setCalcQty] = useState("");
  const [calcFactor, setCalcFactor] = useState("");
  const [calcPrice, setCalcPrice] = useState("");
  const [calcOrigin, setCalcOrigin] = useState<{
    unit: string;
    qty: number;
    factor: number;
    unit_price: number;
  } | null>(null);

  const resolveBaseUnit = (unit?: string | null): "Kg" | "Unidad" => {
    const u = (unit || "").trim().toLowerCase();
    return u === "unidad" || u === "und" ? "Unidad" : "Kg";
  };

  const resetCalcState = () => {
    setShowCalc(false);
    setCalcUnit("Bulto");
    setCalcQty("");
    setCalcFactor("");
    setCalcPrice("");
    setCalcOrigin(null);
  };

  useEffect(() => {
    if (!selectedTask) {
      resetCalcState();
    }
  }, [selectedTask]);

  // Escenario 499 states (Paridad 495 + Cash Budgets + Route ML + Comprobante)
  const [catalogById, setCatalogById] = useState<Record<string, CatalogFamilyMember>>({});
  const [catalogMembersByFamily, setCatalogMembersByFamily] = useState<Record<string, CatalogFamilyMember[]>>({});
  const [stockMap, setStockMap] = useState<Record<string, number>>({});
  const [sortMode, setSortMode] = useState<BuyerSortMode>('route');
  const [routeRankMap, setRouteRankMap] = useState<Record<string, number>>({});
  const [cashBudgets, setCashBudgets] = useState<any[]>([]);
  const [cashMovements, setCashMovements] = useState<EvaluableCashMovement[]>([]);
  const [buyerAcceptSignatureByBudgetId, setBuyerAcceptSignatureByBudgetId] = useState<
    Record<string, string | null>
  >({});
  const [showVoucherPrintModal, setShowVoucherPrintModal] = useState(false);
  const [showMenuSheet, setShowMenuSheet] = useState(false);
  const [showTodayPurchasesSheet, setShowTodayPurchasesSheet] = useState(false);
  const [cancelTargetPurchase, setCancelTargetPurchase] = useState<CancellablePurchase | null>(null);
  const [cancellingPurchase, setCancellingPurchase] = useState(false);
  const [disputeTargetBudgetId, setDisputeTargetBudgetId] = useState<string | null>(null);
  const [disputeNoteText, setDisputeNoteText] = useState("");
  const [toastMsg, setToastMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitLockRef = useRef(false);
  const isMounted = useRef(true);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMsg({ text, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2800);
  };

  useEffect(() => {
    isMounted.current = true;
    const controller = new AbortController();
    const signal = controller.signal;

    const customPerms = (profile?.custom_permissions || []).filter((p: string) => p && !p.startsWith('-')).map((p: string) => p.replace(/^\+/, ''));
    const hasCategoryRestrictions = customPerms.some(p => p.startsWith('ops.compras.category:'));
    let initialCategory = profile?.specialty || "";
    
    if (hasCategoryRestrictions) {
      const allowed = ["DESPENSA", "FRUTA SELECCIONADA", "HORTALIZA SELECCIONADA", "PEDIDOS GINGER", "PEDIDOS JULIO", "PEDIDOS NELSON", "PLATANOS", "TOMATE", "TUBERCULOS - PAPA", "VERDURAS"].filter(cat => 
        customPerms.includes(`ops.compras.category:${cat}`) || 
        customPerms.includes(`ops.compras.category:${cat.toUpperCase()}`) || 
        customPerms.includes(`ops.compras.category:${cat.toLowerCase()}`) ||
        customPerms.includes('*') || 
        customPerms.includes('ops.compras') || 
        customPerms.includes('ops.compras.*')
      );
      if (allowed.length > 0 && (!initialCategory || !allowed.includes(initialCategory))) {
        initialCategory = allowed[0];
      }
    }

    setFilterCategory(initialCategory);
    filterCategoryRef.current = initialCategory;

    const initLoad = async () => {
      setLoading(true);
      setIsConsolidating(true);
      const todayBogotaInit = getBogotaDateString();
      const tomorrowBogotaInit = addBogotaDays(todayBogotaInit, 1);

      // Disparar catálogos secundarios e historial en paralelo desde t=0 sin bloquear fetchTasks
      const backgroundCatalogPromise = Promise.allSettled([
        fetchProviders(signal),
        fetchConversions(signal),
        fetchBuyerRouteHistory(signal),
        (async () => {
          const { data: settingsRows } = await supabase
            .from('app_settings')
            .select('key, value')
            .in('key', ['procurement_sublist_assignments', 'procurement_cash_rollover_policy'])
            .abortSignal(signal as any);
          if (settingsRows && isMounted.current && !signal.aborted) {
            settingsRows.forEach((row: any) => {
              if (row.key === 'procurement_sublist_assignments') {
                setSublistAssignments(parseAppSettingJson<SublistAssignmentMap>(row.value, {}));
              } else if (row.key === 'procurement_cash_rollover_policy') {
                setRolloverPolicy(parseAppSettingJson<CashRolloverPolicy>(row.value, DEFAULT_CASH_ROLLOVER_POLICY));
              }
            });
          }
        })(),
        (async () => {
          const { startUtcIso: weekStartUtc } = getBogotaDayRangeUtcIso(addBogotaDays(todayBogotaInit, -7));
          const { data: weekRows } = await supabase
            .from('purchases')
            .select('product_id, purchase_unit, unit_price, created_at, status, voided_at')
            .gte('created_at', weekStartUtc)
            .abortSignal(signal as any);
          if (weekRows && isMounted.current && !signal.aborted) {
            setWeeklyMedianByKey(computeWeeklyMedianPriceByProduct(weekRows as any[]));
          }
        })()
      ]);

      let uniqueDates: string[] = [];
      let defaultDate = todayBogotaInit;
      try {
        const [datesRes, targetRes] = await Promise.all([
          supabase
            .from("procurement_tasks")
            .select("delivery_date")
            .gte("delivery_date", todayBogotaInit)
            .abortSignal(signal as any),
          getTargetDeliveryDate(signal)
        ]);
        if (datesRes.data) {
          uniqueDates = Array.from(new Set(datesRes.data.map((d: any) => d.delivery_date as string)))
            .filter((d): d is string => Boolean(d) && d >= todayBogotaInit)
            .sort();
          if (isMounted.current && !signal.aborted) {
            setAvailableDates(uniqueDates);
          }
        }
        if (targetRes) defaultDate = targetRes;
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("Error resolving initial operational date:", err);
        }
      }

      if (!isMounted.current || signal.aborted) return;

      let dateToUse = defaultDate;
      const urlDateParam = typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("date")
        : null;
      if (urlDateParam && /^\d{4}-\d{2}-\d{2}$/.test(urlDateParam)) {
        dateToUse = urlDateParam;
      } else if (uniqueDates.length > 0 && !uniqueDates.includes(defaultDate)) {
        if (uniqueDates.includes(todayBogotaInit)) dateToUse = todayBogotaInit;
        else if (uniqueDates.includes(tomorrowBogotaInit)) dateToUse = tomorrowBogotaInit;
      }

      setSelectedDate(dateToUse);
      selectedDateRef.current = dateToUse;

      // Pintar tareas y presupuesto inmediatamente sin esperar consolidación
      await Promise.all([
        fetchTasks(signal, initialCategory, dateToUse),
        fetchCashBudgets(dateToUse, signal),
      ]);

      // Consolidación delta acotada (>= hoy Bogotá) en segundo plano sin bloquear UI
      const hasValidUrlDate = Boolean(urlDateParam && /^\d{4}-\d{2}-\d{2}$/.test(urlDateParam));
      runConsolidation(signal)
        .then(async (res) => {
          if (!isMounted.current || signal.aborted) return;
          const futureSyncedDates = res.syncedDates.filter(d => d >= todayBogotaInit);
          const addedNewDate = futureSyncedDates.some(d => !uniqueDates.includes(d));
          const mergedDates = addedNewDate
            ? Array.from(new Set([...uniqueDates, ...futureSyncedDates])).sort()
            : uniqueDates;
          if (addedNewDate) {
            setAvailableDates(mergedDates);
          }

          let targetRefreshDate = selectedDateRef.current || dateToUse;
          if (
            !hasValidUrlDate &&
            !uniqueDates.includes(targetRefreshDate) &&
            mergedDates.length > 0
          ) {
            const preferredDate = mergedDates.includes(todayBogotaInit)
              ? todayBogotaInit
              : mergedDates[0];
            if (preferredDate && preferredDate !== targetRefreshDate) {
              targetRefreshDate = preferredDate;
              setSelectedDate(preferredDate);
              selectedDateRef.current = preferredDate;
              await Promise.all([
                fetchTasks(signal, filterCategoryRef.current, preferredDate, { silent: true }),
                fetchCashBudgets(preferredDate, signal),
              ]);
              return;
            }
          }

          if (res.hasChanges || addedNewDate) {
            await fetchTasks(signal, filterCategoryRef.current, targetRefreshDate, { silent: true });
          }
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            console.error("Background consolidation failed:", err);
          }
        })
        .finally(() => {
          if (isMounted.current && !signal.aborted) {
            setIsConsolidating(false);
          }
        });

      await backgroundCatalogPromise;
    };


    initLoad();

    return () => {
      isMounted.current = false;
      controller.abort();
    };
  }, [profile]);

  const resolvePurchaseNovelty = async (p: any, action: string) => {
    try {
      // Only mark existing novelties as resolved — never create new ones here.
      // New novelties are created in recogida/page.tsx when the pickup is rejected.
      const { error: updErr } = await supabase
        .from('provider_novelties')
        .update({
          resolved: true,
          resolution_action: action,
          resolved_at: new Date().toISOString()
        })
        .eq('task_id', p.task_id || selectedTask?.id)
        .eq('resolved', false);

      if (updErr) {
        console.error("Error resolving novelty:", updErr);
      }
    } catch (e) {
      console.error("resolvePurchaseNovelty error:", e);
    }
  };

  const fetchConversions = async (signal?: AbortSignal) => {
    try {
      const { data, error } = await supabase
        .from("product_conversions")
        .select("*")
        .order("created_at", { ascending: false })
        .abortSignal(signal as any);

      if (error) {
        if (isAbortError(error)) return;
        console.error("Error loading conversions:", error);
      } else if (isMounted.current) setConversions(data || []);
    } catch (err) {
      if (isAbortError(err)) return;
      console.error("Exception in fetchConversions:", err);
    }
  };

  // Lógica de Jornada de Compra (Corte: 6:00 PM)
  // El comprador inicia turno a las 6:00 PM (18:00).
  // En ese momento, comienza a gestionar los pedidos para el DÍA SIGUIENTE.
  // Esta vista debe mantenerse fija hasta el próximo corte (18:00 del día siguiente).
  // - Hora >= 18:00 (6 PM) -> Objetivo: MAÑANA.
  // - Hora < 18:00 (Antes de 6 PM) -> Objetivo: HOY (seguimos viendo lo de ayer a las 6pm).
  const getTargetDeliveryDate = async (signal?: AbortSignal) => {
    try {
      const { data: settings } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "enable_cutoff_rules")
        .abortSignal(signal as any)
        .single();

      const cutoffEnabled = settings?.value !== "false";

      const now = new Date(
        new Date().toLocaleString("en-US", { timeZone: "America/Bogota" }),
      );

      // If rules are disabled, we return TODAY so it usually matches the header, 
      // but the fetch logic will ignore it.
      const todayBogota = getBogotaDateString();
      if (!cutoffEnabled) {
        return todayBogota;
      }

      return getOperationalTargetDate(20);
    } catch (e) {
      if (isAbortError(e)) return "";
      console.error("Error reading cutoff settings", e);
      return getBogotaDateString();
    }
  };

  const formatDateFriendly = (dateStr: string) => {
    if (!dateStr) return "";
    const date = parseBogotaDate(dateStr);
    const dayName = formatBogotaDate(date, { weekday: "long" });
    const day = date.getUTCDate();
    const month = formatBogotaDate(date, { month: "short" });
    // Capitalize first letter
    return `${dayName.charAt(0).toUpperCase() + dayName.slice(1)} ${day} ${month}`;
  };

  const fetchTasks = async (signal?: AbortSignal, categoryFilter?: string, forceDate?: string, options?: { silent?: boolean }) => {
    if (!options?.silent) setLoading(true);
    let targetDate = forceDate || selectedDate;
    if (!targetDate) {
      targetDate = await getTargetDeliveryDate(signal);
      if (targetDate && isMounted.current) {
        setSelectedDate(targetDate);
      }
    }
    if (!targetDate) {
      if (isMounted.current && !signal?.aborted) setLoading(false);
      return;
    }

    if (isMounted.current) setTargetDateLabel(targetDate);

    try {
      // 1. Load tasks
      let query = supabase.from("procurement_tasks")
        .select("*")
        .eq('delivery_date', targetDate);

      const { data: rawTasks, error: tErr } = await query
        .order("delivery_date", { ascending: true })
        .order("created_at", { ascending: false })
        .abortSignal(signal as any);

      if (tErr) throw tErr;

      if (rawTasks && rawTasks.length > 0) {
        const rawTaskIds = rawTasks.map(t => t.id);
        const productIds = Array.from(new Set(rawTasks.map(t => t.product_id)));

        // 2. Fetch details in parallel to eliminate sequential round-trip latency
        const [productsRes, resolvedInv, purchasesRes, noveltiesRes, shortageNovsRes] = await Promise.all([
          supabase
            .from("products")
            .select("id, name, parent_id, min_inventory_level, category, purchase_sublist, unit_of_measure, weight_kg, web_conversion_factor, accounting_id")
            .in("id", productIds)
            .abortSignal(signal as any),
          resolveInitialInventory({ supabase, targetDate }),
          supabase
            .from("purchases")
            .select(`
              *,
              provider:providers (
                name,
                tax_id,
                payment_condition,
                warehouse_location,
                puesto
              )
            `)
            .in("task_id", rawTaskIds)
            .abortSignal(signal as any),
          supabase
            .from("provider_novelties")
            .select("*")
            .eq("resolved", false)
            .abortSignal(signal as any),
          supabase
            .from("provider_novelties")
            .select("task_id, quantity, reason, created_at")
            .in("task_id", rawTaskIds)
            .eq("novelty_type", "shortage")
            .eq("resolution_action", "marked_as_shortage")
            .abortSignal(signal as any)
        ]);

        const products = productsRes.data;
        const pErr = productsRes.error;
        if (pErr) console.warn("No se pudieron cargar detalles de productos", pErr);

        const productMap = (products || []).reduce((acc: any, p: any) => {
          acc[p.id] = p;
          return acc;
        }, {});

        // Fetch parent names & catalog siblings for Escenario 495 parity
        const parentIds = Array.from(new Set((products || []).map(p => (p.parent_id && p.parent_id !== p.id) ? p.parent_id : null).filter(Boolean)));
        let parentMap: Record<string, string> = {};
        if (parentIds.length > 0) {
          const { data: parentProducts } = await supabase
            .from("products")
            .select("id, name")
            .in("id", parentIds)
            .abortSignal(signal as any);
          (parentProducts || []).forEach(p => {
            parentMap[p.id] = p.name;
          });
        }

        const familyRootIds = Array.from(new Set(
          rawTasks.map((t: any) => productMap[t.product_id]?.parent_id || t.product_id).filter(Boolean)
        ));
        const nextCatalogById: Record<string, CatalogFamilyMember> = {};
        (products || []).forEach((p: any) => {
          nextCatalogById[p.id] = p;
        });
        const nextMembersByFamily: Record<string, CatalogFamilyMember[]> = {};
        if (familyRootIds.length > 0) {
          const { data: familyCatalogRows } = await supabase
            .from("products")
            .select("id, name, parent_id, min_inventory_level, category, purchase_sublist, unit_of_measure, weight_kg, web_conversion_factor, accounting_id")
            .or(`id.in.(${familyRootIds.join(",")}),parent_id.in.(${familyRootIds.join(",")})`)
            .abortSignal(signal as any);

          (familyCatalogRows || []).forEach((m: any) => {
            nextCatalogById[m.id] = m;
            const famKey = m.parent_id || m.id;
            if (!nextMembersByFamily[famKey]) nextMembersByFamily[famKey] = [];
            if (!nextMembersByFamily[famKey].some(existing => existing.id === m.id)) {
              nextMembersByFamily[famKey].push(m);
            }
          });
        }
        (products || []).forEach((p: any) => {
          const famKey = p.parent_id || p.id;
          if (!nextMembersByFamily[famKey]) nextMembersByFamily[famKey] = [];
          if (!nextMembersByFamily[famKey].some(existing => existing.id === p.id)) {
            nextMembersByFamily[famKey].push(p);
          }
        });

        const stockMap: Record<string, number> = resolvedInv.stockMap;
        if (isMounted.current && !signal?.aborted) {
          setCatalogById(nextCatalogById);
          setCatalogMembersByFamily(nextMembersByFamily);
          setStockMap(stockMap);
        }

        const purchasesData = purchasesRes.data;
        const currentPurchases = purchasesData || [];
        setTaskPurchases(currentPurchases);

        const noveltiesData = noveltiesRes.data;
        // Filter out duplicate submissions in O(n)
        const seenNoveltyKeys = new Set<string>();
        const unresolvedNovelties = (noveltiesData || []).filter((v: any) => {
          const dedupeKey = JSON.stringify([v.task_id ?? null, v.purchase_id ?? null, v.novelty_type ?? null, v.reason ?? null]);
          if (seenNoveltyKeys.has(dedupeKey)) return false;
          seenNoveltyKeys.add(dedupeKey);
          return true;
        });
        setNovelties(unresolvedNovelties);

        const shortageByTaskId = new Map<string, { qty: number; reason: string }>();
        for (const sn of (shortageNovsRes.data || []) as any[]) {
          if (!sn?.task_id) continue;
          const prev = shortageByTaskId.get(sn.task_id) || { qty: 0, reason: "" };
          shortageByTaskId.set(sn.task_id, {
            qty: Number((prev.qty + Number(sn.quantity || 0)).toFixed(2)),
            reason: sn.reason || prev.reason || "Escasez en plaza",
          });
        }

        // Map raw tasks to tasks with details
        let formatted: ProcurementTask[] = rawTasks.map((t: any) => {
          const prod = productMap[t.product_id];
          const pName = prod?.parent_id ? (parentMap[prod.parent_id] || prod.name) : (prod?.name || "");
          const baseName = prod?.name || `Producto #${t.product_id.split("-")[0]}`;
          let name = baseName;
          if (t.variant_label) {
            name = `${name} (${t.variant_label})`;
          }

          // Cross novelties
          const taskNovs = unresolvedNovelties.filter(n => n.task_id === t.id);
          const hasRejection = taskNovs.some(n => n.novelty_type === 'rejection');
          const hasDeficit = taskNovs.some(n => n.novelty_type === 'deficit');
          const hasWarning = taskNovs.some(n => n.novelty_type === 'warning');
          const shortageInfo = shortageByTaskId.get(t.id);

          const parentProd = prod?.parent_id && prod.parent_id !== prod.id ? nextCatalogById[prod.parent_id] : null;

          return {
            id: t.id,
            product_id: t.product_id,
            accounting_id: prod?.accounting_id ?? null,
            product_name: name,
            variant_label: t.variant_label,
            total_requested: t.total_requested,
            total_purchased: t.total_purchased,
            unit: prod?.unit_of_measure || t.unit || "kg",
            status: t.status,
            category: ((parentProd?.purchase_sublist || '').trim() || (prod?.purchase_sublist || '').trim() || "S/N"),
            delivery_date: t.delivery_date,
            created_at: t.created_at,
            parent_id: prod?.parent_id || undefined,
            parent_name: pName || undefined,
            min_inventory_level: prod?.min_inventory_level ? parseFloat(prod.min_inventory_level) : 0,
            hasRejection,
            hasDeficit,
            hasWarning,
            isShortage: Boolean(shortageInfo),
            shortageQty: shortageInfo?.qty || 0,
            shortageReason: shortageInfo?.reason || "",
            // placeholders to be computed in netting
            raw_order_qty: t.total_requested,
            applied_stock: 0,
            meta_neteo: t.total_requested
          };
        });

        // 6. Apply Canonical Netting Engine (1:1 parity with purchases-print)
        const nettingInputs: NettingOrderItem[] = rawTasks.map((t: any) => {
          const prod = productMap[t.product_id];
          return {
            id: t.id,
            product_id: t.product_id,
            product_name: prod?.name || '',
            quantity: Number(t.total_requested) || 0,
            unit: t.unit || prod?.unit_of_measure || 'Kg',
            variant_label: t.variant_label || '',
            accounting_id: prod?.accounting_id ?? null,
            products: prod ? {
              id: prod.id,
              name: prod.name,
              parent_id: prod.parent_id,
              unit_of_measure: prod.unit_of_measure,
              purchase_sublist: prod.purchase_sublist,
              min_inventory_level: prod.min_inventory_level,
              weight_kg: prod.weight_kg,
              accounting_id: prod.accounting_id,
            } : null,
          };
        });

        const compiledNetting = calculateProcurementNetting({
          items: nettingInputs,
          stocks: stockMap,
          catalogProducts: nextCatalogById,
          options: { mermaFactor: 0.0, applySafetyStock: true },
        });

        const nettingByKey = new Map(compiledNetting.map(c => [`${c.product_id}__${c.canonical_spec}`, c]));
        const keyCountMap = new Map<string, number>();
        formatted.forEach(gt => {
          const prod = productMap[gt.product_id];
          const cSpec = getCanonicalProcurementSpec({
            variant_label: gt.variant_label || '',
            product_name: prod?.name || '',
            product: prod || { name: '' },
            purchase_unit: prod?.unit_of_measure || gt.unit,
          });
          const key = `${gt.product_id}__${cSpec}`;
          keyCountMap.set(key, (keyCountMap.get(key) || 0) + 1);
        });
        formatted.forEach(gt => {
          const prod = productMap[gt.product_id];
          const cSpec = getCanonicalProcurementSpec({
            variant_label: gt.variant_label || '',
            product_name: prod?.name || '',
            product: prod || { name: '' },
            purchase_unit: prod?.unit_of_measure || gt.unit,
          });
          const key = `${gt.product_id}__${cSpec}`;
          const match = nettingByKey.get(key) || compiledNetting.find(c => c.product_id === gt.product_id);
          if (match) {
            const isMultiTaskSameKey = (keyCountMap.get(key) || 0) > 1;
            gt.raw_order_qty = isMultiTaskSameKey ? Number(gt.total_requested || 0) : match.raw_demand_kg;
            gt.min_inventory_level = match.safety_stock;
            gt.applied_stock = match.applied_stock;
            gt.meta_neteo = isMultiTaskSameKey
              ? Math.max(0, Number(gt.total_requested || 0))
              : match.net_to_buy;
          }
        });

        // 7. Universo completo de la fecha en memoria (el filtrado por Comprador / Sublista opera sobre visibleTasks)
        void categoryFilter;

        // 8. Sorting by Alert Severity (Rechazo > Faltante > Calidad > partial > pending > completed)
        formatted.sort((a, b) => {
          // Status order priority
          const getTaskSeverity = (t: ProcurementTask): number => {
            if (t.hasRejection) return 0; // Red (highest)
            if (t.hasDeficit) return 1;    // Orange
            if (t.hasWarning) return 2;    // Yellow
            if (t.status === "partial") return 3;
            if (t.status === "pending") return 4;
            return 5; // Completed (lowest)
          };

          const sevA = getTaskSeverity(a);
          const sevB = getTaskSeverity(b);

          if (sevA !== sevB) return sevA - sevB;

          // Date Tiebreaker
          const dateA = a.delivery_date || "9999-99-99";
          const dateB = b.delivery_date || "9999-99-99";
          return dateA.localeCompare(dateB);
        });

        if (isMounted.current && !signal?.aborted) {
          setTasks(formatted);
          setLoading(false);
        }
      } else {
        if (isMounted.current && !signal?.aborted) {
          setTasks([]);
          setTaskPurchases([]);
          setNovelties([]);
          setLoading(false);
        }
      }
    } catch (err: unknown) {
      if (isAbortError(err)) return;
      console.error("Error en fetchTasks:", err);
      showToast("No se pudieron cargar los productos reales.", "error");
      if (isMounted.current && !signal?.aborted) {
        setLoading(false);
      }
    }
  };

  const fetchProviders = async (signal?: AbortSignal) => {
    try {
      const { data, error } = await supabase
        .from("providers")
        .select("id, name, tax_id, document_type, category, type, is_active, is_archived, is_deleted, product, payment_condition, warehouse_location, puesto, location, contact_phone")
        .eq("category", "PRODUCTOS")
        .eq("is_active", true)
        .eq("is_archived", false)
        .eq("is_deleted", false)
        .abortSignal(signal as any);

      if (error) {
        if (isAbortError(error)) return;
        console.error("Error fetching providers:", error);
        return;
      }
      if (data && isMounted.current) {
        setProviders(data);
        const bodegas = new Set<string>();
        const puestos = new Set<string>();
        data.forEach(p => {
          if (p.warehouse_location) bodegas.add(String(p.warehouse_location).trim());
          if (p.puesto) puestos.add(String(p.puesto).trim());
        });
        setAvailableBodegas(Array.from(bodegas).filter(Boolean).sort());
        setAvailablePuestos(Array.from(puestos).filter(Boolean).sort());
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.error("Exception in fetchProviders:", err);
    }
  };

  const uploadSignatureDataUrlToVouchers = async (dataUrl: string, prefix: string): Promise<string> => {
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const path = `${prefix}/${getBogotaDateString()}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
      const { error } = await supabase.storage.from('vouchers').upload(path, blob, {
        contentType: 'image/png',
        upsert: false,
      });
      if (error) return dataUrl;
      const { data: pub } = supabase.storage.from('vouchers').getPublicUrl(path);
      return pub?.publicUrl || dataUrl;
    } catch {
      return dataUrl;
    }
  };

  const fetchCashBudgets = async (targetDate: string, signal?: AbortSignal) => {
    if (!targetDate) return;
    try {
      const { startUtcIso, endUtcIso } = getBogotaDayRangeUtcIso(targetDate);
      const [{ data, error }, movRes] = await Promise.all([
        supabase
          .from("cash_budgets")
          .select("*")
          .eq("target_date", targetDate)
          .abortSignal(signal as any),
        supabase
          .from("cash_movements")
          .select("id, type, category, amount, payment_method, budget_id, audit_status")
          .gte("created_at", startUtcIso)
          .lte("created_at", endUtcIso)
          .abortSignal(signal as any),
      ]);
      if (error) {
        if (isAbortError(error)) return;
        console.warn("Error fetching cash_budgets:", error);
        return;
      }
      if (isMounted.current && !signal?.aborted) {
        setCashBudgets(data || []);
        setCashMovements((movRes.data as EvaluableCashMovement[]) || []);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.warn("Exception in fetchCashBudgets:", err);
    }
  };

  const fetchBuyerRouteHistory = async (signal?: AbortSignal) => {
    try {
      const since45d = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
      const { data: historyRows, error } = await fetchAllRows<BuyerRouteHistoryRow>(
        (from, to) =>
          supabase
            .from("purchases")
            .select("product_id, created_at, payment_method, is_pre_digital_entry, raw_data_source")
            .gte("created_at", since45d)
            .in("payment_method", ["cash", "credit"])
            .range(from, to)
            .abortSignal(signal as any)
      );
      if (error) {
        if (isAbortError(error)) return;
        console.warn("Error fetching buyer route history:", error);
        return;
      }
      if (isMounted.current && !signal?.aborted) {
        setRouteRankMap(computeBuyerRouteRanks(historyRows || []));
      }
    } catch (err) {
      if (isAbortError(err)) return;
      console.warn("Exception in fetchBuyerRouteHistory:", err);
    }
  };

  const normalizeProviderText = (val: string) =>
    (val || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/^#\d+\s*/, "")
      .replace(/\s*\([^)]*\)\s*/g, " ")
      .trim();

  const getProviderMatchScore = (prov: any, task: ProcurementTask | null): number => {
    if (!task || !prov?.product) return 0;
    const provProd = normalizeProviderText(prov.product);
    if (!provProd) return 0;
    const taskName = normalizeProviderText(task.product_name);
    const parentName = normalizeProviderText(task.parent_name || "");
    if ((taskName && (taskName.includes(provProd) || provProd.includes(taskName))) ||
        (parentName && (parentName.includes(provProd) || provProd.includes(parentName)))) {
      return 3;
    }
    const taskTokens = new Set([...taskName.split(/\s+/), ...parentName.split(/\s+/)].filter(t => t.length >= 3));
    const provTokens = provProd.split(/[\s,;/]+/).filter(t => t.length >= 3);
    const hits = provTokens.filter(t => taskTokens.has(t)).length;
    return hits > 0 ? Math.min(2, hits) : 0;
  };

  const getFilteredProviders = () => {
    return providers
      .filter((p) => p.category === "PRODUCTOS")
      .filter((p) => {
        const text = normalizeProviderText(providerSearchText);
        if (!text) return true;
        const prodMatch = normalizeProviderText(p.product || "").includes(text);
        const nameMatch = normalizeProviderText(p.name || "").includes(text);
        return prodMatch || nameMatch;
      })
      .sort((a, b) => {
        const scoreDiff = getProviderMatchScore(b, selectedTask) - getProviderMatchScore(a, selectedTask);
        if (scoreDiff !== 0) return scoreDiff;
        return (a.product || "").localeCompare(b.product || "");
      });
  };

  const runConsolidation = async (signal?: AbortSignal): Promise<{ hasChanges: boolean; syncedDates: string[] }> => {
    if (consolidationInFlightRef.current) {
      return consolidationInFlightRef.current;
    }

    const job = (async (): Promise<{ hasChanges: boolean; syncedDates: string[] }> => {
      const targetDate = await getTargetDeliveryDate(signal);
      if (!targetDate) return { hasChanges: false, syncedDates: [] };

      const todayBogota = getBogotaDateString();

      // 1. Obtener items de pedidos vigentes desde hoy (evita escanear años históricos cerrados)
      const { data: items, error: fetchErr } = await fetchAllRows<ConsolidatedOrderItemRow>(
        (from, to) => supabase
          .from("order_items")
          .select(
            `
                      id, 
                      quantity, 
                      unit,
                      product_id, 
                      variant_label,
                      nickname,
                      selected_options,
                      products(id, name, unit_of_measure, weight_kg, parent_id, min_inventory_level),
                      orders!inner(delivery_date, status, profile_id, profiles:profile_id(parent_id))
                  `,
          )
          .gte("orders.delivery_date", todayBogota)
          .in("orders.status", [...LAUNCHED_OPERATIONAL_STATUSES])
          .range(from, to)
          .abortSignal(signal as any)
      );

      if (fetchErr) {
        if (isAbortError(fetchErr)) return { hasChanges: false, syncedDates: [] };
        console.error("Error fetching items for consolidation:", fetchErr);
        return { hasChanges: false, syncedDates: [] };
      }

      const nicknameClientIds = (items || []).flatMap((item) => [
        item.orders?.profile_id,
        item.orders?.profiles?.parent_id,
      ]);
      const nicknameProductIds = (items || []).map((item) => item.product_id);
      const nicknamesMap = await fetchNicknamesMap(supabase, nicknameClientIds, nicknameProductIds);

      // 2. Agrupar por producto, variante canónica Y FECHA (si items está vacío, continúa para limpiar orphanTasks)
      const totals: Record<
        string,
        {
          qty: number;
          unit: string;
          pid: string;
          variant: string;
          delivery_date: string;
        }
      > = {};
      (items || []).forEach((item: ConsolidatedOrderItemRow) => {
        const pName = item.products?.name || item.nickname || '';
        const exc = lookupNicknameException(
          nicknamesMap,
          item.orders?.profile_id,
          item.orders?.profiles?.parent_id,
          item.product_id
        );
        const effectiveOptions = resolveEffectiveSelectedOptions(item.selected_options, exc);
        const canonicalVariant = getCanonicalProcurementSpec({
          selected_options: effectiveOptions,
          variant_label: item.variant_label,
          nickname: item.nickname,
          product_name: pName,
          product: item.products || { name: pName },
          purchase_unit: item.products?.unit_of_measure || item.unit,
        });
        const norm = normalizeDemandToKg({
          quantity: Number(item.quantity) || 0,
          rawUnit: item.unit,
          productUom: item.products?.unit_of_measure,
          selectedOptions: effectiveOptions,
          variantLabel: item.variant_label,
          productWeightKg: item.products?.weight_kg
        });
        const dDate = item.orders?.delivery_date || targetDate;
        const key = `${item.product_id}_${canonicalVariant}_${dDate}`;
        if (!totals[key]) {
          totals[key] = {
            qty: 0,
            unit: norm.unitStr,
            pid: item.product_id,
            variant: canonicalVariant,
            delivery_date: dDate,
          };
        }
        totals[key].qty += norm.effectiveQty;
      });

      const syncedDates = Array.from(new Set([targetDate, addBogotaDays(todayBogota, 1), ...Object.values(totals).map(t => t.delivery_date)])).filter(Boolean);
      const { data: existingTasks } = await supabase
        .from("procurement_tasks")
        .select("id, product_id, variant_label, delivery_date, total_requested, total_purchased, unit")
        .gte("delivery_date", todayBogota)
        .abortSignal(signal as any);

      const existingByKey = new Map<string, any>();
      (existingTasks || []).forEach((et: any) => {
        const key = `${et.product_id}_${et.variant_label || ''}_${et.delivery_date}`;
        existingByKey.set(key, et);
      });

      // 3. Upsert en procurement_tasks solo si hay filas nuevas o con delta real
      const upsertRows = Object.entries(totals)
        .map(([key, task]) => {
          const roundedQty = Math.round(task.qty * 100) / 100;
          const prev = existingByKey.get(key);
          const qtyChanged = !prev || Math.abs(Number(prev.total_requested || 0) - roundedQty) > 0.009 || String(prev.unit || '') !== String(task.unit || '');
          return qtyChanged ? {
            product_id: task.pid,
            variant_label: task.variant,
            total_requested: roundedQty,
            unit: task.unit,
            delivery_date: task.delivery_date,
          } : null;
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      let hasChanges = upsertRows.length > 0;

      if (upsertRows.length > 0) {
        const { error: upsertErr } = await supabase
          .from("procurement_tasks")
          .upsert(upsertRows, { onConflict: "product_id,variant_label,delivery_date" })
          .abortSignal(signal as any);

        if (upsertErr) {
          if (isAbortError(upsertErr)) return { hasChanges: false, syncedDates };
          console.error("Error upserting procurement tasks:", upsertErr);
        }
      }

      // Solo ajustar huérfanas cuando la fecha ya tiene órdenes consolidadas; jamás ejecutar DELETE destructivo en background
      const datesWithOrders = new Set(
        Object.keys(totals).map((k) => k.slice(k.lastIndexOf("_") + 1))
      );
      const orphanTasks = (existingTasks || []).filter((et: any) => {
        const key = `${et.product_id}_${et.variant_label || ''}_${et.delivery_date}`;
        return datesWithOrders.has(et.delivery_date) && !totals[key] && Number(et.total_requested) > 0;
      });

      if (orphanTasks.length > 0) {
        hasChanges = true;
        const purchasedOrphans = orphanTasks.filter((o: any) => Number(o.total_purchased || 0) > 0);
        if (purchasedOrphans.length > 0) {
          console.warn(
            "[runConsolidation] Tareas cuya demanda migró de variante conservan compras previas (total_purchased > 0):",
            purchasedOrphans.map((o: any) => ({ id: o.id, product_id: o.product_id, variant_label: o.variant_label, total_purchased: o.total_purchased }))
          );
        }
        const orphanIds = orphanTasks.map((o: any) => o.id);
        await supabase.from("procurement_tasks").update({ total_requested: 0 }).in("id", orphanIds);
      }

      return { hasChanges, syncedDates };
    })();

    consolidationInFlightRef.current = job;
    try {
      return await job;
    } finally {
      if (consolidationInFlightRef.current === job) {
        consolidationInFlightRef.current = null;
      }
    }
  };

  const handleConsolidate = async () => {
    setIsConsolidating(true);
    setLoading(true);
    try {
      await runConsolidation();
      (window as any).showToast?.("Sincronización Exitosa", 'success');
      fetchTasks(undefined, filterCategory, selectedDate);
    } catch (e: unknown) {
      console.error(e);
      (window as any).showToast?.("Error al consolidar pedidos: " + (e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      setIsConsolidating(false);
      setLoading(false);
    }
  };

  const handleSubSearch = async () => {
    if (searchSub.length < 2) return;
    const { data } = await supabase
      .from("products")
      .select("id, name, unit_of_measure, category")
      .ilike("name", `%${searchSub}%`)
      .limit(5);
    setSubResults(data || []);
  };

  const resetForm = () => {
    setQty("");
    setPrice("");
    setSelectedProvider("");
    setLocation("");
    setIsSubstituting(false);
    setSearchSub("");
    setSubResults([]);
    setIsQuickProvider(false);
    setNewProviderName("");
    setNewProviderLoc("");
    setNewProviderTaxId("");
    setNewProviderPhone("");
    setNewProviderEmail("");
    setPurchaseUnit("Kg");
    setPickupTimeMinutes(0); // Default to 'YA' for convenience
    setModalTargetQty(null);
    setShowPickupTimeOptions(false);
    setPaymentMethod("cash");
    setVendorSignatureData(null);
    setFormError(null);
    setPurchaseSuccess(false);
  };

  const confirmSubstitution = async (newProduct: any) => {
    if (!selectedTask) return;

    // Persistir la sustitución en Base de Datos
    try {
      const { error } = await supabase
        .from("procurement_tasks")
        .update({
          product_id: newProduct.id,
          // Si ya tenía un original, lo mantenemos. Si no, guardamos el actual como original.
          original_product_id:
            selectedTask.original_product_id || selectedTask.product_id,
          // status: 'pending' // Mantenemos el status actual (pending o partial)
        })
        .eq("id", selectedTask.id);

      if (error) throw error;

      // Actualizar estado local
      const updated = tasks.map((t) =>
        t.id === selectedTask.id
          ? {
              ...t,
              product_name: `${newProduct.name} (Sustituto)`,
              product_id: newProduct.id,
              unit: newProduct.unit_of_measure,
              original_product_id:
                selectedTask.original_product_id || selectedTask.product_id,
            }
          : t,
      );

      setTasks(updated);
      showToast(`Sustitución realizada con éxito por: ${newProduct.name}`, "success");
      resetForm();
      setSelectedTask((prev) =>
        prev
          ? {
              ...prev,
              product_id: newProduct.id,
              product_name: newProduct.name,
              unit: newProduct.unit_of_measure,
            }
          : null,
      );
    } catch (err: any) {
      console.error("Error substituting task:", err);
      showToast("Error al guardar la sustitución: " + err.message, "error");
    }
  };

  const handleConfirmShortage = async () => {
    if (!selectedTask) return;
    const qtyToDeclare = parseFloat(shortageQty);
    if (isNaN(qtyToDeclare) || qtyToDeclare <= 0) {
      showToast("Por favor ingresa una cantidad válida a declarar como escasa.", 'error');
      return;
    }

    try {
      setIsSubmittingShortage(true);
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const res = await fetch('/api/ops/compras/shortage', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'declare',
          taskId: selectedTask.id,
          quantity: qtyToDeclare,
          reason: shortageReason || 'Agotado en plaza / No lo hay',
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || `Error HTTP ${res.status}`);
      }

      const pqrMsg = payload.affectedCount > 0
        ? ` Alerta PQRS enviada a SAC (${payload.affectedCount} pedido(s)).`
        : ' Alerta enviada a SAC.';
      showToast(`Producto declarado escaso (${qtyToDeclare} ${selectedTask.unit}).${pqrMsg}`, 'success');

      setIsShortageModalOpen(false);
      setSelectedTask(null);
      resetForm();
      fetchTasks(undefined, filterCategory, selectedDate);
    } catch (err: any) {
      console.error("Error al declarar producto escaso:", err);
      showToast("Error al declarar producto escaso: " + (err.message || err), 'error');
    } finally {
      setIsSubmittingShortage(false);
    }
  };

  const handleReopenShortage = async () => {
    if (!selectedTask) return;
    try {
      setIsReopeningShortage(true);
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const res = await fetch('/api/ops/compras/shortage', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'reopen',
          taskId: selectedTask.id,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || `Error HTTP ${res.status}`);
      }

      showToast("Escasez revertida. La tarea quedó abierta para comprar.", "success");
      setSelectedTask(null);
      resetForm();
      fetchTasks(undefined, filterCategory, selectedDate);
    } catch (err: any) {
      console.error("Error reabriendo escasez:", err);
      showToast("Error reabriendo escasez: " + (err.message || err), "error");
    } finally {
      setIsReopeningShortage(false);
    }
  };

  const buyerId = profile?.id || user?.id || '';
  const buyerName = (profile as any)?.contact_name || (profile as any)?.company_name || user?.email || 'Comprador';

  const parseBuyerNotes = (notesVal: unknown): { buyer_id?: string; buyer_name?: string } => {
    if (!notesVal) return {};
    if (typeof notesVal === 'object') return notesVal as { buyer_id?: string; buyer_name?: string };
    if (typeof notesVal === 'string') {
      try {
        return JSON.parse(notesVal);
      } catch {
        return {};
      }
    }
    return {};
  };

  const matchingBudgets = cashBudgets.filter((b: any) => {
    if (b.buyer_id && buyerId) return b.buyer_id === buyerId;
    const parsed = parseBuyerNotes(b.notes);
    if (parsed.buyer_id && buyerId) return parsed.buyer_id === buyerId;
    if (b.buyer_name && buyerName) {
      return b.buyer_name.toLowerCase().trim() === buyerName.toLowerCase().trim();
    }
    if (parsed.buyer_name && buyerName) {
      return parsed.buyer_name.toLowerCase().trim() === buyerName.toLowerCase().trim();
    }
    return false;
  });

  const authorizedBudgets = matchingBudgets.filter((b: any) => isActiveCashBudgetStatus(b.status));
  const pendingAcceptanceBudgets = matchingBudgets.filter((b: any) => b.status === 'pending_acceptance');
  const activeAuthorizedBudgetId: string | null = authorizedBudgets[0]?.id || null;
  const activeCashBudgetObj: any = authorizedBudgets[0] || null;
  const budgetStatus: string | null =
    pendingAcceptanceBudgets[0]?.status || authorizedBudgets[0]?.status || matchingBudgets[0]?.status || null;
  const receivedCash = authorizedBudgets.reduce(
    (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
    0
  );
  const myPendingAcceptanceAmount = pendingAcceptanceBudgets.reduce(
    (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
    0
  );

  const buyerDayPurchases = filterLivePurchases(taskPurchases).filter((p: any) => {
    const parsed = parseBuyerNotes(p.notes);
    if (buyerId) {
      if (parsed.buyer_id) return parsed.buyer_id === buyerId;
      if (p.budget_id && authorizedBudgets.some((b: any) => String(b.id) === String(p.budget_id))) {
        return true;
      }
      return false;
    }
    return true;
  });

  const handleAcceptCashBudget = async (budgetId: string) => {
    const sigData = buyerAcceptSignatureByBudgetId[budgetId] || null;
    if (!sigData) {
      showToast("Firma en el recuadro antes de aceptar la caja menor (Acta CAJ).", "error");
      return;
    }
    setCashActionLoading(true);
    try {
      const sigUrl = await uploadSignatureDataUrlToVouchers(sigData, 'caj-acceptance');
      const { data, error } = await supabase.rpc('assign_cash_budget_voucher', {
        p_budget_id: budgetId,
        p_acceptance_signature_url: sigUrl,
      });
      if (error) throw error;
      const voucherNo = (data as any)?.voucher_number || 'CAJ';
      setBuyerAcceptSignatureByBudgetId((prev) => ({ ...prev, [budgetId]: null }));
      if (selectedDate) await fetchCashBudgets(selectedDate);
      showToast(`Efectivo aceptado (${voucherNo}). Caja habilitada.`, "success");
    } catch (err: any) {
      showToast("Error aceptando efectivo: " + (err?.message || err), "error");
    } finally {
      setCashActionLoading(false);
    }
  };

  const handleDisputeCashBudget = (budgetId: string) => {
    setDisputeTargetBudgetId(budgetId);
    setDisputeNoteText("");
  };

  const submitDisputeCashBudget = async () => {
    if (!disputeTargetBudgetId || !disputeNoteText.trim()) {
      showToast("Describe la diferencia encontrada antes de enviar.", "error");
      return;
    }
    setCashActionLoading(true);
    try {
      const { error } = await supabase
        .from("cash_budgets")
        .update({
          status: "disputed",
          dispute_note: disputeNoteText.trim(),
        })
        .eq("id", disputeTargetBudgetId);
      if (error) throw error;
      setDisputeTargetBudgetId(null);
      setDisputeNoteText("");
      if (selectedDate) await fetchCashBudgets(selectedDate);
      showToast("Diferencia reportada a Tesorería.", "error");
    } catch (err: any) {
      showToast("Error reportando diferencia: " + (err?.message || err), "error");
    } finally {
      setCashActionLoading(false);
    }
  };

  const handleSettleRedBoxNovelty = async (
    noveltyId: string,
    settlementStatus: 'settled_cash' | 'settled_credit'
  ) => {
    setSettlingNoveltyId(noveltyId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/ops/compras/settle-novelty', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ noveltyId, settlementStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(json?.error || `Error liquidando reembolso parcial (HTTP ${res.status})`);
        return;
      }
      setNovelties((prev) => prev.filter((n) => n.id !== noveltyId));
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Error de red liquidando reembolso parcial.');
    } finally {
      setSettlingNoveltyId(null);
    }
  };

  const isPurchaseResolvableForCancel = (p: any): boolean => {
    if (!p || p.voided_at) return false;
    if (['received_ok', 'received_partial'].includes(p.status || '')) return false;
    if (p.status === 'rejected' && String(p.rejection_reason || '').includes('[COQ_ESCALADO]')) return false;
    return true;
  };

  const mapPurchaseToCancellable = (p: any): CancellablePurchase => {
    const catProd = catalogById[p.product_id];
    const taskMatch = tasks.find((t) => t.id === p.task_id || t.product_id === p.product_id);
    return {
      id: p.id,
      task_id: p.task_id ?? null,
      product_id: p.product_id,
      provider_id: p.provider_id ?? null,
      productName: catProd?.name || taskMatch?.product_name || 'Producto',
      accountingId: catProd?.accounting_id ?? taskMatch?.accounting_id ?? null,
      providerName: p.provider?.name || 'Proveedor',
      quantity: Number(p.quantity) || 0,
      unit: p.purchase_unit || taskMatch?.unit || 'Kg',
      totalCost: Number(p.total_cost) || 0,
      paymentMethod: p.payment_method === 'credit' ? 'credit' : 'cash',
      variantLabel: p.variant_label ?? null,
    };
  };

  const handleCancelPurchase = async (
    purchase: CancellablePurchase,
    resolution: CancelPurchaseResolution
  ) => {
    setCancellingPurchase(true);
    try {
      const { data: prevPurchaseRow } = await supabase
        .from('purchases')
        .select('status')
        .eq('id', purchase.id)
        .maybeSingle();
      const prevStatus = String(prevPurchaseRow?.status || '');
      const wasAlreadyRejected = ['rejected', 'received_rejected'].includes(prevStatus);

      const nowIso = new Date().toISOString();
      let voidedDispatchId: string | null = null;
      if (resolution === 'credit_voided' || resolution === 'cash_returned') {
        const voidReason =
          resolution === 'credit_voided'
            ? 'Cancelado por vendedor · Crédito anulado'
            : 'Cancelado por vendedor · Efectivo devuelto';
        const { data: updRow, error: uErr } = await supabase
          .from('purchases')
          .update({
            ...(prevStatus === 'received_rejected' ? {} : { status: 'rejected' }),
            voided_at: nowIso,
            void_reason: voidReason,
          })
          .eq('id', purchase.id)
          .select('pickup_dispatch_id')
          .maybeSingle();
        if (uErr) throw uErr;
        voidedDispatchId = updRow?.pickup_dispatch_id || null;
      } else {
        const reasonTxt = `[COQ_ESCALADO] Cancelado por vendedor · Saldo pendiente proveedor (${purchase.providerName})`;
        const { data: updRow, error: uErr } = await supabase
          .from('purchases')
          .update({
            status: 'rejected',
            rejection_reason: reasonTxt,
          })
          .eq('id', purchase.id)
          .select('pickup_dispatch_id')
          .maybeSingle();
        if (uErr) throw uErr;
        voidedDispatchId = updRow?.pickup_dispatch_id || null;

        await supabase.from('provider_novelties').insert({
          purchase_id: purchase.id,
          task_id: purchase.task_id || null,
          provider_id: purchase.provider_id || null,
          product_id: purchase.product_id,
          variant_label: purchase.variantLabel || null,
          novelty_type: 'rejection',
          quantity: purchase.quantity,
          unit: purchase.unit || null,
          unit_cost: Number(purchase.quantity) > 0 ? Math.round((Number(purchase.totalCost) || 0) / Number(purchase.quantity)) : 0,
          refund_amount: Number(purchase.totalCost) || 0,
          settlement_status: 'pending',
          reason: reasonTxt,
          description: 'Efectivo no devuelto por el vendedor; escalado a Tesorería CoQ.',
        });
      }

      // Sincronizar despacho padre en Recogidas (si la compra ya estaba agrupada/asignada)
      if (voidedDispatchId) {
        try {
          const [{ data: dispatchRow }, { data: activeSiblings }] = await Promise.all([
            supabase
              .from('pickup_dispatches')
              .select('id, status, delivered_at')
              .eq('id', voidedDispatchId)
              .maybeSingle(),
            supabase
              .from('purchases')
              .select('id, quantity, picked_up_quantity, purchase_unit')
              .eq('pickup_dispatch_id', voidedDispatchId)
              .is('voided_at', null)
              .neq('status', 'rejected'),
          ]);

          if (dispatchRow) {
            const dispatchPatch = buildDispatchUpdateOnPurchaseVoid(
              dispatchRow,
              activeSiblings || [],
              nowIso,
              (item) =>
                estimatePurchaseWeightKg(
                  {
                    quantity: Number(item.quantity || 0),
                    picked_up_quantity: item.picked_up_quantity ?? null,
                    purchase_unit: item.purchase_unit ?? null,
                  },
                  false
                )
            );
            if (dispatchPatch) {
              await supabase
                .from('pickup_dispatches')
                .update(dispatchPatch)
                .eq('id', voidedDispatchId);
            }
          }
        } catch (dispSyncErr) {
          console.warn('No se pudo sincronizar pickup_dispatch tras anulación:', dispSyncErr);
        }
      }

      if (purchase.task_id && !wasAlreadyRejected) {
        const { data: taskRow } = await supabase
          .from('procurement_tasks')
          .select('id, total_requested, total_purchased, unit')
          .eq('id', purchase.task_id)
          .maybeSingle();

        if (taskRow) {
          let deductQty = purchase.quantity;
          if (
            purchase.unit &&
            taskRow.unit &&
            purchase.unit.trim().toLowerCase() !== taskRow.unit.trim().toLowerCase()
          ) {
            const conv = conversions.find(
              (c) =>
                c.product_id === purchase.product_id &&
                c.from_unit === purchase.unit &&
                c.to_unit === taskRow.unit
            );
            if (conv && Number(conv.conversion_factor) > 0) {
              deductQty = purchase.quantity * Number(conv.conversion_factor);
            }
          }
          const nextPurchased = Math.max(0, Number(((taskRow.total_purchased || 0) - deductQty).toFixed(2)));
          const nextStatus =
            nextPurchased <= 0 ? 'pending' : nextPurchased >= taskRow.total_requested ? 'completed' : 'partial';

          await supabase
            .from('procurement_tasks')
            .update({ total_purchased: nextPurchased, status: nextStatus })
            .eq('id', taskRow.id);
        }
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(40);
      setCancelTargetPurchase(null);
      setShowTodayPurchasesSheet(false);
      setSelectedTask(null);
      await Promise.all([
        fetchTasks(undefined, filterCategory, selectedDate),
        selectedDate ? fetchCashBudgets(selectedDate) : Promise.resolve(),
      ]);

      showToast(
        wasAlreadyRejected
          ? resolution === 'cash_returned'
            ? 'Rechazo liquidado: efectivo devuelto al Saldo.'
            : resolution === 'credit_voided'
              ? 'Crédito de compra rechazada anulado.'
              : 'Saldo pendiente de compra rechazada enviado a Tesorería CoQ.'
          : resolution === 'cash_returned'
            ? 'Compra anulada: efectivo sumado al Saldo y tarea reabierta.'
            : resolution === 'credit_voided'
              ? 'Compra a crédito anulada y tarea reabierta.'
              : 'Saldo pendiente enviado a Tesorería CoQ y tarea reabierta.',
        'success'
      );
    } catch (err: any) {
      showToast('Error anulando compra: ' + (err?.message || err), 'error');
    } finally {
      setCancellingPurchase(false);
    }
  };

  const handleDeclareCloseCash = async () => {
    if (!activeCashBudgetObj) return;
    const declaredReturn = Math.max(0, parseFloat(declaredReturnStr || "0") || 0);

    setCashActionLoading(true);
    try {
      const { error } = await supabase
        .from("cash_budgets")
        .update({
          status: "pending_close",
          declared_return_amount: declaredReturn,
          declared_rollover_amount: 0,
        })
        .eq("id", activeCashBudgetObj.id);
      if (error) throw error;
      setShowCloseCashModal(false);
      setDeclaredReturnStr("");
      if (selectedDate) await fetchCashBudgets(selectedDate);
      (window as any).showToast?.("Cierre de caja declarado. Pendiente verificación en Compras & Caja.", "success");
    } catch (err: any) {
      showToast("Error declarando cierre de caja: " + (err?.message || err), "error");
    } finally {
      setCashActionLoading(false);
    }
  };

  const authorizedBudgetIdSet = new Set(authorizedBudgets.map((b: any) => String(b.id)));
  const buyerMovementSummary = summarizeCashMovementsForBalance(
    cashMovements.filter((m) => m.budget_id && authorizedBudgetIdSet.has(String(m.budget_id)))
  );

  const spentCash =
    buyerDayPurchases
      .filter((p: any) => (p.payment_method || 'cash') === 'cash')
      .reduce((sum: number, p: any) => sum + (Number(p.total_cost) || 0), 0) +
    buyerMovementSummary.cashExpenses -
    buyerMovementSummary.coqRecoveries;

  const creditTotal = buyerDayPurchases
    .filter((p: any) => p.payment_method === 'credit')
    .reduce((sum: number, p: any) => sum + (Number(p.total_cost) || 0), 0);

  const todayBogota = getBogotaDateString();
  const yesterdayBogota = addBogotaDays(todayBogota, -1);
  const tomorrowBogota = addBogotaDays(todayBogota, 1);
  const isFutureReadOnlyDate = Boolean(selectedDate && selectedDate > tomorrowBogota);

  const handleSelectOperationalDate = (nextDate: string) => {
    setCashBudgets([]);
    setSelectedDate(nextDate);
    setTargetDateLabel(nextDate);
    fetchTasks(undefined, filterCategory, nextDate);
    fetchCashBudgets(nextDate);
  };

  const handleSavePurchase = async () => {
    if (!selectedTask || submitLockRef.current) return;
    setFormError(null);

    // Validación de campos obligatorios con mensajes específicos
    if (!qty) {
      setFormError("Indica la cantidad de la compra");
      return;
    }
    if (!price) {
      setFormError("Indica el precio unitario");
      return;
    }
    if (isQuickProvider && !newProviderName) {
      setFormError("Indica el nombre del nuevo proveedor");
      return;
    }
    if (!isQuickProvider && !selectedProvider) {
      setFormError("Selecciona un proveedor de la lista");
      return;
    }
    if (pickupTimeMinutes === null) {
      setFormError("Selecciona una hora estimada de recogida");
      return;
    }
    if (paymentMethod === 'cash' && pendingAcceptanceBudgets.length > 0) {
      setFormError("Debes aceptar primero el efectivo entregado por Tesorería antes de registrar compras en efectivo.");
      return;
    }
    const parsedQty = parseFloat(qty);
    const parsedPrice = parseFloat(price);
    const plannedCost = (Number.isFinite(parsedQty) ? parsedQty : 0) * (Number.isFinite(parsedPrice) ? parsedPrice : 0);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0 || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setFormError("Indica una cantidad (> 0) y un precio unitario válidos.");
      return;
    }
    if (paymentMethod === 'cash') {
      const availableCash = receivedCash - spentCash;
      if (plannedCost > availableCash) {
        setFormError(
          `Saldo en efectivo insuficiente (${formatMoney(availableCash)} disponible vs ${formatMoney(plannedCost)} requerido). Solicita refuerzo o cambia a Crédito.`
        );
        return;
      }
    }
    if (isFutureReadOnlyDate) {
      setFormError("Fecha futura en modo solo consulta. Selecciona Hoy o Mañana para registrar compras.");
      return;
    }

    let providerId = selectedProvider;

    if (isQuickProvider) {
      submitLockRef.current = true;
    setSubmitting(true);
      try {
        const { data: newP, error: pErr } = await supabase
          .from("providers")
          .insert({
            name: newProviderName,
            location: newProviderLoc || "General",
            tax_id: newProviderTaxId,
            contact_phone: newProviderPhone,
            email: newProviderEmail,
            category: "PRODUCTOS",
            is_active: true,
            is_archived: false,
            is_deleted: false,
          })
          .select()
          .single();

        if (pErr) throw pErr;

        if (newP) providerId = newP.id;
      } catch (err: any) {
        reportErrorToBlackBox({
          source: 'ops',
          severity: 'error',
          module: 'ops-compras-provider-create',
          error: err,
          userId: user?.id,
          userRole: profile?.role,
        });
        setFormError("Error creando proveedor: " + err.message);
        setSubmitting(false);
        submitLockRef.current = false;
        return;
      }
    }

    submitLockRef.current = true;
    setSubmitting(true);

    try {
      const cost = parseFloat(qty) * parseFloat(price);

      // Calcular hora estimada
      let estimatedPickup = null;
      if (pickupTimeMinutes !== null) {
        const date = new Date();
        date.setMinutes(date.getMinutes() + pickupTimeMinutes);
        estimatedPickup = date.toISOString();
      }

      // 1. Guardar la compra (Modo Lluvia: sin foto obligatoria)
      const notesPayload = JSON.stringify({
        buyer_id: buyerId,
        buyer_name: buyerName,
        ...(calcOrigin ? { calc_origin: calcOrigin } : {}),
      });

      // Resolver firma del proveedor (subida a vouchers o reutilizada del mismo proveedor hoy)
      const sameDayProviderSig =
        !vendorSignatureData && providerId
          ? (taskPurchases.find(
              (p: any) =>
                p.provider_id === providerId &&
                p.voided_at == null &&
                (p.vendor_signature_url || p.vendor_signature_data)
            )?.vendor_signature_url ||
              taskPurchases.find(
                (p: any) =>
                  p.provider_id === providerId &&
                  p.voided_at == null &&
                  (p.vendor_signature_url || p.vendor_signature_data)
              )?.vendor_signature_data ||
              null)
          : null;

      let resolvedVendorSigUrl: string | null = sameDayProviderSig;
      if (vendorSignatureData) {
        resolvedVendorSigUrl = await uploadSignatureDataUrlToVouchers(
          vendorSignatureData,
          'vendor-signatures'
        );
      }

      const { error: pErr } = await supabase.from("purchases").insert({
        task_id: selectedTask.id,
        product_id: selectedTask.product_id,
        variant_label: selectedTask.variant_label,
        provider_id: providerId,
        quantity: parseFloat(qty),
        unit_price: parseFloat(price),
        total_cost: cost,
        voucher_image_url: null,
        purchase_unit: purchaseUnit,
        estimated_pickup_time: estimatedPickup,
        pickup_location:
          location ||
          newProviderLoc ||
          providers.find((p) => p.id === providerId)?.location,
        status: "pending_pickup", // Mark as pending pickup so logistics team sees it
        budget_id: activeAuthorizedBudgetId,
        payment_method: paymentMethod,
        notes: notesPayload,
        ...(vendorSignatureData ? { vendor_signature_data: vendorSignatureData } : {}),
        ...(resolvedVendorSigUrl ? { vendor_signature_url: resolvedVendorSigUrl } : {}),
      });

      if (pErr) throw pErr;

      const selectedProvObj = providers.find((p) => p.id === providerId);
      const resolvedSaveLoc = resolveBodegaAndPuesto({
        pickup_location: location || newProviderLoc || selectedProvObj?.location || null,
        provider: selectedProvObj
          ? { warehouse_location: selectedProvObj.warehouse_location, puesto: selectedProvObj.puesto }
          : null,
      });
      captureBodegaGpsSampleSilent(supabase, resolvedSaveLoc.bodegaKey);

      // 2. Actualizar la tarea (Progreso acumulado con equivalencias)
      let baseQtyToAdd = parseFloat(qty);

      // Buscar si hay una conversión para este producto y la unidad seleccionada
      const normalizedPurchaseUnit = (purchaseUnit || "").trim().toLowerCase();
      const normalizedTaskUnit = (selectedTask.unit || "").trim().toLowerCase();
      const conversion =
        normalizedPurchaseUnit !== normalizedTaskUnit
          ? conversions.find(
              (c) =>
                c.product_id === selectedTask.product_id &&
                c.from_unit === purchaseUnit &&
                c.to_unit === selectedTask.unit,
            )
          : undefined;

      if (conversion) {
        baseQtyToAdd =
          parseFloat(qty) * parseFloat(conversion.conversion_factor);
        console.log(
          `Aplicando conversión: ${qty} ${purchaseUnit} -> ${baseQtyToAdd} ${selectedTask.unit}`,
        );
      }

      const newPurchased = (selectedTask.total_purchased || 0) + baseQtyToAdd;
      const newStatus =
        newPurchased >= selectedTask.total_requested ? "completed" : "partial";

      const { error: tErr } = await supabase
        .from("procurement_tasks")
        .update({
          total_purchased: newPurchased,
          status: newStatus,
        })
        .eq("id", selectedTask.id);

      // 3. Ingesta Reactiva de Costo Promedio Ponderado Diario (PPP) en commercial_cost_matrix (SDD Escenario 386 / DT-11)
      try {
        const operationDate = selectedTask.delivery_date || selectedDate || getBogotaDateString();
        const { data: dayTaskRows } = await supabase
          .from('procurement_tasks')
          .select('id')
          .eq('product_id', selectedTask.product_id)
          .eq('delivery_date', operationDate);
        const dayTaskIds = (dayTaskRows || []).map(r => r.id);
        if (dayTaskIds.length > 0) {
          const { data: dayPurchases } = await supabase
            .from('purchases')
            .select('quantity, unit_price, total_cost')
            .eq('product_id', selectedTask.product_id)
            .in('task_id', dayTaskIds);
          let sumTotalCost = 0;
          let sumQuantity = 0;
          (dayPurchases || []).forEach(pur => {
            const q = Number(pur.quantity) || 0;
            const uPrice = Number(pur.unit_price) || 0;
            const tCost = Number(pur.total_cost) || (q * uPrice);
            if (q > 0 && tCost > 0) {
              sumQuantity += q;
              sumTotalCost += tCost;
            }
          });
          if (sumQuantity > 0 && sumTotalCost > 0) {
            const pppCost = Math.round((sumTotalCost / sumQuantity) * 100) / 100;
            await supabase.from('commercial_cost_matrix').upsert({
              product_id: selectedTask.product_id,
              manual_cost: pppCost,
              is_active: true,
              updated_at: new Date().toISOString()
            }, { onConflict: 'product_id' });
          }
        }
      } catch (pppErr) {
        console.warn('Aviso al sincronizar PPP diario en commercial_cost_matrix (DT-11):', pppErr);
      }

      if (typeof navigator !== "undefined") navigator.vibrate?.(40);
      const nextBalance = receivedCash - (spentCash + (paymentMethod === 'cash' ? cost : 0));
      showToast(
        `Compra registrada. Saldo en mano: ${formatMoney(nextBalance)}`,
        "success"
      );

      setSelectedTask(prev => prev ? { ...prev, total_purchased: newPurchased, status: newStatus } : null);
      setPurchaseSuccess(true);
      fetchTasks(undefined, filterCategoryRef.current, selectedDateRef.current || selectedDate, { silent: true });
      fetchProviders();
      if (selectedDate) fetchCashBudgets(selectedDate);
      setTimeout(() => {
        resetForm();
        setSelectedTask(null);
      }, 600);
    } catch (e: any) {
      reportErrorToBlackBox({
        source: 'ops',
        severity: 'error',
        module: 'ops-compras-register-purchase',
        error: e,
        userId: user?.id,
        userRole: profile?.role,
      });
      showToast("Error: " + (e?.message || e), "error");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCloseShortfall = async (item: ProcurementTask) => {
    try {
      const taskNovs = novelties.filter(n => n.task_id === item.id);
      for (const n of taskNovs) {
        await resolvePurchaseNovelty({ id: n.purchase_id, task_id: item.id, ...n }, 'closed_with_shortfall');
      }
      
      const { error } = await supabase
        .from("procurement_tasks")
        .update({
          total_requested: item.total_purchased,
          status: "completed"
        })
        .eq("id", item.id);
      if (error) throw error;

      showToast("Faltante cerrado con éxito.", "success");
      fetchTasks(undefined, filterCategory, selectedDate);
    } catch (e: any) {
      showToast("Error cerrando faltante: " + e.message, "error");
    }
  };

  // Helper Fecha
  const todayYMD = getBogotaDateString();

  // Agrupación Jerárquica Canónica (Escenario 518: Espejo 1:1 Planilla ↔ /ops/compras + Cumplimiento Agregado)
  type BuyerCardGroup = PureBuyerCardGroup<ProcurementTask & { sublist?: string; demanda_neta?: number; a_comprar?: number }>;

  const buildGroupsForTasks = (sourceTasks: ProcurementTask[]): BuyerCardGroup[] => {
    const providerBodegaMap: Record<string, number> = {};
    sourceTasks.forEach((t) => {
      const baseKey = t.parent_id || t.product_id;
      if (providerBodegaMap[baseKey] !== undefined) return;
      const gNorm = normalizeProviderText(t.parent_name || t.product_name);
      const matchedProv = providers.find((p) => {
        const pNorm = normalizeProviderText(p.product || "");
        return pNorm && (gNorm.includes(pNorm) || pNorm.includes(gNorm));
      });
      if (matchedProv?.warehouse_location) {
        const num = parseInt(String(matchedProv.warehouse_location).replace(/[^0-9]/g, ""), 10);
        if (!Number.isNaN(num)) providerBodegaMap[baseKey] = num;
      }
    });

    return buildBuyerCardGroups({
      tasks: sourceTasks.map((t) => ({
        ...t,
        sublist: t.category,
        demanda_neta: t.raw_order_qty ?? t.total_requested,
        a_comprar: t.meta_neteo ?? t.total_requested,
      })),
      catalogMembersByFamily,
      stockMap,
      catalogById,
      sortMode,
      routeRankMap,
      providerBodegaMap,
    });
  };

  const normBuyerStr = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

  // Estadísticas y universo dinámico de Sublistas de Compra
  const dynamicCategories = useMemo(() => {
    const base = [
      "DESPENSA",
      "FRUTA SELECCIONADA",
      "HORTALIZA SELECCIONADA",
      "PEDIDOS GINGER",
      "PEDIDOS JULIO",
      "PEDIDOS NELSON",
      "PLATANOS",
      "TOMATE",
      "TUBERCULOS - PAPA",
      "VERDURAS",
    ];
    const set = new Set<string>(base);
    Object.keys(sublistAssignments).forEach((k) => {
      if (k && k.trim()) set.add(k.trim());
    });
    tasks.forEach((t) => {
      if (t.category && t.category.trim()) set.add(t.category.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "es"));
  }, [sublistAssignments, tasks]);

  const customPerms = (profile?.custom_permissions || []).filter((p: string) => p && !p.startsWith('-')).map((p: string) => p.replace(/^\+/, ''));
  const hasCategoryRestrictions = customPerms.some(p => p.startsWith('ops.compras.category:'));
  const customPermsAllowedCategories = useMemo(() => {
    if (!hasCategoryRestrictions) return dynamicCategories;
    return dynamicCategories.filter(cat =>
      customPerms.includes(`ops.compras.category:${cat}`) ||
      customPerms.includes(`ops.compras.category:${cat.toUpperCase()}`) ||
      customPerms.includes(`ops.compras.category:${cat.toLowerCase()}`) ||
      customPerms.includes('*') ||
      customPerms.includes('ops.compras') ||
      customPerms.includes('ops.compras.*')
    );
  }, [dynamicCategories, hasCategoryRestrictions, customPerms]);

  const assignedSublistsForBuyer = useMemo(() => {
    if (!buyerId && !buyerName) return [] as string[];
    const normName = normBuyerStr(buyerName);
    const matched = Object.entries(sublistAssignments)
      .filter(([, v]) =>
        (buyerId && v?.buyer_id === buyerId) ||
        (normName && normBuyerStr(v?.buyer_name || '') === normName)
      )
      .map(([k]) => k);
    return hasCategoryRestrictions
      ? matched.filter((c) => customPermsAllowedCategories.includes(c))
      : matched;
  }, [sublistAssignments, buyerId, buyerName, hasCategoryRestrictions, customPermsAllowedCategories]);

  const isSupervisorOrAdmin =
    ['admin', 'sys_admin', 'web_admin'].includes(profile?.role || '') ||
    (['COORDINADOR DE OPERACIONES', 'LIDER DE INVENTARIO', 'operations'].includes(profile?.role || '') &&
      assignedSublistsForBuyer.length === 0);

  const allowedCategories = useMemo(() => {
    if (hasCategoryRestrictions) return customPermsAllowedCategories;
    if (!isSupervisorOrAdmin && assignedSublistsForBuyer.length > 0) {
      return dynamicCategories.filter((cat) => assignedSublistsForBuyer.includes(cat));
    }
    return dynamicCategories;
  }, [hasCategoryRestrictions, customPermsAllowedCategories, isSupervisorOrAdmin, assignedSublistsForBuyer, dynamicCategories]);

  const buyerGroupsForSelector = useMemo(() => {
    const groups = new Map<string, { key: string; label: string; shortName: string; sublists: string[] }>();
    const unassignedSublists: string[] = [];

    allowedCategories.forEach((cat) => {
      const entry = sublistAssignments[cat];
      const bName = (entry?.buyer_name || '').trim();
      const bId = entry?.buyer_id || null;
      if (!bId && (!bName || bName === 'Sin asignar')) {
        unassignedSublists.push(cat);
        return;
      }
      const key = bId || `name:${normBuyerStr(bName)}`;
      const tokens = bName.split(/\s+/).filter(Boolean);
      const shortName = tokens.length >= 3 ? tokens.slice(2).join(' ') : (tokens[0] || bName);
      if (!groups.has(key)) {
        groups.set(key, { key, label: bName || 'Comprador', shortName, sublists: [cat] });
      } else {
        groups.get(key)!.sublists.push(cat);
      }
    });

    const out = Array.from(groups.values()).sort((a, b) => a.shortName.localeCompare(b.shortName, 'es'));
    if (unassignedSublists.length > 0) {
      out.push({
        key: 'UNASSIGNED',
        label: 'Sin asignar',
        shortName: 'Sin asignar',
        sublists: unassignedSublists,
      });
    }
    return out;
  }, [allowedCategories, sublistAssignments]);

  const visibleTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (!allowedCategories.includes(t.category)) return false;

      if (!isSupervisorOrAdmin && assignedSublistsForBuyer.length > 0) {
        if (filterCategory === '__MY_ALL__' || filterCategory === '' || filterCategory === 'Ver Todo') {
          return assignedSublistsForBuyer.includes(t.category);
        }
        return t.category === filterCategory;
      }

      if (isSupervisorOrAdmin && selectedBuyerFilter !== 'ALL') {
        const activeBuyerGroup = buyerGroupsForSelector.find((g) => g.key === selectedBuyerFilter);
        if (activeBuyerGroup && !activeBuyerGroup.sublists.includes(t.category)) {
          return false;
        }
      }

      if (filterCategory && filterCategory !== 'Ver Todo' && filterCategory !== '__MY_ALL__') {
        return t.category === filterCategory;
      }
      return true;
    });
  }, [tasks, allowedCategories, isSupervisorOrAdmin, assignedSublistsForBuyer, filterCategory, selectedBuyerFilter, buyerGroupsForSelector]);

  const sortedGroups = useMemo(
    () => buildGroupsForTasks(visibleTasks),
    [visibleTasks, catalogMembersByFamily, stockMap, catalogById, providers, sortMode, routeRankMap]
  );

  const allSortedGroups = useMemo(
    () => buildGroupsForTasks(tasks),
    [tasks, catalogMembersByFamily, stockMap, catalogById, providers, sortMode, routeRankMap]
  );

  const activeToBuyGroups = useMemo(
    () => sortedGroups.filter((g) => !g.isCoveredByStock),
    [sortedGroups]
  );

  const displayedGroups = useMemo(() => {
    if (urgentSeverityByProduct.size === 0) return activeToBuyGroups;
    return [...activeToBuyGroups].sort((a, b) => {
      const sevA = urgentSeverityByProduct.get(a.product_id);
      const sevB = urgentSeverityByProduct.get(b.product_id);
      const scoreA = sevA === 'red' ? 0 : sevA === 'amber' ? 1 : 2;
      const scoreB = sevB === 'red' ? 0 : sevB === 'amber' ? 1 : 2;
      return scoreA - scoreB;
    });
  }, [activeToBuyGroups, urgentSeverityByProduct]);

  // Cálculos de Gamificación y Dashboard (exclusivamente sobre grupos Por Comprar)
  const completedTasks = activeToBuyGroups.filter((g) => g.status === "completed").length;
  const partialTasks = activeToBuyGroups.filter((g) => g.status === "partial").length;
  const pendingTasks = activeToBuyGroups.filter((g) => g.status === "pending").length;
  const totalProgress =
    activeToBuyGroups.length > 0 ? (completedTasks / activeToBuyGroups.length) * 100 : (tasks.length > 0 ? 100 : 0);
  const noveltyCount = novelties.length;
  const rejectionCount = novelties.filter(n => n.novelty_type === 'rejection').length;

  // Enforce category restrictions (custom_permissions first, then CEO sublist assignments with __MY_ALL__ support)
  useEffect(() => {
    if (!profile) return;
    if (!isSupervisorOrAdmin && assignedSublistsForBuyer.length > 0) {
      if (
        !filterCategory ||
        filterCategory === 'Ver Todo' ||
        (filterCategory !== '__MY_ALL__' && !assignedSublistsForBuyer.includes(filterCategory))
      ) {
        setFilterCategory('__MY_ALL__');
      }
      return;
    }
    if (hasCategoryRestrictions && customPermsAllowedCategories.length > 0) {
      if (
        !filterCategory ||
        filterCategory === 'Ver Todo' ||
        (filterCategory !== '__MY_ALL__' && !customPermsAllowedCategories.includes(filterCategory))
      ) {
        setFilterCategory(customPermsAllowedCategories[0]);
      }
    }
  }, [profile, filterCategory, assignedSublistsForBuyer, isSupervisorOrAdmin, hasCategoryRestrictions, customPermsAllowedCategories]);

  const categoryStats = allowedCategories.map((cat) => {
    const catGroups = allSortedGroups.filter((g) => g.category === cat && !g.isCoveredByStock);
    const completed = catGroups.filter((g) => g.status === "completed").length;
    const percentage =
      catGroups.length > 0 ? Math.round((completed / catGroups.length) * 100) : 0;
    return { name: cat as string, percentage, count: catGroups.length };
  });
  const currentCategoryStat =
    filterCategory && filterCategory !== "Ver Todo" && filterCategory !== "__MY_ALL__"
      ? categoryStats.find(s => s.name === filterCategory)
      : { percentage: Math.round(totalProgress), count: activeToBuyGroups.length };
    
  const currentProgress = currentCategoryStat ? currentCategoryStat.percentage : 0;
  
  const prevProgressRef = useRef(0);
  
  useEffect(() => {
    if (currentProgress === 100 && prevProgressRef.current < 100 && tasks.length > 0) {
      setTimeout(async () => {
        const { default: confetti } = await import("canvas-confetti");
        confetti({
          particleCount: 150,
          spread: 70,
          origin: { y: 0.6 },
          zIndex: 9999
        });
      }, 300);
    }
    prevProgressRef.current = currentProgress;
}, [currentProgress, tasks.length]);

  return (
    <div style={{ padding: "1rem", paddingBottom: "5rem", overflowX: "clip" }}>
      {/* Ocultar Barra de Scroll (Estilo App Nativa) y Estilos de Impresión */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
                ::-webkit-scrollbar { width: 0 !important; display: none; }
                html, body { -ms-overflow-style: none; scrollbar-width: none; }

                /* Ocultar flechas de input number */
                input[type=number]::-webkit-inner-spin-button, 
                input[type=number]::-webkit-outer-spin-button { 
                    -webkit-appearance: none; 
                    margin: 0; 
                }
                input[type=number] {
                    -moz-appearance: textfield;
                }

                    .print-only {
                        display: none !important;
                    }

                @keyframes pulse {
                    0% { opacity: 1; transform: scale(1); }
                    50% { opacity: 0.6; transform: scale(0.98); }
                    100% { opacity: 1; transform: scale(1); }
                }

                @keyframes pulse-red {
                    0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); }
                    50% { transform: scale(1.03); box-shadow: 0 0 0 6px rgba(239, 68, 68, 0); }
                }

                @keyframes pulse-rejection-soft {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.82; }
                }

                @keyframes pulse-orange {
                    0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.4); }
                    50% { transform: scale(1.03); box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
                }

                @keyframes pulse-yellow {
                    0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(234, 179, 8, 0.4); }
                    50% { transform: scale(1.03); box-shadow: 0 0 0 6px rgba(234, 179, 8, 0); }
                }


                @media print {
                    header, nav, footer, .no-print { 
                        display: none !important; 
                    }
                    .print-only {
                        display: block !important;
                    }
                    body {
                        background-color: white !important;
                        color: black !important;
                    }
                    .print-container {
                        display: block !important;
                        padding: 20px !important;
                    }
                    .card-op {
                        display: none !important; /* Hide cards in print, use table instead */
                    }
                    .ops-theme-wrapper {
                        background-color: white !important;
                    }
                    main {
                        padding-bottom: 0 !important;
                    }
                    table {
                        width: 100%;
                        border-collapse: collapse;
                        margin-top: 20px;
                    }
                    th, td {
                        border: 1px solid #000;
                        padding: 8px;
                        text-align: left;
                        font-size: 10pt;
                    }
                    th {
                        background-color: #eee !important;
                        -webkit-print-color-adjust: exact;
                    }
                }
            `,
        }}
      />

      {/* Unified 52px Mobile-First Sticky HUD */}
      {(() => {
        let hudReceived = receivedCash;
        let hudSpent = spentCash;
        let hudCredit = creditTotal;
        let hudPendingAcceptanceAmount = myPendingAcceptanceAmount;
        let hudHasPendingAcceptance = myPendingAcceptanceAmount > 0;

        if (isSupervisorOrAdmin) {
          const liveDayPurchases = filterLivePurchases(taskPurchases);
          let scopedBudgets: any[] = [];
          let scopedPurchases: any[] = [];

          if (selectedBuyerFilter === 'ALL') {
            scopedBudgets = cashBudgets;
            scopedPurchases = liveDayPurchases;
          } else if (selectedBuyerFilter !== 'UNASSIGNED') {
            const activeBg = buyerGroupsForSelector.find((g) => g.key === selectedBuyerFilter);
            const targetNameNorm = activeBg ? normBuyerStr(activeBg.label) : '';
            const isNameKey = selectedBuyerFilter.startsWith('name:');
            const nameKeyToken = isNameKey ? selectedBuyerFilter.slice(5) : targetNameNorm;

            scopedBudgets = cashBudgets.filter((b: any) => {
              const parsed = parseBuyerNotes(b.notes);
              if (!isNameKey && b.buyer_id && String(b.buyer_id) === selectedBuyerFilter) return true;
              if (!isNameKey && parsed.buyer_id && String(parsed.buyer_id) === selectedBuyerFilter) return true;
              const bName = normBuyerStr(b.buyer_name || parsed.buyer_name || '');
              return Boolean(bName && nameKeyToken && bName === nameKeyToken);
            });
            const scopedBudgetIds = new Set(scopedBudgets.map((b: any) => String(b.id)));
            scopedPurchases = liveDayPurchases.filter((p: any) => {
              const parsed = parseBuyerNotes(p.notes);
              if (!isNameKey && parsed.buyer_id && String(parsed.buyer_id) === selectedBuyerFilter) return true;
              if (p.budget_id && scopedBudgetIds.has(String(p.budget_id))) return true;
              const pName = normBuyerStr(parsed.buyer_name || '');
              return Boolean(pName && nameKeyToken && pName === nameKeyToken);
            });
          }

          const scopedAuthorized = scopedBudgets.filter((b: any) => isActiveCashBudgetStatus(b.status));
          const scopedPending = scopedBudgets.filter((b: any) => b.status === 'pending_acceptance');
          hudPendingAcceptanceAmount = scopedPending.reduce(
            (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
            0
          );
          hudHasPendingAcceptance = hudPendingAcceptanceAmount > 0;
          hudReceived = scopedAuthorized.reduce(
            (sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0),
            0
          );
          hudSpent = scopedPurchases
            .filter((p: any) => (p.payment_method || 'cash') === 'cash')
            .reduce((sum: number, p: any) => sum + (Number(p.total_cost) || 0), 0);
          hudCredit = scopedPurchases
            .filter((p: any) => p.payment_method === 'credit')
            .reduce((sum: number, p: any) => sum + (Number(p.total_cost) || 0), 0);
        }

        const expectedHandCash = hudReceived - hudSpent;
        const activeCancellableCount = buyerDayPurchases.filter(isPurchaseResolvableForCancel).length;
        const nextSortMode: Record<BuyerSortMode, BuyerSortMode> = {
          route: "alerts",
          alerts: "alpha",
          alpha: "route",
        };
        const sortLabelMap: Record<BuyerSortMode, string> = {
          route: "Mi Ruta",
          alerts: "Alertas",
          alpha: "A-Z",
        };
        const activeBuyerLabel = !isSupervisorOrAdmin
          ? (buyerName || 'Mis Listas')
          : selectedBuyerFilter === 'ALL'
            ? 'Todos los compradores'
            : (buyerGroupsForSelector.find((g) => g.key === selectedBuyerFilter)?.label || 'Comprador');
        const activeScopeLabel =
          filterCategory && filterCategory !== 'Ver Todo' && filterCategory !== '__MY_ALL__'
            ? filterCategory
            : activeBuyerLabel;

        return (
          <div className="ops-compras-sticky-shell no-print">
            <style>{`
              .ops-compras-sticky-shell {
                position: sticky;
                top: 0;
                z-index: 50;
                margin: -1rem -1rem 0.75rem -1rem;
                background-color: var(--ops-hud-bg, #070B12);
                border-bottom: 1.5px solid var(--ops-border, #22354c);
              }
              .ops-compras-sticky-subbar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 0.35rem 0.85rem;
                background-color: var(--ops-surface, #121d2d);
                border-top: 1px solid var(--ops-border, #22354c);
              }
              @media (min-width: 768px) {
                .ops-compras-sticky-shell {
                  top: 63px;
                }
                .ops-compras-sticky-subbar {
                  padding: 0.4rem 1.25rem;
                }
              }
            `}</style>
            <OpsMobileHudBar
              sticky={false}
              primaryLabel="Saldo"
              primaryValue={formatMoney(expectedHandCash)}
              primaryAccent={expectedHandCash < 0 ? 'red' : 'green'}
              secondaryTelemetry={
                hudHasPendingAcceptance
                  ? `Por aceptar: ${formatMoney(hudPendingAcceptanceAmount)}${hudCredit > 0 ? ` · Créd: ${formatMoney(hudCredit)}` : ''}`
                  : hudCredit > 0
                    ? `Créd: ${formatMoney(hudCredit)}`
                    : hudReceived > 0
                      ? `Base: ${formatMoney(hudReceived)}`
                      : 'Sin caja hoy'
              }
              onPrimaryClick={() => setShowTodayPurchasesSheet(true)}
              completed={completedTasks}
              total={activeToBuyGroups.length}
              menuBadgeCount={pendingAcceptanceBudgets.length + noveltyCount}
              desktopExtra={
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <button
                    type="button"
                    onClick={() => handleSelectOperationalDate(yesterdayBogota)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: selectedDate === yesterdayBogota ? '1.5px solid #94A3B8' : '1px solid var(--ops-border, #22354c)',
                      backgroundColor: selectedDate === yesterdayBogota ? 'rgba(148, 163, 184, 0.16)' : 'var(--ops-chip-bg, #111927)',
                      color: selectedDate === yesterdayBogota ? '#F1F5F9' : 'var(--ops-text-secondary, #CBD5E1)',
                      cursor: 'pointer',
                    }}
                  >
                    Ayer
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectOperationalDate(todayBogota)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: selectedDate === todayBogota ? '1.5px solid var(--ops-primary, #10B981)' : '1px solid var(--ops-border, #22354c)',
                      backgroundColor: selectedDate === todayBogota ? 'rgba(16, 185, 129, 0.16)' : 'var(--ops-chip-bg, #111927)',
                      color: selectedDate === todayBogota ? 'var(--ops-text-stock, #34D399)' : 'var(--ops-text-secondary, #CBD5E1)',
                      cursor: 'pointer',
                    }}
                  >
                    Hoy
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectOperationalDate(tomorrowBogota)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: selectedDate === tomorrowBogota ? '1.5px solid var(--ops-card-partial-accent, #F59E0B)' : '1px solid var(--ops-border, #22354c)',
                      backgroundColor: selectedDate === tomorrowBogota ? 'var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.16))' : 'var(--ops-chip-bg, #111927)',
                      color: selectedDate === tomorrowBogota ? 'var(--ops-pill-partial-text, #FDE68A)' : 'var(--ops-text-secondary, #CBD5E1)',
                      cursor: 'pointer',
                    }}
                  >
                    Mañana
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTodayPurchasesSheet(true)}
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 800,
                      padding: '6px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--ops-border, #22354c)',
                      backgroundColor: 'var(--ops-chip-bg, #111927)',
                      color: 'var(--ops-text, #F9FAFB)',
                      cursor: 'pointer',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    Mis Compras ({activeCancellableCount})
                  </button>
                </div>
              }
              onOpenMenu={() => setShowMenuSheet(true)}
            />
            {!loading && tasks.length > 0 && (
              <div className="ops-compras-sticky-subbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                  <button
                    type="button"
                    onClick={() => handleSelectOperationalDate(selectedDate === tomorrowBogota ? todayBogota : tomorrowBogota)}
                    title="Tocar para cambiar entre Hoy y Mañana"
                    style={{
                      minHeight: '30px',
                      padding: '0 8px',
                      borderRadius: '7px',
                      border: selectedDate === tomorrowBogota
                        ? '1px solid var(--ops-card-partial-accent, #F59E0B)'
                        : '1px solid var(--ops-primary, #10B981)',
                      backgroundColor: selectedDate === tomorrowBogota
                        ? 'var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.16))'
                        : 'rgba(16, 185, 129, 0.16)',
                      color: selectedDate === tomorrowBogota
                        ? 'var(--ops-pill-partial-text, #FDE68A)'
                        : 'var(--ops-text-stock, #34D399)',
                      fontSize: '0.72rem',
                      fontWeight: 900,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    {selectedDate === todayBogota ? 'Hoy' : selectedDate === tomorrowBogota ? 'Mañana' : selectedDate}
                  </button>
                  <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--ops-text-secondary, #CBD5E1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    Foco: <strong style={{ color: 'var(--ops-text, #F9FAFB)' }}>{activeScopeLabel}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSortMode(nextSortMode[sortMode])}
                  title="Cambiar orden de la lista"
                  style={{
                    minHeight: '36px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--ops-border, #22354c)',
                    backgroundColor: 'var(--ops-chip-bg, #111927)',
                    color: 'var(--ops-text, #F9FAFB)',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  <ArrowUpDown size={14} color="var(--ops-primary, #10B981)" />
                  <span>{sortLabelMap[sortMode]}</span>
                </button>
              </div>
            )}
            {isFutureReadOnlyDate && (
              <div
                style={{
                  margin: '0.35rem 0.85rem 0.5rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '0.5rem 0.75rem',
                  borderRadius: '10px',
                  backgroundColor: 'var(--ops-pill-pending-bg)',
                  border: '1px solid var(--ops-card-pending-border)',
                  color: 'var(--ops-pill-pending-text)',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                }}
              >
                <Info size={14} /> Modo Consulta ({formatDateFriendly(selectedDate)}) — Abre ☰ para volver a Hoy o Mañana.
              </div>
            )}
          </div>
        );
      })()}

      {/* Selector de Listas Agrupado por Comprador */}
      <div className="no-print" style={{ marginBottom: "1rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
        {!isSupervisorOrAdmin && assignedSublistsForBuyer.length > 0 ? (
          /* Vista Comprador: Mis Listas (Todas) + píldoras solo de sus sublistas asignadas */
          <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", overflowX: "auto", paddingBottom: "2px" }}>
            <button
              type="button"
              onClick={() => setFilterCategory('__MY_ALL__')}
              style={{
                padding: "0.48rem 0.85rem",
                borderRadius: "10px",
                border: filterCategory === '__MY_ALL__' || filterCategory === '' || filterCategory === 'Ver Todo'
                  ? "1.5px solid var(--ops-primary)"
                  : "1px solid var(--ops-border)",
                backgroundColor: filterCategory === '__MY_ALL__' || filterCategory === '' || filterCategory === 'Ver Todo'
                  ? "rgba(16, 185, 129, 0.16)"
                  : "var(--ops-surface)",
                color: filterCategory === '__MY_ALL__' || filterCategory === '' || filterCategory === 'Ver Todo'
                  ? "var(--ops-primary)"
                  : "var(--ops-text-muted)",
                fontSize: "0.76rem",
                fontWeight: "800",
                cursor: "pointer",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              Mis Listas ({assignedSublistsForBuyer.length})
            </button>
            {assignedSublistsForBuyer.map((cat) => {
              const stat = categoryStats.find((s) => s.name === cat);
              const isActive = filterCategory === cat;
              const pct = stat?.percentage ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilterCategory(cat)}
                  style={{
                    padding: "0.48rem 0.8rem",
                    borderRadius: "10px",
                    border: isActive
                      ? "1.5px solid var(--ops-primary)"
                      : pct === 100
                        ? "1px solid rgba(16, 185, 129, 0.5)"
                        : "1px solid var(--ops-border)",
                    backgroundColor: isActive ? "rgba(16, 185, 129, 0.16)" : "var(--ops-surface)",
                    color: isActive ? "var(--ops-text)" : pct === 100 ? "#10B981" : "var(--ops-text-muted)",
                    fontSize: "0.74rem",
                    fontWeight: "700",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <span>{cat}</span>
                  <span style={{ fontSize: "0.68rem", fontWeight: "900", opacity: 0.85 }}>
                    {pct}%
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          /* Vista Admin / Supervisor: Nivel 1 por Comprador + Nivel 2 Sublistas del comprador activo */
          <>
            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", overflowX: "auto", paddingBottom: "2px" }}>
              {!hasCategoryRestrictions && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBuyerFilter('ALL');
                    setFilterCategory('Ver Todo');
                  }}
                  style={{
                    padding: "0.46rem 0.85rem",
                    borderRadius: "10px",
                    border: selectedBuyerFilter === 'ALL' ? "1.5px solid var(--ops-primary)" : "1px solid var(--ops-border)",
                    backgroundColor: selectedBuyerFilter === 'ALL' ? "rgba(16, 185, 129, 0.16)" : "var(--ops-surface)",
                    color: selectedBuyerFilter === 'ALL' ? "var(--ops-primary)" : "var(--ops-text-muted)",
                    fontSize: "0.75rem",
                    fontWeight: "800",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <List size={13} /> Ver Todo ({allowedCategories.filter(cat => tasks.some(t => t.category === cat)).length})
                </button>
              )}
              {buyerGroupsForSelector.map((bg) => {
                const isActive = selectedBuyerFilter === bg.key;
                return (
                  <button
                    key={bg.key}
                    type="button"
                    onClick={() => {
                      setSelectedBuyerFilter(bg.key);
                      setFilterCategory('Ver Todo');
                    }}
                    title={bg.label}
                    style={{
                      padding: "0.46rem 0.85rem",
                      borderRadius: "10px",
                      border: isActive ? "1.5px solid var(--ops-primary)" : "1px solid var(--ops-border)",
                      backgroundColor: isActive ? "rgba(16, 185, 129, 0.16)" : "var(--ops-surface)",
                      color: isActive ? "var(--ops-text)" : "var(--ops-text-muted)",
                      fontSize: "0.75rem",
                      fontWeight: "800",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                    }}
                  >
                    <User size={12} />
                    <span>{bg.shortName}</span>
                    <span style={{ fontSize: "0.68rem", opacity: 0.75 }}>
                      ({bg.sublists.filter((cat) => tasks.some((t) => t.category === cat)).length})
                    </span>
                  </button>
                );
              })}
            </div>

            {(() => {
              const activeOrderCategories = new Set(tasks.map((t) => t.category).filter(Boolean));
              const rawSublistsInScope = selectedBuyerFilter === 'ALL'
                ? allowedCategories
                : (buyerGroupsForSelector.find((g) => g.key === selectedBuyerFilter)?.sublists || allowedCategories);
              const sublistsInScope = rawSublistsInScope.filter(
                (cat) => activeOrderCategories.has(cat) || filterCategory === cat
              );
              if (sublistsInScope.length === 0) return null;
              if (sublistsInScope.length <= 1 && selectedBuyerFilter !== 'ALL') return null;
              return (
                <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", overflowX: "auto", paddingBottom: "2px" }}>
                  {selectedBuyerFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setFilterCategory('Ver Todo')}
                      style={{
                        padding: "0.35rem 0.65rem",
                        borderRadius: "8px",
                        border: !filterCategory || filterCategory === 'Ver Todo' ? "1px solid var(--ops-primary)" : "1px solid var(--ops-border)",
                        backgroundColor: !filterCategory || filterCategory === 'Ver Todo' ? "rgba(16, 185, 129, 0.14)" : "transparent",
                        color: !filterCategory || filterCategory === 'Ver Todo' ? "var(--ops-primary)" : "var(--ops-text-muted)",
                        fontSize: "0.7rem",
                        fontWeight: "800",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                      }}
                    >
                      Todas ({sublistsInScope.length})
                    </button>
                  )}
                  {sublistsInScope.map((cat) => {
                    const stat = categoryStats.find((s) => s.name === cat);
                    const isActive = filterCategory === cat;
                    const pct = stat?.percentage ?? 0;
                    const count = stat?.count ?? 0;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setFilterCategory(cat)}
                        style={{
                          padding: "0.35rem 0.68rem",
                          borderRadius: "8px",
                          border: isActive
                            ? "1px solid var(--ops-primary)"
                            : pct === 100
                              ? "1px solid rgba(16, 185, 129, 0.45)"
                              : "1px solid var(--ops-border)",
                          backgroundColor: isActive ? "rgba(16, 185, 129, 0.14)" : "transparent",
                          color: isActive ? "var(--ops-text)" : pct === 100 ? "#10B981" : "var(--ops-text-muted)",
                          fontSize: "0.7rem",
                          fontWeight: "700",
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                        }}
                      >
                        <span>{cat}</span>
                        <span style={{ fontSize: "0.65rem", opacity: 0.8 }}>
                          {count > 0 ? `${pct}%` : "0"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </>
        )}
      </div>

      {/* Print-Only Table Section */}
      <div className="print-only">
        <h1 style={{ textAlign: "center" }}>Lista de Compras - Logistics Pro</h1>
        <p style={{ textAlign: "center" }}>
          Fecha de Entrega: {formatDateFriendly(targetDateLabel)}
        </p>
        <table>
          <thead>
            <tr>
              <th style={{ width: "40px" }}>[ ]</th>
              <th>Producto</th>
              <th>Variante</th>
              <th>Categoría</th>
              <th>Cantidad</th>
              <th>Unidad</th>
            </tr>
          </thead>
          <tbody>
            {visibleTasks.map((task) => (
                <tr key={task.id}>
                  <td></td>
                  <td>{task.accounting_id ? `#${task.accounting_id} ` : ""}{task.product_name}</td>
                  <td>{task.variant_label || "-"}</td>
                  <td>{task.category}</td>
                  <td>
                    {Math.max(0, (task.meta_neteo ?? task.total_requested) - task.total_purchased).toFixed(2)}
                  </td>
                  <td>{task.unit}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {(() => {
        const openTaskForPurchase = (task: ProcurementTask, familyRemaining?: number) => {
          const targetRemaining =
            familyRemaining !== undefined
              ? familyRemaining
              : Math.max(0, (task.meta_neteo ?? task.total_requested) - (task.total_purchased || 0));
          setSelectedTask(task);
          setPickupTimeMinutes(0);
          setModalTargetQty(targetRemaining);
          setShowPickupTimeOptions(false);
          if (familyRemaining !== undefined) {
            setQty(familyRemaining > 0 ? String(familyRemaining) : "");
          } else {
            setQty(targetRemaining > 0 ? String(targetRemaining) : "");
          }
          setPurchaseUnit(resolveBaseUnit(task.unit));
          resetCalcState();
        };

        const providerLocationByProductId = new Map<string, string>();
        for (const g of displayedGroups) {
          const refItem = g.items[0];
          if (!refItem) continue;
          const matchedProv = providers.find((p) => getProviderMatchScore(p, refItem) > 0);
          if (matchedProv) {
            const loc = [
              matchedProv.warehouse_location ? `B${matchedProv.warehouse_location}` : null,
              matchedProv.puesto ? `P${matchedProv.puesto}` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            if (loc) providerLocationByProductId.set(g.product_id, loc);
          }
        }

        return (
          <>
            <OpsAndonStrip
              alerts={andonAlerts}
              onResolveOrSnooze={resolveOrSnoozeAndon}
              compact
            />
            {pendingAcceptanceBudgets.length > 0 && (
              <div
                className="no-print"
                style={{
                  marginBottom: "0.65rem",
                  padding: "0.9rem 1rem",
                  borderRadius: "12px",
                  backgroundColor: "rgba(245, 158, 11, 0.14)",
                  border: "2px solid #F59E0B",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.65rem",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 900, color: "#FBBF24", display: "flex", alignItems: "center", gap: "6px" }}>
                    <AlertTriangle size={16} /> Efectivo pendiente de aceptación ({formatMoney(myPendingAcceptanceAmount)})
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "var(--ops-text)", marginTop: "2px" }}>
                    Confirma cada entrega física recibida para sumarla a tu Saldo en Mano y habilitar compras en efectivo.
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  {pendingAcceptanceBudgets.map((pb: any) => {
                    const pbAmount = (Number(pb.amount) || 0) + (Number(pb.rollover_in_amount) || 0);
                    return (
                      <div
                        key={pb.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: "0.5rem",
                          padding: "0.5rem 0.65rem",
                          borderRadius: "10px",
                          backgroundColor: "rgba(15, 23, 42, 0.35)",
                          border: "1px solid rgba(245, 158, 11, 0.35)",
                        }}
                      >
                        <div style={{ fontSize: "0.78rem", color: "var(--ops-text)" }}>
                          Entrega asignada: <strong>{formatMoney(Number(pb.amount) || 0)}</strong>
                          {(Number(pb.rollover_in_amount) || 0) > 0 && (
                            <> + arrastre <strong>{formatMoney(Number(pb.rollover_in_amount) || 0)}</strong></>
                          )}
                        </div>
                        <VendorSignaturePad
                          value={buyerAcceptSignatureByBudgetId[pb.id] || null}
                          onChange={(val) =>
                            setBuyerAcceptSignatureByBudgetId((prev) => ({ ...prev, [pb.id]: val }))
                          }
                          disabled={cashActionLoading}
                          defaultOpen={true}
                          capturedLabel="Firma de aceptación capturada (cambiar)"
                          emptyButtonLabel="Firmar Acta CAJ"
                          modalTitle="Firma del comprador (Acta CAJ)"
                          placeholderLabel="Firma del comprador aquí"
                        />
                        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            disabled={cashActionLoading}
                            onClick={() => handleAcceptCashBudget(pb.id)}
                            style={{
                              minHeight: "44px",
                              padding: "0.45rem 0.85rem",
                              borderRadius: "10px",
                              border: "none",
                              backgroundColor: "#10B981",
                              color: "#031810",
                              fontSize: "0.82rem",
                              fontWeight: 900,
                              cursor: cashActionLoading ? "not-allowed" : "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                            }}
                          >
                            <CheckCircle2 size={15} />
                            Acepto haber recibido {formatMoney(pbAmount)}
                          </button>
                          <button
                            type="button"
                            disabled={cashActionLoading}
                            onClick={() => handleDisputeCashBudget(pb.id)}
                            style={{
                              minHeight: "44px",
                              padding: "0.45rem 0.8rem",
                              borderRadius: "10px",
                              border: "1px solid #EF4444",
                              backgroundColor: "rgba(239, 68, 68, 0.15)",
                              color: "#FCA5A5",
                              fontSize: "0.78rem",
                              fontWeight: 800,
                              cursor: cashActionLoading ? "not-allowed" : "pointer",
                            }}
                          >
                            Reportar Diferencia
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {pendingAcceptanceBudgets.length === 0 && isSupervisorOrAdmin && selectedBuyerFilter !== 'ALL' && selectedBuyerFilter !== 'UNASSIGNED' && selectedBuyerFilter !== buyerId && (() => {
              const activeBg = buyerGroupsForSelector.find((g) => g.key === selectedBuyerFilter);
              const targetNameNorm = activeBg ? normBuyerStr(activeBg.label) : '';
              const isNameKey = selectedBuyerFilter.startsWith('name:');
              const nameKeyToken = isNameKey ? selectedBuyerFilter.slice(5) : targetNameNorm;
              const focusPending = cashBudgets
                .filter((b: any) => {
                  if (b.status !== 'pending_acceptance') return false;
                  const parsed = parseBuyerNotes(b.notes);
                  if (!isNameKey && b.buyer_id && String(b.buyer_id) === selectedBuyerFilter) return true;
                  if (!isNameKey && parsed.buyer_id && String(parsed.buyer_id) === selectedBuyerFilter) return true;
                  const bName = normBuyerStr(b.buyer_name || parsed.buyer_name || '');
                  return Boolean(bName && nameKeyToken && bName === nameKeyToken);
                })
                .reduce((sum: number, b: any) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0), 0);
              if (focusPending <= 0) return null;
              return (
                <div
                  className="no-print"
                  style={{
                    marginBottom: "0.65rem",
                    padding: "0.65rem 0.9rem",
                    borderRadius: "10px",
                    backgroundColor: "var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.14))",
                    border: "1px solid var(--ops-card-partial-border, rgba(245, 158, 11, 0.55))",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    color: "var(--ops-pill-partial-text, #FDE68A)",
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <AlertTriangle size={15} />
                  <span>
                    <strong>{activeBg?.label || 'Comprador'}</strong> tiene <strong>{formatMoney(focusPending)}</strong> pendiente de aceptar en su sesión de Comprador.
                  </span>
                </div>
              );
            })()}

            {activeToBuyGroups.length > 0 && completedTasks === activeToBuyGroups.length && activeCashBudgetObj && (
              <div
                className="no-print"
                style={{
                  marginBottom: "0.75rem",
                  padding: "0.85rem 1rem",
                  borderRadius: "12px",
                  backgroundColor: "rgba(16, 185, 129, 0.14)",
                  border: "1.5px solid var(--ops-primary, #10B981)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.65rem",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 900, color: "var(--ops-text-stock, #34D399)", display: "flex", alignItems: "center", gap: "6px" }}>
                    <CheckCircle2 size={16} /> Cierre de Turno 100%
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "var(--ops-text-secondary, #CBD5E1)", fontVariantNumeric: "tabular-nums" }}>
                    Base: <strong>{formatMoney(receivedCash)}</strong> · Gastado: <strong>{formatMoney(spentCash)}</strong> · A devolver: <strong style={{ color: "var(--ops-text-stock, #34D399)" }}>{formatMoney(Math.max(0, receivedCash - spentCash))}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeclaredReturnStr(String(Math.max(0, receivedCash - spentCash)));
                    setShowCloseCashModal(true);
                  }}
                  style={{
                    minHeight: "44px",
                    padding: "0.5rem 1rem",
                    borderRadius: "10px",
                    border: "none",
                    backgroundColor: "#10B981",
                    color: "#031810",
                    fontSize: "0.84rem",
                    fontWeight: 900,
                    cursor: "pointer",
                  }}
                >
                  Cerrar mi Caja
                </button>
              </div>
            )}

      {loading ? (
        <div style={{ textAlign: "center", padding: "4rem 2rem", animation: "pulse 2s infinite" }}>
          <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--ops-primary)", animation: "spin 2s linear infinite", marginBottom: "1rem" }}><RefreshCw size={36} /></div>
          <p style={{ color: "var(--ops-text-muted)", fontWeight: "700", letterSpacing: "0.05em" }}>
            {isConsolidating ? "SINCRONIZANDO Y CONSOLIDANDO PEDIDOS DE HOY..." : "BUSCANDO PEDIDOS..."}
          </p>
        </div>
      ) : tasks.length === 0 ? (
        <div style={{
          textAlign: "center",
          padding: "4rem 2rem",
          backgroundColor: "rgba(16, 185, 129, 0.05)",
          borderRadius: "24px",
          border: "1px dashed rgba(16, 185, 129, 0.2)",
          margin: "0 0.5rem"
        }}>
          <div className="flex justify-center mb-6"><Sparkles size={48} className="text-emerald-500" /></div>
          <h3 style={{ color: "var(--ops-primary)", fontSize: "1.5rem", fontWeight: "900", margin: "0 0 0.5rem 0" }}>
            ¡Todo bajo control!
          </h3>
          <p style={{ color: "var(--ops-text-muted)", fontSize: "1rem", maxWidth: "250px", margin: "0 auto", lineHeight: "1.4" }}>
            {filterCategory && filterCategory !== "Ver Todo"
              ? `No hay compras pendientes en la categoría de ${filterCategory}.`
              : "No se han encontrado compras generadas para esta jornada."}
          </p>
        </div>
      ) : (
        <div style={{ display: "grid", gap: "10px" }}>
          {displayedGroups.map((group) => {
              const isHierarchical = !!group.familyRow || group.childRows.length > 1 || (group.items[0] && group.items[0].variant_label);
              const isDone = group.status === "completed";
              const isCovered = group.isCoveredByStock;
              const isShortageClosed = Boolean(group.isShortage) && isDone;
              const isPartial = (group.status === "partial" || group.total_purchased > 0) && !isDone && !isCovered;
              const heroQty = isPartial ? group.familyRemaining : group.netToBuy;
              const locLabel = providerLocationByProductId.get(group.product_id);

              let groupBorderColor = "var(--ops-card-pending-accent, #0EA5E9)";
              let outerBorderColor = "var(--ops-card-pending-border, rgba(56, 189, 248, 0.55))";
              let cardBgColor = "var(--ops-card-pending-bg, #0F2138)";
              let leftBarWidth = "6px";

              if (group.hasRejection || isShortageClosed) {
                groupBorderColor = "#EF4444";
                outerBorderColor = "var(--ops-card-danger-border, rgba(239, 68, 68, 0.65))";
                cardBgColor = "var(--ops-card-danger-bg, rgba(239, 68, 68, 0.16))";
              } else if (isPartial || group.hasDeficit || group.hasWarning) {
                groupBorderColor = "var(--ops-card-partial-accent, #F59E0B)";
                outerBorderColor = "var(--ops-card-partial-border, rgba(245, 158, 11, 0.65))";
                cardBgColor = "var(--ops-card-partial-bg, rgba(245, 158, 11, 0.14))";
              } else if (isCovered || isDone) {
                groupBorderColor = "var(--ops-card-done-accent, #334155)";
                outerBorderColor = "var(--ops-card-done-border, #1E293B)";
                cardBgColor = "var(--ops-card-done-bg, #070B12)";
                leftBarWidth = "4px";
              }

              return (
                <div
                  key={group.product_id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                    borderRadius: "14px",
                    border: `${(isDone || isCovered) ? "1px" : "1.5px"} solid ${outerBorderColor}`,
                    borderLeft: `${leftBarWidth} solid ${groupBorderColor}`,
                    opacity: (isDone || isCovered) && !group.hasRejection && !group.hasDeficit ? 0.55 : 1,
                    transition: "all 0.2s ease",
                    padding: "14px 16px",
                    position: "relative",
                    cursor: group.items.length > 0 ? "pointer" : "default",
                    backgroundColor: cardBgColor,
                    boxShadow: group.hasRejection ? "0 0 12px rgba(239, 68, 68, 0.18)" : "0 2px 8px rgba(2, 6, 23, 0.12)",
                  }}
                  onClick={() => {
                    const primaryTask =
                      group.items.find((it) => it.status !== "completed") ||
                      group.items.find((it) => it.product_id === group.product_id) ||
                      group.items[0];
                    if (primaryTask) {
                      openTaskForPurchase(primaryTask, group.familyRemaining);
                    }
                  }}
                >
                  {/* Cockpit Card: Producto + Micro-línea + Neto a Comprar Protagonista */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "4px" }}>
                        {(!filterCategory || filterCategory === "Ver Todo" || filterCategory === "__MY_ALL__") && (
                          <span style={{ fontSize: "11px", color: "var(--ops-text-secondary, #CBD5E1)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                            {group.category}
                          </span>
                        )}
                        {urgentSeverityByProduct.has(group.product_id) && (
                          <span
                            style={{
                              padding: "2px 7px",
                              borderRadius: "999px",
                              backgroundColor:
                                urgentSeverityByProduct.get(group.product_id) === "red"
                                  ? "var(--ops-card-danger-bg)"
                                  : "var(--ops-card-partial-bg)",
                              color:
                                urgentSeverityByProduct.get(group.product_id) === "red"
                                  ? "var(--ops-badge-danger-text)"
                                  : "var(--ops-badge-warn-text)",
                              border:
                                urgentSeverityByProduct.get(group.product_id) === "red"
                                  ? "1px solid var(--ops-badge-danger-text)"
                                  : "1px solid var(--ops-badge-warn-text)",
                              fontSize: "10px",
                              fontWeight: 900,
                            }}
                          >
                            CAMIÓN EN RIESGO
                          </span>
                        )}
                        {group.accounting_id !== undefined && group.accounting_id !== null && (
                          <span style={{ fontSize: "12px", fontWeight: 800, fontFamily: "monospace", color: "var(--ops-text-secondary, #CBD5E1)" }}>
                            #{group.accounting_id}
                          </span>
                        )}
                        {group.hasRejection && (
                          <span style={{
                            padding: "2px 8px", borderRadius: "9999px", fontSize: "12px", fontWeight: 800,
                            backgroundColor: "var(--ops-card-danger-bg)", color: "var(--ops-badge-danger-text, #FCA5A5)", border: "1px solid #EF4444",
                          }}>
                            DEVOLUCIÓN
                          </span>
                        )}
                        {group.hasDeficit && (
                          <span style={{
                            padding: "2px 8px", borderRadius: "9999px", fontSize: "12px", fontWeight: 800,
                            backgroundColor: "var(--ops-pill-partial-bg)", color: "var(--ops-pill-partial-text, #FDE68A)", border: "1px solid var(--ops-card-partial-accent, #F59E0B)",
                          }}>
                            FALTANTE
                          </span>
                        )}
                        {group.hasWarning && (
                          <span style={{
                            padding: "2px 8px", borderRadius: "9999px", fontSize: "12px", fontWeight: 800,
                            backgroundColor: "var(--ops-pill-partial-bg)", color: "var(--ops-badge-warn-text, #FDE047)", border: "1px solid #EAB308",
                          }}>
                            ALERTA CALIDAD
                          </span>
                        )}
                      </div>

                      <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 900, lineHeight: 1.25, letterSpacing: "0.01em", color: (isDone || isCovered) ? "var(--ops-text-muted, #64748B)" : "var(--ops-text, #FFFFFF)", textDecoration: isDone ? "line-through" : "none" }}>
                        {group.product_name_base.toUpperCase()}
                      </h2>

                      <div style={{ marginTop: "6px", fontSize: "13px", fontWeight: 700, color: "var(--ops-text-muted, #94A3B8)", fontVariantNumeric: "tabular-nums", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        <span>
                          Piden <strong style={{ color: "var(--ops-text-demand, #BAE6FD)" }}>{formatNumber(group.familyTotalDemand)} {group.unit}</strong>
                          {group.safetyStock > 0 ? <span style={{ color: "var(--ops-text-secondary, #CBD5E1)" }}>{` (+${formatNumber(group.safetyStock)} res)`}</span> : null}
                        </span>
                        <span>·</span>
                        <span>
                          Bodega <strong style={{ color: "var(--ops-text-stock, #34D399)" }}>{formatNumber(group.familyTotalStock)} {group.unit}</strong>
                        </span>
                        {group.total_purchased > 0 && (
                          <>
                            <span>·</span>
                            <span>
                              Comprado <strong style={{ color: "var(--ops-text-stock, #34D399)" }}>{formatNumber(group.total_purchased)} {group.unit}</strong>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Bloque Derecho Protagonista: Neto a Comprar / Falta / Cubierto */}
                    <div style={{ flexShrink: 0, textAlign: "right", minWidth: "88px" }}>
                      {isCovered ? (
                        <span style={{
                          display: "inline-flex", alignItems: "center", gap: "5px",
                          padding: "6px 10px", borderRadius: "10px",
                          backgroundColor: "rgba(16, 185, 129, 0.14)", color: "var(--ops-text-stock, #34D399)",
                          border: "1px solid rgba(16, 185, 129, 0.35)",
                          fontSize: "12px", fontWeight: 900,
                        }}>
                          <CheckCircle2 size={14} /> CUBIERTO EN BODEGA
                        </span>
                      ) : isShortageClosed ? (
                        <span style={{
                          display: "inline-flex", alignItems: "center", gap: "5px",
                          padding: "6px 10px", borderRadius: "10px",
                          backgroundColor: "rgba(239, 68, 68, 0.16)", color: "#FCA5A5",
                          border: "1px solid rgba(239, 68, 68, 0.45)",
                          fontSize: "12px", fontWeight: 900,
                        }}>
                          <AlertTriangle size={14} /> ESCASO (NO LO HAY)
                        </span>
                      ) : isDone ? (
                        <span style={{
                          display: "inline-flex", alignItems: "center", gap: "5px",
                          padding: "6px 10px", borderRadius: "10px",
                          backgroundColor: "rgba(16, 185, 129, 0.14)", color: "var(--ops-text-stock, #34D399)",
                          border: "1px solid rgba(16, 185, 129, 0.35)",
                          fontSize: "12px", fontWeight: 900,
                        }}>
                          <CheckCircle2 size={14} /> LISTO
                        </span>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                          <span style={{
                            fontSize: "11px",
                            fontWeight: 900,
                            letterSpacing: "0.05em",
                            padding: "2px 8px",
                            borderRadius: "6px",
                            backgroundColor: isPartial ? "var(--ops-pill-partial-bg)" : "var(--ops-pill-pending-bg)",
                            color: isPartial ? "var(--ops-pill-partial-text)" : "var(--ops-pill-pending-text)",
                            border: `1px solid ${isPartial ? "var(--ops-card-partial-border)" : "var(--ops-card-pending-border)"}`,
                          }}>
                            {isPartial ? "EN CURSO · FALTA" : "POR COMPRAR"}
                          </span>
                          <div style={{ display: "flex", alignItems: "baseline", gap: "4px", marginTop: "2px" }}>
                            <span style={{ fontSize: "28px", fontWeight: 900, lineHeight: 1, color: "var(--ops-text, #F8FAFC)", fontVariantNumeric: "tabular-nums" }}>
                              {formatNumber(heroQty)}
                            </span>
                            <span style={{ fontSize: "12px", fontWeight: 800, color: "var(--ops-text-muted, #94A3B8)" }}>
                              {group.unit}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Children / Variants List Section */}
                  {isHierarchical && (
                    <div style={{
                      marginTop: "0.25rem",
                      display: "grid",
                      gap: "0.5rem",
                      borderTop: "1px solid var(--ops-border)",
                      paddingTop: "0.65rem"
                    }}>
                      {group.childRows.map((childRow) => {
                        if (childRow.is_stock_only) {
                          return (
                            <div
                              key={childRow.id}
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                display: "grid",
                                gridTemplateColumns: "1fr auto",
                                alignItems: "center",
                                padding: "0.55rem 0.75rem",
                                borderRadius: "10px",
                                backgroundColor: "var(--ops-chip-bg, rgba(100, 116, 139, 0.08))",
                                border: "1px dashed var(--ops-border)",
                                cursor: "not-allowed",
                                opacity: 0.78,
                              }}
                            >
                              <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                                  <span style={{ fontWeight: "700", fontSize: "14px", color: "var(--ops-text-secondary, #E2E8F0)" }}>
                                    ↳ {childRow.product_name.toLowerCase()}
                                  </span>
                                  {childRow.accounting_id !== undefined && childRow.accounting_id !== null && (
                                    <span style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--ops-text-muted, #94A3B8)" }}>
                                      #{childRow.accounting_id}
                                    </span>
                                  )}
                                  <span style={{ padding: "2px 6px", borderRadius: "4px", backgroundColor: "rgba(148,163,184,0.18)", fontSize: "12px", fontWeight: "800", color: "var(--ops-text-secondary, #E2E8F0)" }}>
                                    {childRow.unit}
                                  </span>
                                </div>
                                <div style={{ fontSize: "13px", color: "var(--ops-text-secondary, #CBD5E1)", fontVariantNumeric: "tabular-nums", marginTop: "2px" }}>
                                  En bodega: <strong style={{ color: "var(--ops-text-stock, #34D399)" }}>{formatNumber(childRow.stock_bodega)} {childRow.unit}</strong> · Piden: <strong style={{ color: "var(--ops-text, #F8FAFC)" }}>—</strong>
                                </div>
                              </div>
                              <span
                                title="Bloqueado: miembro solo-stock"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  backgroundColor: "rgba(100, 116, 139, 0.18)",
                                  color: "var(--ops-text-muted, #94A3B8)",
                                  fontSize: "12px",
                                  fontWeight: "900",
                                }}
                              >
                                <X size={13} /> SOLO STOCK
                              </span>
                            </div>
                          );
                        }

                        const item = childRow as unknown as ProcurementTask;
                        const itemDone = item.status === "completed";
                        const coveredByFamily = isChildCoveredByFamily({
                          groupDone: isDone,
                          groupCoveredByStock: isCovered,
                          itemDone,
                          itemTotalPurchased: item.total_purchased,
                        });

                        let itemStatusColor = "var(--ops-text-muted)";
                        if (item.hasRejection) itemStatusColor = "#EF4444";
                        else if (item.hasDeficit) itemStatusColor = "#F59E0B";
                        else if (item.hasWarning) itemStatusColor = "#EAB308";
                        else if (itemDone || coveredByFamily) itemStatusColor = "var(--ops-primary)";

                        return (
                          <div
                            key={item.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              openTaskForPurchase(item, !isDone && !isCovered ? group.familyRemaining : undefined);
                            }}
                            style={{
                              display: "grid",
                              gridTemplateColumns: "1fr auto",
                              alignItems: "center",
                              padding: "0.55rem 0.75rem",
                              borderRadius: "10px",
                              backgroundColor: "var(--ops-surface)",
                              border: `1px solid ${item.hasRejection || item.hasDeficit || item.hasWarning ? itemStatusColor : "var(--ops-border)"}`,
                              cursor: "pointer",
                              transition: "all 0.2s ease"
                            }}
                          >
                            <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                                {(item.hasRejection || item.hasDeficit || item.hasWarning) && (
                                  <span style={{
                                    width: "8px", height: "8px", borderRadius: "50%",
                                    backgroundColor: itemStatusColor,
                                    boxShadow: `0 0 6px ${itemStatusColor}`
                                  }} />
                                )}
                                <span style={{ fontWeight: "700", fontSize: "14px", color: "var(--ops-text)" }}>
                                  ↳ {(item.product_id !== group.product_id ? item.product_name : (item.variant_label || item.product_name || "Estándar")).toLowerCase()}
                                </span>
                                {childRow.accounting_id !== undefined && childRow.accounting_id !== null && (
                                  <span style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--ops-text-secondary)" }}>
                                    #{childRow.accounting_id}
                                  </span>
                                )}
                                <span style={{ padding: "2px 6px", borderRadius: "4px", backgroundColor: "rgba(148,163,184,0.2)", fontSize: "12px", fontWeight: "800", color: "var(--ops-text-secondary)" }}>
                                  {childRow.unit}
                                </span>
                              </div>
                              <div style={{ fontSize: "13px", color: "var(--ops-text-secondary)", fontVariantNumeric: "tabular-nums", marginTop: "2px" }}>
                                Piden: <strong style={{ color: "var(--ops-text-demand)" }}>{formatNumber(childRow.demanda_neta)} {childRow.unit}</strong> · En bodega: <strong style={{ color: "var(--ops-text-stock)" }}>{formatNumber(childRow.stock_bodega)} {childRow.unit}</strong>
                                {item.total_purchased > 0 && (
                                  <> · Comprado: <strong style={{ color: "var(--ops-text-stock)" }}>{formatNumber(item.total_purchased)} {childRow.unit}</strong></>
                                )}
                              </div>
                            </div>

                            {/* Variant Actions & Status Badge */}
                            <div style={{ display: "flex", gap: "0.45rem", alignItems: "center" }} onClick={(e) => e.stopPropagation()}>
                              {itemDone && (
                                <span style={{
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  backgroundColor: "rgba(16, 185, 129, 0.15)",
                                  color: "var(--ops-text-stock)",
                                  fontSize: "12px",
                                  fontWeight: "800",
                                  border: "1px solid rgba(16, 185, 129, 0.3)"
                                }}>
                                  COMPRADO
                                </span>
                              )}
                              {coveredByFamily && (
                                <span style={{
                                  padding: "4px 8px",
                                  borderRadius: "6px",
                                  backgroundColor: "rgba(16, 185, 129, 0.12)",
                                  color: "var(--ops-text-stock)",
                                  fontSize: "12px",
                                  fontWeight: "800",
                                  border: "1px solid rgba(16, 185, 129, 0.25)"
                                }}>
                                  Cubierto por familia
                                </span>
                              )}
                              {item.status === "partial" && !isDone && (
                                <button
                                  type="button"
                                  onClick={() => handleCloseShortfall(item)}
                                  title="Cerrar faltante"
                                  aria-label="Cerrar faltante"
                                  style={{
                                    minWidth: "44px", minHeight: "44px",
                                    display: "inline-flex", alignItems: "center", justifyContent: "center",
                                    borderRadius: "10px", border: "1px solid #F59E0B",
                                    backgroundColor: "rgba(245, 158, 11, 0.12)", color: "#FBBF24",
                                    fontSize: "12px", fontWeight: "bold", cursor: "pointer"
                                  }}
                                >
                                  <Flag size={16} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}
          </>
        );
      })()}

      {/* PURCHASE MODAL */}
      {selectedTask && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.85)",
            display: "flex",
            alignItems: "flex-end",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              backgroundColor: "var(--ops-surface)",
              width: "100%",
              padding: "2rem 1.5rem",
              borderTopLeftRadius: "24px",
              borderTopRightRadius: "24px",
              maxHeight: "90vh",
              overflowY: "auto",
              color: "var(--ops-text)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                marginBottom: "1.5rem",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: "1.25rem" }}>
                  {selectedTask.accounting_id ? `#${selectedTask.accounting_id} ` : ""}{selectedTask.product_name}
                </h3>
                {(() => {
                  const modalRemainingQty =
                    modalTargetQty !== null
                      ? modalTargetQty
                      : Math.max(0, (selectedTask.meta_neteo ?? selectedTask.total_requested) - (selectedTask.total_purchased || 0));
                  return (
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.35rem" }}>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.4rem",
                          padding: "0.3rem 0.75rem",
                          borderRadius: "999px",
                          backgroundColor: modalRemainingQty > 0 ? "rgba(245, 158, 11, 0.14)" : "rgba(16, 185, 129, 0.14)",
                          border: `1px solid ${modalRemainingQty > 0 ? "rgba(245, 158, 11, 0.4)" : "rgba(16, 185, 129, 0.4)"}`,
                          color: modalRemainingQty > 0 ? "#F59E0B" : "#10B981",
                          fontSize: "0.9rem",
                          fontWeight: 800,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        Te falta comprar: {formatNumber(modalRemainingQty)} {selectedTask.unit}
                      </span>
                    </div>
                  );
                })()}
              </div>
              <button
                onClick={() => {
                  setSelectedTask(null);
                  resetForm();
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--ops-text-muted)",
                  fontSize: "1.5rem",
                }}
              >
                <X size={20} />
              </button>
            </div>

            {purchaseSuccess ? (
              <div
                style={{
                  padding: "2rem 1.25rem 1.5rem",
                  textAlign: "center",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "0.75rem",
                  animation: "popIn 0.25s ease-out",
                }}
              >
                <div
                  style={{
                    width: "60px",
                    height: "60px",
                    borderRadius: "999px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: selectedTask.status === "completed" ? "rgba(16, 185, 129, 0.16)" : "rgba(245, 158, 11, 0.16)",
                    border: `2px solid ${selectedTask.status === "completed" ? "var(--ops-primary)" : "#F59E0B"}`,
                    color: selectedTask.status === "completed" ? "var(--ops-primary)" : "#F59E0B",
                  }}
                >
                  {selectedTask.status === "completed" ? <CheckCircle2 size={32} /> : <ShoppingCart size={30} />}
                </div>
                <h3
                  style={{
                    fontSize: "1.35rem",
                    fontWeight: 900,
                    color: selectedTask.status === "completed" ? "var(--ops-text-stock, #34D399)" : "var(--ops-pill-partial-text, #F59E0B)",
                    margin: 0,
                  }}
                >
                  {selectedTask.status === "completed" ? "Compra Registrada" : "Compra Parcial Registrada"}
                </h3>
                <div
                  style={{
                    padding: "0.55rem 0.9rem",
                    borderRadius: "10px",
                    backgroundColor: "var(--ops-chip-bg)",
                    border: "1px solid var(--ops-border)",
                    color: "var(--ops-text)",
                    fontSize: "0.95rem",
                    fontWeight: 800,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {qty} {purchaseUnit} · {formatMoney((parseFloat(qty) || 0) * (parseFloat(price) || 0))}
                </div>
                <p
                  style={{
                    color: "var(--ops-text-secondary)",
                    fontSize: "0.86rem",
                    fontWeight: 600,
                    margin: 0,
                  }}
                >
                  {selectedTask.status === "completed"
                    ? "Lista para Recogida en plaza."
                    : "Aún queda saldo pendiente por comprar en esta familia."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetForm();
                    setSelectedTask(null);
                  }}
                  style={{
                    marginTop: "0.35rem",
                    marginBottom: "3.5rem",
                    minHeight: "42px",
                    padding: "0 1.25rem",
                    borderRadius: "10px",
                    border: "1px solid var(--ops-border)",
                    backgroundColor: "var(--ops-chip-bg)",
                    color: "var(--ops-text)",
                    fontSize: "0.82rem",
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  Continuar
                </button>
              </div>
            ) : selectedTask.status === "completed" && (Boolean(selectedTask.isShortage) || !(modalTargetQty !== null && modalTargetQty > 0)) ? (
              <div
                style={{
                  padding: "2rem 1.5rem",
                  textAlign: "center",
                  backgroundColor: selectedTask.isShortage && selectedTask.total_purchased < selectedTask.total_requested
                    ? "rgba(239, 68, 68, 0.10)"
                    : "rgba(16, 185, 129, 0.1)",
                  border: selectedTask.isShortage && selectedTask.total_purchased < selectedTask.total_requested
                    ? "1px solid rgba(239, 68, 68, 0.45)"
                    : "1px solid var(--ops-primary)",
                  borderRadius: "16px",
                }}
              >
                {selectedTask.isShortage && selectedTask.total_purchased < selectedTask.total_requested ? (
                  <>
                    <div className="flex justify-center mb-4"><AlertTriangle size={40} className="text-red-400" /></div>
                    <h3 style={{ color: "#FCA5A5", margin: "0 0 0.5rem 0", fontWeight: 900 }}>
                      Declarado Escaso (No lo hay)
                    </h3>
                    <p style={{ color: "var(--ops-text-muted)", fontSize: "0.9rem", margin: "0 0 0.5rem 0" }}>
                      Cantidad reportada: <strong style={{ color: "var(--ops-text)" }}>{selectedTask.shortageQty || selectedTask.total_requested} {selectedTask.unit}</strong>
                      {selectedTask.shortageReason ? ` · Motivo: ${selectedTask.shortageReason}` : ""}
                    </p>
                    <p style={{ color: "var(--ops-text-muted)", fontSize: "0.8rem", margin: "0 0 1rem 0" }}>
                      SAC fue notificado mediante PQRS consolidada y Picking tiene alerta visual activa.
                    </p>
                    <button
                      type="button"
                      disabled={isReopeningShortage}
                      onClick={handleReopenShortage}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        minHeight: "40px",
                        padding: "0 1rem",
                        borderRadius: "10px",
                        border: "1px solid rgba(245, 158, 11, 0.45)",
                        backgroundColor: "rgba(245, 158, 11, 0.14)",
                        color: "#FDE68A",
                        fontSize: "0.82rem",
                        fontWeight: 800,
                        cursor: isReopeningShortage ? "not-allowed" : "pointer",
                      }}
                    >
                      <RotateCcw size={15} />
                      {isReopeningShortage ? "Reabriendo..." : "Reabrir (Lo conseguí)"}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex justify-center mb-4"><CheckCircle2 size={40} className="text-emerald-500" /></div>
                    <h3
                      style={{
                        color: "var(--ops-primary)",
                        margin: "0 0 0.5rem 0",
                      }}
                    >
                      ¡Compra Finalizada!
                    </h3>
                    <p
                      style={{
                        color: "var(--ops-text-muted)",
                        fontSize: "0.9rem",
                        margin: 0,
                      }}
                    >
                      Ya se compraron{" "}
                      {formatNumber(selectedTask.total_purchased || selectedTask.total_requested)}{" "}
                      {selectedTask.unit}
                      {(selectedTask.total_purchased || 0) > (selectedTask.total_requested || 0)
                        ? ` (requerido: ${formatNumber(selectedTask.total_requested)} ${selectedTask.unit})`
                        : " requeridas"}
                      . Esta tarea está cerrada.
                    </p>
                    {(() => {
                      const taskNovelties = novelties.filter((n) => n.task_id === selectedTask.id);
                      const partialPurchases = taskPurchases.filter(
                        (p) =>
                          p.task_id === selectedTask.id &&
                          !p.voided_at &&
                          p.status === "partial_pickup" &&
                          Number(p.picked_up_quantity ?? p.quantity) < Number(p.quantity || 0)
                      );
                      if (taskNovelties.length === 0 && partialPurchases.length === 0) return null;
                      const diffAmount = partialPurchases.reduce((sum, p) => {
                        const missingQty = Math.max(
                          0,
                          Number(p.quantity || 0) - Number(p.picked_up_quantity || 0)
                        );
                        return sum + missingQty * Number(p.unit_price || 0);
                      }, 0);
                      return (
                        <div
                          style={{
                            marginTop: "0.9rem",
                            padding: "0.85rem 1rem",
                            borderRadius: "12px",
                            backgroundColor: "rgba(245, 158, 11, 0.14)",
                            border: "1.5px solid #F59E0B",
                            color: "#FDE68A",
                            fontSize: "0.82rem",
                            fontWeight: 700,
                            textAlign: "left",
                            width: "100%",
                          }}
                        >
                          <div style={{ fontWeight: 900, marginBottom: "0.25rem", color: "#FBBF24" }}>
                            Alerta de Recogida Parcial / Novedades ({taskNovelties.length || partialPurchases.length})
                          </div>
                          {diffAmount > 0 && (
                            <div>
                              Diferencial pagado no recogido: <strong>{formatMoney(diffAmount)}</strong> (ajustar en Mis Compras / Tesorería).
                            </div>
                          )}
                          {taskNovelties[0]?.reason && (
                            <div style={{ marginTop: "0.2rem", opacity: 0.9 }}>
                              Motivo: {taskNovelties[0].reason}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                )}

                {/* Desglose de Compras Realizadas */}
                <div style={{ marginTop: "2rem", textAlign: "left" }}>
                  <h4 style={{ fontSize: "0.95rem", fontWeight: "900", color: "var(--ops-text)", marginBottom: "0.75rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    Desglose de Compras
                  </h4>
                  {taskPurchases.filter(p => p.task_id === selectedTask.id).length === 0 ? (
                    <p style={{ fontSize: "0.8rem", color: "var(--ops-text-muted)" }}>No se encontraron registros de compras directas.</p>
                  ) : (
                    <div style={{ display: "grid", gap: "0.75rem" }}>
                      {taskPurchases.filter(p => p.task_id === selectedTask.id).map((purchase: any) => (
                        <div key={purchase.id} style={{
                          backgroundColor: "var(--ops-bg)",
                          border: "1px solid var(--ops-border)",
                          borderRadius: "12px",
                          padding: "1rem",
                          fontSize: "0.85rem",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.4rem"
                        }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                            <span className="flex items-center gap-1.5"><User size={14} /> {purchase.provider?.name || "Proveedor Desconocido"}</span>
                            <span style={{ color: "var(--ops-primary)" }}>+{formatNumber(purchase.quantity)} {purchase.purchase_unit || "Kg"}</span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ops-text-muted)", fontSize: "0.75rem" }}>
                            <span>Precio: {formatMoney(purchase.unit_price)} / {purchase.purchase_unit || "Kg"}</span>
                            <span>Total: {formatMoney(purchase.total_cost)}</span>
                          </div>
                          {purchase.estimated_pickup_time && (
                            <div style={{ fontSize: "0.75rem", color: "#F59E0B" }}>
                              Hora Estimada Recogida: {new Date(purchase.estimated_pickup_time).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: '2-digit', minute: '2-digit' })}
                            </div>
                          )}
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.25rem", borderTop: "1px dashed var(--ops-border)", paddingTop: "0.25rem" }}>
                            <span style={{ fontSize: "0.7rem", color: "var(--ops-text-muted)" }}>
                              Estado:{" "}
                              {(() => {
                                switch (purchase.status) {
                                  case 'received_ok':
                                    return <span style={{ fontWeight: "bold", color: "var(--ops-primary)" }} className="inline-flex items-center gap-1">Recibido Conforme <Check size={14} /></span>;
                                  case 'received_partial':
                                    return <span style={{ fontWeight: "bold", color: "var(--ops-primary)" }} className="inline-flex items-center gap-1">Recibido Parcial <Check size={14} /></span>;
                                  case 'received_rejected':
                                    return <span style={{ fontWeight: "bold", color: "#EF4444" }} className="inline-flex items-center gap-1">Rechazado en Recepción <AlertCircle size={14} /></span>;
                                  case 'rejected':
                                    return <span style={{ fontWeight: "bold", color: "#EF4444" }} className="inline-flex items-center gap-1">Rechazado en Recogida <AlertCircle size={14} /></span>;
                                  case 'picked_up':
                                    return <span style={{ fontWeight: "bold", color: "#3B82F6" }} className="inline-flex items-center gap-1">En Tránsito / Recogido <Truck size={14} /></span>;
                                  case 'partial_pickup':
                                    return <span style={{ fontWeight: "bold", color: "#F59E0B" }} className="inline-flex items-center gap-1">Recogida Parcial <Clock size={14} /></span>;
                                  case 'receiving':
                                    return <span style={{ fontWeight: "bold", color: "#F59E0B" }}>En Recepción</span>;
                                  case 'pending_pickup':
                                  default:
                                    return <span style={{ fontWeight: "bold", color: "#F59E0B" }} className="inline-flex items-center gap-1">Pendiente Recogida <Clock size={14} /></span>;
                                }
                              })()}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                              {purchase.voucher_image_url && (
                                <a href={purchase.voucher_image_url} target="_blank" rel="noreferrer" style={{
                                  fontSize: "0.7rem", color: "var(--ops-primary)", fontWeight: "bold", textDecoration: "underline"
                                }}>
                                  Ver Vale
                                </a>
                              )}
                              {isPurchaseResolvableForCancel(purchase) && (
                                <button
                                  type="button"
                                  onClick={() => setCancelTargetPurchase(mapPurchaseToCancellable(purchase))}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.3rem",
                                    padding: "0.35rem 0.65rem",
                                    borderRadius: "8px",
                                    border: "1px solid rgba(239, 68, 68, 0.45)",
                                    backgroundColor: "rgba(239, 68, 68, 0.14)",
                                    color: "#FCA5A5",
                                    fontSize: "0.72rem",
                                    fontWeight: 800,
                                    cursor: "pointer",
                                  }}
                                >
                                  <RotateCcw size={12} />
                                  {purchase.status === 'rejected' || purchase.status === 'received_rejected' ? 'Liquidar Rechazo' : 'Devolver / Anular'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => setSelectedTask(null)}
                  style={{
                    marginTop: "1.5rem",
                    width: "100%",
                    padding: "1rem",
                    borderRadius: "12px",
                    backgroundColor: "var(--ops-primary)",
                    color: "white",
                    border: "none",
                    fontWeight: "bold",
                  }}
                >
                  VOLVER A LA LISTA
                </button>
              </div>
            ) : !isSubstituting ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "1.25rem",
                }}
              >
                {/* NOVELTY RESOLUTION PANEL */}
                {novelties.filter(n => n.task_id === selectedTask.id).length > 0 && !isReprogramming && (
                  <div style={{
                    backgroundColor: "rgba(239, 68, 68, 0.08)",
                    border: "1px solid #EF4444",
                    borderRadius: "16px",
                    padding: "1.25rem",
                    marginBottom: "0.5rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "1rem",
                    textAlign: "left"
                  }}>
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ display: "flex", color: "#EF4444" }}><AlertTriangle size={24} /></span>
                      <div>
                        <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: "900", color: "#EF4444" }}>
                          Novedades de Recogida — Requiere Acción
                        </h4>
                      </div>
                    </div>

                    <div style={{ display: "grid", gap: "0.5rem" }}>
                      {novelties.filter(n => n.task_id === selectedTask.id).map((nov: any) => (
                        <div key={nov.id} style={{
                          backgroundColor: "var(--ops-surface)",
                          border: "1px solid var(--ops-border)",
                          borderRadius: "10px",
                          padding: "0.75rem",
                          fontSize: "0.8rem",
                          display: "grid",
                          gridTemplateColumns: nov.evidence_url ? "1fr 80px" : "1fr",
                          gap: "1rem",
                          alignItems: "center"
                        }}>
                          <div>
                            <div style={{ fontWeight: "bold", color: "#EF4444", textTransform: "uppercase" }}>
                              {nov.novelty_type === 'rejection' ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertCircle size={13} /> Compra Rechazada</span> : (nov.novelty_type === 'deficit' ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertTriangle size={13} /> Faltante de Recogida</span> : <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Info size={13} /> Alerta Calidad</span>)} ({nov.quantity} {selectedTask.unit})
                            </div>
                            {nov.reason && (
                              <div style={{ fontSize: "0.75rem", color: "var(--ops-text-muted)", marginTop: "0.2rem" }}>
                                <strong>Motivo:</strong> {nov.reason}
                              </div>
                            )}
                          </div>
                          {nov.evidence_url && (
                            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px" }}>
                              <img
                                src={nov.evidence_url}
                                alt="Evidencia"
                                style={{ width: "80px", height: "60px", objectFit: "cover", borderRadius: "8px", border: "1px solid var(--ops-border)", cursor: "pointer" }}
                                onClick={() => window.open(nov.evidence_url, '_blank')}
                              />
                              <span
                                style={{ fontSize: "0.65rem", color: "var(--ops-primary)", cursor: "pointer", textDecoration: "underline" }}
                                onClick={() => window.open(nov.evidence_url, '_blank')}
                              >
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><Search size={11} /> Ampliar Foto</span>
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div style={{ display: "grid", gap: "0.6rem" }}>
                      <button
                        onClick={async () => {
                          const firstNov = novelties.find(n => n.task_id === selectedTask.id);
                          if (!firstNov) return;
                          if (isFutureReadOnlyDate) {
                            showToast("Fecha futura en modo solo consulta. Selecciona Hoy o Mañana.", "error");
                            return;
                          }
                          
                          // Resolve all novelties for this task
                          const taskNovs = novelties.filter(n => n.task_id === selectedTask.id);
                          for (const nov of taskNovs) {
                            await resolvePurchaseNovelty({ id: nov.purchase_id, task_id: selectedTask.id, ...nov }, 'reprogrammed');
                          }
                          
                          setSelectedProvider(firstNov.provider_id || "");
                          setQty(String(firstNov.quantity || ""));
                          setPurchaseUnit(firstNov.unit || "Kg");
                          setIsReprogramming(true);
                          
                          await supabase.from("procurement_tasks").update({ status: 'pending' }).eq("id", selectedTask.id);
                          
                          showToast("Novedad reprogramada. Formulario prellenado.", "success");
                          fetchTasks(undefined, filterCategory, selectedDate);
                        }}
                        style={{
                          padding: "0.85rem", borderRadius: "10px", border: "1px solid rgba(255, 255, 255, 0.15)",
                          backgroundColor: "rgba(255, 255, 255, 0.05)", color: "#F8FAFC",
                          fontWeight: "bold", fontSize: "0.8rem", cursor: "pointer", textAlign: "left"
                        }}
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}><Clock size={14} /> Reclamar al proveedor y programar nueva recogida</span>
                      </button>

                      <button
                        onClick={async () => {
                          const taskNovs = novelties.filter(n => n.task_id === selectedTask.id);
                          for (const nov of taskNovs) {
                            await resolvePurchaseNovelty({ id: nov.purchase_id, task_id: selectedTask.id, ...nov }, 'purchased_elsewhere');
                          }
                          
                          showToast("Novedad resuelta. Registra compra con otro proveedor.", "success");
                          fetchTasks(undefined, filterCategory, selectedDate);
                        }}
                        style={{
                          padding: "0.85rem", borderRadius: "10px", border: "1px solid rgba(245, 158, 11, 0.3)",
                          backgroundColor: "rgba(245, 158, 11, 0.1)", color: "#F59E0B",
                          fontWeight: "bold", fontSize: "0.8rem", cursor: "pointer", textAlign: "left"
                        }}
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}><RefreshCw size={14} /> Descartar y generar nueva compra con otro proveedor</span>
                      </button>

                    </div>
                  </div>
                )}


                {/* Main purchase fields (Only show if no unresolved novelties OR in reprogramming/alternative purchase mode) */}
                {(novelties.filter(n => n.task_id === selectedTask.id).length === 0 || isReprogramming) && (
                  <>
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "0.5rem",
                    }}
                  >
                    <label
                      style={{
                        fontSize: "0.8rem",
                        fontWeight: "bold",
                        color: "var(--ops-text-muted)",
                      }}
                    >
                      PROVEEDOR
                    </label>
                    <button
                      onClick={() => setIsQuickProvider(!isQuickProvider)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--ops-primary)",
                        fontSize: "0.75rem",
                        fontWeight: "bold",
                      }}
                    >
                      {isQuickProvider
                        ? "← VOLVER A LISTA"
                        : "+ NUEVO PROVEEDOR"}
                    </button>
                  </div>

                  {!isQuickProvider ? (
                    <div style={{ position: "relative", width: "100%" }}>
                      {!selectedProvider && (() => {
                        const suggested = providers
                          .filter((p) => p.category === "PRODUCTOS" && getProviderMatchScore(p, selectedTask) > 0)
                          .slice(0, 4);
                        if (suggested.length === 0) return null;
                        return (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", marginBottom: "0.6rem" }}>
                            {suggested.map((sp) => (
                              <button
                                key={sp.id}
                                type="button"
                                onClick={() => {
                                  setSelectedProvider(sp.id);
                                  setShowProviderDropdown(false);
                                }}
                                style={{
                                  minHeight: "52px",
                                  padding: "0.5rem 0.85rem",
                                  borderRadius: "10px",
                                  border: "1px solid rgba(16, 185, 129, 0.5)",
                                  backgroundColor: "rgba(16, 185, 129, 0.12)",
                                  color: "#10B981",
                                  fontSize: "0.8rem",
                                  fontWeight: "800",
                                  cursor: "pointer",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "6px",
                                }}
                              >
                                <Zap size={14} />
                                <span>{sp.name}</span>
                                {sp.warehouse_location ? (
                                  <span style={{ opacity: 0.8, fontSize: "0.72rem" }}>
                                    (B{sp.warehouse_location}{sp.puesto ? `·P${sp.puesto}` : ""})
                                  </span>
                                ) : null}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                      {selectedProvider ? (
                        <div
                          onClick={() => {
                            setSelectedProvider("");
                            setProviderSearchText("");
                          }}
                          style={{
                            width: "100%",
                            padding: "1rem",
                            borderRadius: "12px",
                            backgroundColor: "var(--ops-bg)",
                            border: "1px solid var(--ops-border)",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            cursor: "pointer",
                            fontSize: "0.85rem",
                            minHeight: "48px"
                          }}
                        >
                          {(() => {
                            const prov = providers.find((p) => p.id === selectedProvider);
                            if (!prov) return <span style={{ color: "var(--ops-text-muted)" }}>Seleccionar proveedor...</span>;
                            return (
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flex: 1, gap: "0.5rem", flexWrap: "wrap" }}>
                                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap" }}>
                                  <span style={{ color: "#10B981", fontWeight: "800", marginRight: "6px" }}>
                                    {prov.product ? prov.product.toUpperCase() : "PRODUCTO"}
                                  </span>
                                  <span style={{ color: "var(--ops-text)", opacity: 0.9 }}>
                                    - {prov.name}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowLocationContingency(!showLocationContingency);
                                  }}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    padding: "0.22rem 0.55rem",
                                    borderRadius: "999px",
                                    border: "1px solid var(--ops-border)",
                                    backgroundColor: showLocationContingency ? "rgba(16, 185, 129, 0.16)" : "var(--ops-surface)",
                                    color: location ? "var(--ops-primary)" : "var(--ops-text-muted)",
                                    fontSize: "0.72rem",
                                    fontWeight: "700",
                                    cursor: "pointer",
                                  }}
                                  title="Cambiar ubicación de recogida"
                                >
                                  <MapPin size={11} />
                                  <span>{location || "Sin puesto"} · {showLocationContingency ? "Ocultar" : "Cambiar"}</span>
                                </button>
                              </div>
                            );
                          })()}
                          <span style={{ color: "var(--ops-text-muted)", marginLeft: "10px", display: "inline-flex", alignItems: "center" }}><X size={14} /></span>
                        </div>
                      ) : (
                        <>
                          <input
                            type="text"
                            value={providerSearchText}
                            onChange={(e) => {
                              setProviderSearchText(e.target.value);
                              setShowProviderDropdown(true);
                              setActiveOptionIndex(-1);
                              if (!e.target.value) {
                                setSelectedProvider("");
                              }
                            }}
                            onKeyDown={(e) => {
                              if (!showProviderDropdown) {
                                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                                  setShowProviderDropdown(true);
                                }
                                return;
                              }

                              const filtered = getFilteredProviders();
                              if (filtered.length === 0) return;

                              if (e.key === "ArrowDown") {
                                e.preventDefault();
                                setActiveOptionIndex((prev) => {
                                  const next = prev + 1;
                                  return next >= filtered.length ? 0 : next;
                                });
                              } else if (e.key === "ArrowUp") {
                                e.preventDefault();
                                setActiveOptionIndex((prev) => {
                                  const next = prev - 1;
                                  return next < 0 ? filtered.length - 1 : next;
                                });
                              } else if (e.key === "Enter") {
                                e.preventDefault();
                                if (activeOptionIndex >= 0 && activeOptionIndex < filtered.length) {
                                  const p = filtered[activeOptionIndex];
                                  setSelectedProvider(p.id);
                                  setProviderSearchText(`${p.product ? p.product.toUpperCase() : "PRODUCTO"} - ${p.name}`);
                                  setShowProviderDropdown(false);
                                  setActiveOptionIndex(-1);
                                }
                              } else if (e.key === "Escape") {
                                setShowProviderDropdown(false);
                                setActiveOptionIndex(-1);
                              }
                            }}
                            onFocus={() => {
                              setShowProviderDropdown(true);
                              setActiveOptionIndex(-1);
                            }}
                            onBlur={() => {
                              setTimeout(() => {
                                setShowProviderDropdown(false);
                                setActiveOptionIndex(-1);
                              }, 250);
                            }}
                            placeholder="Buscar por producto o proveedor..."
                            style={{
                              width: "100%",
                              padding: "1rem",
                              borderRadius: "12px",
                              backgroundColor: "var(--ops-bg)",
                              border: "1px solid var(--ops-border)",
                              color: "var(--ops-text)",
                              fontSize: "0.85rem"
                        }}
                      />
                      <span style={{
                        position: "absolute",
                        right: "1rem",
                        top: "50%",
                        transform: "translateY(-50%)",
                        pointerEvents: "none",
                        color: "var(--ops-text-muted)",
                        fontSize: "0.9rem"
                      }}>
                        <Search size={16} />
                      </span>

                      {showProviderDropdown && (
                        <div style={{
                          position: "absolute",
                          top: "100%",
                          left: 0,
                          right: 0,
                          marginTop: "4px",
                          backgroundColor: "var(--ops-surface)",
                          border: "1px solid var(--ops-border)",
                          borderRadius: "12px",
                          maxHeight: "360px",
                          overflowY: "auto",
                          zIndex: 100,
                          boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
                          backdropFilter: "blur(10px)",
                          WebkitBackdropFilter: "blur(10px)"
                        }}>
                          {(() => {
                            const filtered = getFilteredProviders();

                            if (filtered.length === 0) {
                              return (
                                <div style={{ padding: "1rem", fontSize: "0.8rem", color: "var(--ops-text-muted)", textAlign: "center" }}>
                                  No se encontraron proveedores
                                </div>
                              );
                            }

                            return filtered.map((p, idx) => (
                              <div
                                key={p.id}
                                onMouseDown={() => {
                                  setSelectedProvider(p.id);
                                  setProviderSearchText(`${p.product ? p.product.toUpperCase() : "PRODUCTO"} - ${p.name}`);
                                  setShowProviderDropdown(false);
                                }}
                                style={{
                                  padding: "0.8rem 1rem",
                                  cursor: "pointer",
                                  fontSize: "0.8rem",
                                  display: "flex",
                                  justifyContent: "flex-start",
                                  alignItems: "center",
                                  borderBottom: "1px solid rgba(255,255,255,0.03)",
                                  backgroundColor: activeOptionIndex === idx 
                                    ? "rgba(255, 255, 255, 0.08)" 
                                    : (selectedProvider === p.id ? "rgba(16, 185, 129, 0.15)" : "transparent"),
                                  transition: "background-color 0.15s ease"
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.backgroundColor = "rgba(255,255,255,0.05)";
                                  setActiveOptionIndex(idx);
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.backgroundColor = selectedProvider === p.id ? "rgba(16, 185, 129, 0.15)" : "transparent";
                                }}
                              >
                                <span style={{ color: "#10B981", fontWeight: "800", marginRight: "6px" }}>
                                  {p.product ? p.product.toUpperCase() : "PRODUCTO"}
                                </span>
                                <span style={{ color: "var(--ops-text)", opacity: 0.9 }}>
                                  - {p.name}
                                </span>
                              </div>
                            ));
                          })()}
                        </div>
                      )}
                        </>
                      )}
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.75rem",
                      }}
                    >
                      <input
                        type="text"
                        value={newProviderName}
                        onChange={(e) => setNewProviderName(e.target.value)}
                        placeholder="Nombre del proveedor (ej: Frutas Doña María)"
                        style={{
                          width: "100%",
                          padding: "1rem",
                          borderRadius: "12px",
                          backgroundColor: "var(--ops-bg)",
                          border: "1px solid var(--ops-border)",
                          color: "var(--ops-text)",
                        }}
                      />
                      <div style={{ display: "flex", gap: "0.75rem" }}>
                        <input
                          type="text"
                          value={newProviderTaxId}
                          onChange={(e) => setNewProviderTaxId(e.target.value)}
                          placeholder="NIT / Cédula"
                          style={{
                            flex: 1,
                            padding: "1rem",
                            borderRadius: "12px",
                            backgroundColor: "var(--ops-bg)",
                            border: "1px solid var(--ops-border)",
                            color: "var(--ops-text)",
                          }}
                        />
                        <input
                          type="tel"
                          value={newProviderPhone}
                          onChange={(e) => setNewProviderPhone(e.target.value)}
                          placeholder="Teléfono"
                          style={{
                            flex: 1,
                            padding: "1rem",
                            borderRadius: "12px",
                            backgroundColor: "var(--ops-bg)",
                            border: "1px solid var(--ops-border)",
                            color: "var(--ops-text)",
                          }}
                        />
                      </div>
                      <input
                        type="text"
                        value={newProviderLoc}
                        onChange={(e) => setNewProviderLoc(e.target.value)}
                        placeholder="Pasillo / Bodega (ej: Pasillo 2)"
                        style={{
                          width: "100%",
                          padding: "1rem",
                          borderRadius: "12px",
                          backgroundColor: "var(--ops-bg)",
                          border: "1px solid var(--ops-border)",
                          color: "var(--ops-text)",
                        }}
                      />
                      <input 
                        type="email"
                        value={newProviderEmail}
                        onChange={(e) => setNewProviderEmail(e.target.value)}
                        placeholder="Correo Electrónico (opcional)"
                        style={{
                          width: "100%",
                          padding: "1rem",
                          borderRadius: "12px",
                          backgroundColor: "var(--ops-bg)",
                          border: "1px solid var(--ops-border)",
                          color: "var(--ops-text)",
                        }}
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", gap: "1rem" }}>
                  <div style={{ flex: 1.2 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: "0.5rem",
                        gap: "0.5rem",
                      }}
                    >
                      <label
                        style={{
                          display: "block",
                          fontSize: "0.8rem",
                          fontWeight: "bold",
                          color: "var(--ops-text-muted)",
                        }}
                      >
                        CANTIDAD
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          if (!selectedTask) return;
                          const nextOpen = !showCalc;
                          setShowCalc(nextOpen);
                          if (nextOpen) {
                            const baseU = resolveBaseUnit(selectedTask.unit);
                            const existing = conversions.find(
                              (c) =>
                                c.product_id === selectedTask.product_id &&
                                c.from_unit === calcUnit &&
                                c.to_unit === baseU,
                            );
                            const factorVal = existing ? Number(existing.conversion_factor) : 0;
                            if (factorVal > 0) {
                              setCalcFactor(String(factorVal));
                              const targetRem =
                                modalTargetQty ??
                                Math.max(0, (selectedTask.meta_neteo ?? selectedTask.total_requested) - (selectedTask.total_purchased || 0));
                              if (targetRem > 0) {
                                setCalcQty(String(Math.ceil(targetRem / factorVal)));
                              }
                            }
                          }
                        }}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "3px 9px",
                          borderRadius: "999px",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          border: showCalc
                            ? "1px solid var(--ops-accent-primary)"
                            : "1px solid var(--ops-border)",
                          backgroundColor: showCalc
                            ? "var(--ops-accent-primary-soft, rgba(16, 185, 129, 0.16))"
                            : "var(--ops-bg)",
                          color: showCalc
                            ? "var(--ops-accent-primary)"
                            : "var(--ops-text-muted)",
                          cursor: "pointer",
                        }}
                      >
                        <Calculator size={13} />
                        <span>{showCalc ? "Cerrar Calc" : "Calculadora"}</span>
                      </button>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        backgroundColor: "var(--ops-bg)",
                        borderRadius: "12px",
                        border: "1px solid var(--ops-border)",
                        overflow: "hidden",
                      }}
                    >
                      <input
                        type="text"
                        inputMode="decimal"
                        value={qty}
                        onChange={(e) => {
                          setQty(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.').replace(/^0+(?=\d)/, ''));
                          setCalcOrigin(null);
                        }}
                        placeholder="50"
                        style={{
                          flex: 1,
                          padding: "1rem",
                          border: "none",
                          background: "transparent",
                          color: "var(--ops-text)",
                          outline: "none",
                        }}
                      />
                      <select
                        value={purchaseUnit}
                        onChange={(e) => {
                          setPurchaseUnit(e.target.value);
                          setCalcOrigin(null);
                        }}
                        style={{
                          padding: "1rem 0.5rem",
                          background: "transparent",
                          border: "none",
                          color: "var(--ops-text)",
                          fontWeight: "bold",
                          outline: "none",
                        }}
                      >
                        <option
                          style={{ color: "black", backgroundColor: "white" }}
                          value="Kg"
                        >
                          Kg
                        </option>
                        <option
                          style={{ color: "black", backgroundColor: "white" }}
                          value="Bulto"
                        >
                          Bulto
                        </option>
                        <option
                          style={{ color: "black", backgroundColor: "white" }}
                          value="Caja"
                        >
                          Caja
                        </option>
                        <option
                          style={{ color: "black", backgroundColor: "white" }}
                          value="Canastilla"
                        >
                          Canas.
                        </option>
                        <option
                          style={{ color: "black", backgroundColor: "white" }}
                          value="Unidad"
                        >
                          Und
                        </option>
                      </select>
                    </div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.8rem",
                        fontWeight: "bold",
                        marginBottom: "0.5rem",
                        color: "var(--ops-text-muted)",
                      }}
                    >
                      PRECIO UNIT.
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={price}
                      onChange={(e) => {
                        setPrice(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.').replace(/^0+(?=\d)/, ''));
                        setCalcOrigin(null);
                      }}
                      placeholder="5000"
                      style={{
                        width: "100%",
                        padding: "1rem",
                        borderRadius: "12px",
                        backgroundColor: "var(--ops-bg)",
                        border: "1px solid var(--ops-border)",
                        color: "var(--ops-text)",
                      }}
                    />
                  </div>
                </div>

                {showCalc && selectedTask && (() => {
                  const baseU = resolveBaseUnit(selectedTask.unit);
                  const cQtyNum = parseFloat(calcQty.replace(",", "."));
                  const cFactorNum = parseFloat(calcFactor.replace(",", "."));
                  const cPriceNum = parseFloat(calcPrice.replace(",", "."));
                  const canPreview =
                    Number.isFinite(cQtyNum) && cQtyNum > 0 &&
                    Number.isFinite(cFactorNum) && cFactorNum > 0;
                  const previewQty = canPreview ? Math.round(cQtyNum * cFactorNum * 100) / 100 : 0;
                  const previewUnitPrice =
                    Number.isFinite(cFactorNum) && cFactorNum > 0 && Number.isFinite(cPriceNum) && cPriceNum > 0
                      ? Math.round((cPriceNum / cFactorNum) * 100) / 100
                      : 0;

                  const handleApplyCalculator = async () => {
                    if (!Number.isFinite(cQtyNum) || cQtyNum <= 0 || !Number.isFinite(cFactorNum) || cFactorNum <= 0 || !Number.isFinite(cPriceNum) || cPriceNum <= 0) {
                      setFormError("Completa cantidad, equivalencia y precio positivos en la calculadora.");
                      return;
                    }
                    const liquidatedQty = Math.round(cQtyNum * cFactorNum * 100) / 100;
                    const liquidatedUnitPrice = Math.round((cPriceNum / cFactorNum) * 100) / 100;
                    setQty(String(liquidatedQty));
                    setPrice(String(liquidatedUnitPrice));
                    setPurchaseUnit(baseU);
                    setCalcOrigin({
                      unit: calcUnit,
                      qty: cQtyNum,
                      factor: cFactorNum,
                      unit_price: cPriceNum,
                    });
                    setShowCalc(false);
                    setFormError(null);

                    // Persistencia best-effort en product_conversions (no bloqueante)
                    try {
                      const { data: upserted, error: upsertErr } = await supabase
                        .from("product_conversions")
                        .upsert(
                          {
                            product_id: selectedTask.product_id,
                            from_unit: calcUnit,
                            to_unit: baseU,
                            conversion_factor: cFactorNum,
                          },
                          { onConflict: "product_id,from_unit,to_unit" },
                        )
                        .select()
                        .single();
                      if (upsertErr) {
                        console.warn("No se pudo persistir conversión:", upsertErr.message);
                      } else if (upserted && isMounted.current) {
                        setConversions((prev) => [
                          upserted,
                          ...prev.filter(
                            (c) =>
                              !(
                                c.product_id === selectedTask.product_id &&
                                c.from_unit === calcUnit &&
                                c.to_unit === baseU
                              ),
                          ),
                        ]);
                      }
                    } catch (err) {
                      console.warn("Excepción al persistir conversión:", err);
                    }
                  };

                  const onCalcKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleApplyCalculator();
                    }
                  };

                  return (
                    <div
                      style={{
                        padding: "0.85rem",
                        borderRadius: "12px",
                        backgroundColor: "var(--ops-bg-elevated, var(--ops-bg))",
                        border: "1px solid var(--ops-accent-primary)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.65rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                        <span style={{ fontSize: "0.75rem", fontWeight: 800, color: "var(--ops-accent-primary)", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          <Calculator size={14} />
                          CALCULADORA RÁPIDA → {baseU.toUpperCase()}
                        </span>
                        {calcFactor && Number(calcFactor) > 0 && (
                          <span style={{ fontSize: "0.7rem", color: "var(--ops-text-muted)" }}>
                            1 {calcUnit} = {calcFactor} {baseU}
                          </span>
                        )}
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.55rem" }}>
                        <div>
                          <label style={{ display: "block", fontSize: "0.7rem", fontWeight: 700, color: "var(--ops-text-muted)", marginBottom: "0.25rem" }}>
                            PRESENTACIÓN
                          </label>
                          <select
                            value={calcUnit}
                            onChange={(e) => {
                              const nextUnit = e.target.value;
                              setCalcUnit(nextUnit);
                              const existing = conversions.find(
                                (c) =>
                                  c.product_id === selectedTask.product_id &&
                                  c.from_unit === nextUnit &&
                                  c.to_unit === baseU,
                              );
                              const factorVal = existing ? Number(existing.conversion_factor) : 0;
                              if (factorVal > 0) {
                                setCalcFactor(String(factorVal));
                                const targetRem =
                                  modalTargetQty ??
                                  Math.max(0, (selectedTask.meta_neteo ?? selectedTask.total_requested) - (selectedTask.total_purchased || 0));
                                if (targetRem > 0) {
                                  setCalcQty(String(Math.ceil(targetRem / factorVal)));
                                }
                              } else {
                                setCalcFactor("");
                              }
                            }}
                            style={{
                              width: "100%",
                              padding: "0.55rem 0.65rem",
                              borderRadius: "8px",
                              backgroundColor: "var(--ops-bg)",
                              border: "1px solid var(--ops-border)",
                              color: "var(--ops-text)",
                              fontWeight: 700,
                              fontSize: "0.85rem",
                            }}
                          >
                            {["Bulto", "Atado", "Canastilla", "Caja", "Arroba", "Paquete"].map((u) => (
                              <option key={u} value={u} style={{ color: "black", backgroundColor: "white" }}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label style={{ display: "block", fontSize: "0.7rem", fontWeight: 700, color: "var(--ops-text-muted)", marginBottom: "0.25rem" }}>
                            CANTIDAD ({calcUnit.toUpperCase()})
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={calcQty}
                            onChange={(e) => setCalcQty(e.target.value.replace(/[^0-9.,]/g, "").replace(",", ".").replace(/^0+(?=\d)/, ""))}
                            onKeyDown={onCalcKeyDown}
                            placeholder="Ej: 7"
                            style={{
                              width: "100%",
                              padding: "0.55rem 0.65rem",
                              borderRadius: "8px",
                              backgroundColor: "var(--ops-bg)",
                              border: "1px solid var(--ops-border)",
                              color: "var(--ops-text)",
                              fontSize: "0.85rem",
                            }}
                          />
                        </div>

                        <div>
                          <label style={{ display: "block", fontSize: "0.7rem", fontWeight: 700, color: "var(--ops-text-muted)", marginBottom: "0.25rem" }}>
                            {baseU.toUpperCase()} POR {calcUnit.toUpperCase()}
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={calcFactor}
                            onChange={(e) => setCalcFactor(e.target.value.replace(/[^0-9.,]/g, "").replace(",", ".").replace(/^0+(?=\d)/, ""))}
                            onKeyDown={onCalcKeyDown}
                            placeholder="Ej: 10"
                            style={{
                              width: "100%",
                              padding: "0.55rem 0.65rem",
                              borderRadius: "8px",
                              backgroundColor: "var(--ops-bg)",
                              border: "1px solid var(--ops-border)",
                              color: "var(--ops-text)",
                              fontSize: "0.85rem",
                            }}
                          />
                        </div>

                        <div>
                          <label style={{ display: "block", fontSize: "0.7rem", fontWeight: 700, color: "var(--ops-text-muted)", marginBottom: "0.25rem" }}>
                            PRECIO POR {calcUnit.toUpperCase()}
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={calcPrice}
                            onChange={(e) => setCalcPrice(e.target.value.replace(/[^0-9.,]/g, "").replace(",", ".").replace(/^0+(?=\d)/, ""))}
                            onKeyDown={onCalcKeyDown}
                            placeholder="Ej: 24000"
                            style={{
                              width: "100%",
                              padding: "0.55rem 0.65rem",
                              borderRadius: "8px",
                              backgroundColor: "var(--ops-bg)",
                              border: "1px solid var(--ops-border)",
                              color: "var(--ops-text)",
                              fontSize: "0.85rem",
                            }}
                          />
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", paddingTop: "0.15rem" }}>
                        <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--ops-text)" }}>
                          {canPreview
                            ? `= ${formatNumber(previewQty)} ${baseU}${previewUnitPrice > 0 ? ` · $${formatNumber(previewUnitPrice)}/${baseU}` : ""}`
                            : `Ingresa cantidad, ${baseU}/${calcUnit} y precio`}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleApplyCalculator()}
                          style={{
                            padding: "0.45rem 0.9rem",
                            borderRadius: "8px",
                            border: "none",
                            backgroundColor: "var(--ops-accent-primary)",
                            color: "#FFFFFF",
                            fontWeight: 800,
                            fontSize: "0.8rem",
                            cursor: "pointer",
                          }}
                        >
                          Aplicar
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {(() => {
                  const enteredQtyNum = parseFloat(qty.replace(',', '.'));
                  const targetNum = modalTargetQty ?? Math.max(0, (selectedTask?.meta_neteo ?? selectedTask?.total_requested ?? 0) - (selectedTask?.total_purchased || 0));
                  if (!Number.isFinite(enteredQtyNum) || enteredQtyNum <= 0 || targetNum <= 0) return null;
                  if (enteredQtyNum <= targetNum + 0.009) return null;
                  const extraQty = Math.round((enteredQtyNum - targetNum) * 100) / 100;
                  return (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "0.55rem 0.75rem",
                        borderRadius: "10px",
                        backgroundColor: "var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.16))",
                        border: "1px solid var(--ops-card-partial-border, rgba(245, 158, 11, 0.45))",
                        color: "var(--ops-pill-partial-text, #FCD34D)",
                        fontSize: "0.78rem",
                        fontWeight: 800,
                      }}
                    >
                      <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                      <span>
                        Sobrecompra: +{formatNumber(extraQty)} {purchaseUnit} por encima de lo pendiente ({formatNumber(targetNum)} {purchaseUnit})
                      </span>
                    </div>
                  );
                })()}

                {(() => {
                  const enteredPrice = parseFloat(price.replace(',', '.'));
                  const medianKey = selectedTask ? buildWeeklyMedianKey(selectedTask.product_id, purchaseUnit) : '';
                  const weeklyMedian = medianKey ? (weeklyMedianByKey[medianKey] || 0) : 0;
                  const thresholdPct = Number(rolloverPolicy?.price_alert_threshold_pct) > 0 ? Number(rolloverPolicy.price_alert_threshold_pct) : 15;
                  if (!Number.isFinite(enteredPrice) || enteredPrice <= 0 || weeklyMedian <= 0) return null;
                  if (enteredPrice <= weeklyMedian * (1 + thresholdPct / 100)) return null;
                  const pctOver = Math.round(((enteredPrice - weeklyMedian) / weeklyMedian) * 100);
                  return (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "0.55rem 0.75rem",
                        borderRadius: "10px",
                        backgroundColor: "var(--ops-pill-partial-bg, rgba(245, 158, 11, 0.16))",
                        border: "1px solid var(--ops-card-partial-border, rgba(245, 158, 11, 0.45))",
                        color: "var(--ops-pill-partial-text, #FCD34D)",
                        fontSize: "0.78rem",
                        fontWeight: 800,
                      }}
                    >
                      <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                      <span>
                        Sobreprecio +{pctOver}% vs mediana 7d ({formatMoney(Math.round(weeklyMedian))}/{purchaseUnit}) · umbral {thresholdPct}%
                      </span>
                    </div>
                  );
                })()}

                {(() => {
                  const pickupOptions = [
                    { label: "Ya mismo", activeLabel: "Ya mismo", value: 0 },
                    { label: "30m", activeLabel: "En 30m", value: 30 },
                    { label: "1h", activeLabel: "En 1h", value: 60 },
                    { label: "2h", activeLabel: "En 2h", value: 120 },
                    { label: "+2h", activeLabel: "En +2h", value: 240 },
                  ];
                  const activeOpt = pickupOptions.find((t) => t.value === pickupTimeMinutes) || pickupOptions[0];
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                        <button
                          type="button"
                          onClick={() => setShowPickupTimeOptions((prev) => !prev)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.45rem",
                            padding: "0.45rem 0.75rem",
                            borderRadius: "10px",
                            border: "1px solid var(--ops-border)",
                            backgroundColor: "var(--ops-surface)",
                            color: "var(--ops-text)",
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          <Clock size={14} style={{ color: "var(--ops-primary)" }} />
                          <span>Recogida: {activeOpt.activeLabel}</span>
                          <span style={{ color: "var(--ops-primary)", fontWeight: 800 }}>· Cambiar</span>
                        </button>
                      </div>

                      {showPickupTimeOptions && (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(58px, 1fr))",
                            gap: "0.5rem",
                          }}
                        >
                          {pickupOptions.map((time) => (
                            <button
                              key={time.label}
                              type="button"
                              style={{
                                minHeight: "48px",
                                padding: "0.65rem 0.25rem",
                                borderRadius: "10px",
                                border: `2px solid ${pickupTimeMinutes === time.value ? "var(--ops-primary)" : "var(--ops-border)"}`,
                                backgroundColor:
                                  pickupTimeMinutes === time.value
                                    ? "rgba(16, 185, 129, 0.14)"
                                    : "transparent",
                                color:
                                  pickupTimeMinutes === time.value
                                    ? "var(--ops-primary)"
                                    : "var(--ops-text)",
                                fontSize: "0.82rem",
                                fontWeight: "800",
                                cursor: "pointer",
                              }}
                              onClick={() => {
                                setPickupTimeMinutes(time.value);
                                setShowPickupTimeOptions(false);
                              }}
                            >
                              {time.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {showLocationContingency && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", padding: "0.75rem", backgroundColor: "var(--ops-surface)", borderRadius: "12px", border: "1px dashed var(--ops-border)" }}>
                      <input
                        type="text"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="Ej: Bodega 4 · Puesto 12"
                        style={{
                          width: "100%",
                          padding: "0.75rem 0.9rem",
                          borderRadius: "10px",
                          backgroundColor: "var(--ops-bg)",
                          border: "1px solid var(--ops-border)",
                          color: "var(--ops-text)",
                          fontSize: "0.85rem",
                        }}
                      />
                      <div style={{ display: "flex", gap: "0.75rem" }}>
                      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                        <span style={{ fontSize: "0.7rem", color: "var(--ops-text-muted)", fontWeight: "600" }}>BODEGA</span>
                        <input
                          list="bodegas-list"
                          value={contingencyBodega}
                          onChange={(e) => {
                            setContingencyBodega(e.target.value);
                            const newBodega = e.target.value ? `Bodega ${e.target.value}` : "";
                            const currentPuesto = contingencyPuesto ? `Puesto ${contingencyPuesto}` : "";
                            setLocation([newBodega, currentPuesto].filter(Boolean).join(" · "));
                          }}
                          placeholder="Elegir o escribir..."
                          style={{
                            width: "100%",
                            padding: "0.6rem 0.8rem",
                            borderRadius: "8px",
                            border: "1px solid var(--ops-border)",
                            fontSize: "0.8rem",
                            outline: "none",
                            backgroundColor: "var(--ops-bg)",
                            color: "var(--ops-text)",
                          }}
                        />
                        <datalist id="bodegas-list">
                          {availableBodegas.map(b => <option key={b} value={b} />)}
                        </datalist>
                      </div>

                      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                        <span style={{ fontSize: "0.7rem", color: "var(--ops-text-muted)", fontWeight: "600" }}>PUESTO</span>
                        <input
                          list="puestos-list"
                          value={contingencyPuesto}
                          onChange={(e) => {
                            setContingencyPuesto(e.target.value);
                            const currentBodega = contingencyBodega ? `Bodega ${contingencyBodega}` : "";
                            const newPuesto = e.target.value ? `Puesto ${e.target.value}` : "";
                            setLocation([currentBodega, newPuesto].filter(Boolean).join(" · "));
                          }}
                          placeholder="Elegir o escribir..."
                          style={{
                            width: "100%",
                            padding: "0.6rem 0.8rem",
                            borderRadius: "8px",
                            border: "1px solid var(--ops-border)",
                            fontSize: "0.8rem",
                            outline: "none",
                            backgroundColor: "var(--ops-bg)",
                            color: "var(--ops-text)",
                          }}
                        />
                        <datalist id="puestos-list">
                          {availablePuestos.map(p => <option key={p} value={p} />)}
                        </datalist>
                      </div>
                      </div>
                    </div>
                  )}

                <div style={{ marginBottom: "1rem" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "0.8rem",
                      fontWeight: "bold",
                      marginBottom: "0.5rem",
                      color: "var(--ops-primary)",
                    }}
                  >
                    MÉTODO DE PAGO *
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('cash')}
                      style={{
                        minHeight: "52px",
                        padding: "0.75rem 0.5rem",
                        borderRadius: "10px",
                        border: paymentMethod === 'cash' ? "2px solid #10B981" : "1px solid var(--ops-border)",
                        backgroundColor: paymentMethod === 'cash' ? "rgba(16, 185, 129, 0.15)" : "var(--ops-bg)",
                        color: paymentMethod === 'cash' ? "#10B981" : "var(--ops-text)",
                        fontWeight: "800",
                        fontSize: "0.85rem",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px"
                      }}
                    >
                      <Banknote size={16} /> En Efectivo
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('credit')}
                      style={{
                        minHeight: "52px",
                        padding: "0.75rem 0.5rem",
                        borderRadius: "10px",
                        border: paymentMethod === 'credit' ? "2px solid #38BDF8" : "1px solid var(--ops-border)",
                        backgroundColor: paymentMethod === 'credit' ? "rgba(56, 189, 248, 0.15)" : "var(--ops-bg)",
                        color: paymentMethod === 'credit' ? "#38BDF8" : "var(--ops-text)",
                        fontWeight: "800",
                        fontSize: "0.85rem",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "6px"
                      }}
                    >
                      <CreditCard size={16} /> A Crédito
                      {(() => {
                        const prov = providers.find((p) => p.id === selectedProvider);
                        if (prov?.type === 'credito' && prov?.payment_condition) {
                          return <span style={{ fontSize: "0.7rem", opacity: 0.9 }}>({prov.payment_condition})</span>;
                        }
                        return null;
                      })()}
                    </button>
                  </div>
                </div>

                <VendorSignaturePad
                  value={vendorSignatureData}
                  onChange={setVendorSignatureData}
                  disabled={submitting}
                  defaultOpen={paymentMethod === 'cash'}
                />

                {formError && (
                  <div
                    style={{
                      padding: "0.8rem",
                      backgroundColor: "#FEF2F2",
                      border: "1px solid #FECACA",
                      borderRadius: "8px",
                      color: "#B91C1C",
                      fontSize: "0.85rem",
                      fontWeight: "600",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      marginTop: "0.5rem",
                    }}
                  >
                    <Ban size={16} className="inline-block text-rose-500 mr-1" /> {formError}
                  </div>
                )}

                {(() => {
                  const liveTotal = (parseFloat(qty) || 0) * (parseFloat(price) || 0);
                  const availableCash = receivedCash - spentCash;
                  const isCashOverdraft = paymentMethod === 'cash' && liveTotal > 0 && liveTotal > availableCash;
                  const overdraftDiff = liveTotal - Math.max(0, availableCash);
                  return (
                    <>
                      {isCashOverdraft && (
                        <div
                          style={{
                            marginBottom: "0.55rem",
                            padding: "0.7rem 0.85rem",
                            borderRadius: "10px",
                            backgroundColor: "rgba(245, 158, 11, 0.16)",
                            border: "1.5px solid #F59E0B",
                            color: "#FDE68A",
                            fontSize: "0.78rem",
                            fontWeight: 800,
                            display: "flex",
                            alignItems: "flex-start",
                            gap: "0.5rem",
                            lineHeight: 1.35,
                          }}
                        >
                          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: "2px", color: "#FBBF24" }} />
                          <div style={{ flex: 1 }}>
                            <span>
                              Excede tu saldo en mano por <strong>{formatMoney(overdraftDiff)}</strong> (Saldo actual: {formatMoney(availableCash)}). Pide refuerzo en Compras &amp; Caja o cámbiala a Crédito.
                            </span>
                            <button
                              type="button"
                              onClick={() => setPaymentMethod("credit")}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                marginLeft: "0.5rem",
                                padding: "2px 8px",
                                borderRadius: "6px",
                                border: "1px solid #38BDF8",
                                backgroundColor: "rgba(14, 165, 233, 0.18)",
                                color: "#BAE6FD",
                                fontSize: "0.72rem",
                                fontWeight: 900,
                                cursor: "pointer",
                              }}
                            >
                              Cambiar a Crédito
                            </button>
                          </div>
                        </div>
                      )}
                      <button
                        onClick={handleSavePurchase}
                        disabled={submitting}
                        style={{
                          width: "100%",
                          minHeight: "56px",
                          padding: "1rem",
                          borderRadius: "12px",
                          backgroundColor: "#10B981",
                          color: "#031810",
                          border: "none",
                          fontWeight: 900,
                          fontSize: "1.05rem",
                          fontVariantNumeric: "tabular-nums",
                          marginTop: "0.5rem",
                          boxShadow: "0 4px 6px rgba(16, 185, 129, 0.2)",
                          opacity: submitting ? 0.6 : 1,
                          cursor: "pointer",
                        }}
                      >
                        {submitting
                          ? "GUARDANDO..."
                          : liveTotal > 0
                            ? `REGISTRAR COMPRA · ${formatMoney(liveTotal)}`
                            : "REGISTRAR COMPRA"}
                      </button>
                    </>
                  );
                })()}

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                    marginTop: "0.25rem",
                    paddingTop: "0.5rem",
                    borderTop: "1px dashed var(--ops-border)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setIsSubstituting(true)}
                    style={{
                      padding: "0.4rem 0.75rem",
                      border: "1px solid var(--ops-border)",
                      borderRadius: "8px",
                      backgroundColor: "transparent",
                      color: "var(--ops-text-muted)",
                      fontSize: "0.74rem",
                      fontWeight: 600,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <RefreshCw size={12} /> Sustituir Producto
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const missing = modalTargetQty !== null
                        ? Math.max(0, modalTargetQty)
                        : Math.max(0, (selectedTask.meta_neteo ?? selectedTask.total_requested) - (selectedTask.total_purchased || 0));
                      setShortageQty(String(missing));
                      setIsShortageModalOpen(true);
                    }}
                    style={{
                      padding: "0.4rem 0.75rem",
                      border: "1px solid rgba(245, 158, 11, 0.45)",
                      borderRadius: "8px",
                      backgroundColor: "rgba(245, 158, 11, 0.08)",
                      color: "#F59E0B",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <AlertTriangle size={12} /> Declarar Escaso ("No lo hay")
                  </button>
                </div>
                </>
                )}
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "1rem",
                }}
              >
                <p
                  style={{
                    color: "#FBBF24",
                    fontSize: "0.85rem",
                    fontWeight: "bold",
                  }}
                >
                  Buscar alternativa:
                </p>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    type="text"
                    value={searchSub}
                    onChange={(e) => setSearchSub(e.target.value)}
                    placeholder="Nombre del producto..."
                    style={{
                      flex: 1,
                      padding: "0.75rem",
                      borderRadius: "8px",
                      backgroundColor: "var(--ops-bg)",
                      border: "1px solid var(--ops-border)",
                      color: "var(--ops-text)",
                    }}
                  />
                  <button
                    onClick={handleSubSearch}
                    style={{
                      padding: "0.75rem",
                      backgroundColor: "var(--ops-primary)",
                      border: "none",
                      borderRadius: "8px",
                      color: "white",
                    }}
                  >
                    <Search size={16} />
                  </button>
                </div>

                {subResults.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => confirmSubstitution(p)}
                    style={{
                      padding: "0.75rem",
                      backgroundColor: "var(--ops-bg)",
                      borderRadius: "8px",
                      border: "1px solid var(--ops-border)",
                    }}
                  >
                    <div style={{ fontWeight: "bold" }}>{p.name}</div>
                    <div
                      style={{
                        fontSize: "0.7rem",
                        color: "var(--ops-text-muted)",
                      }}
                    >
                      {p.category} - {p.unit_of_measure}
                    </div>
                  </div>
                ))}

                <button
                  onClick={() => setIsSubstituting(false)}
                  style={{
                    marginTop: "1rem",
                    background: "none",
                    border: "none",
                    color: "var(--ops-text-muted)",
                    fontSize: "0.8rem",
                  }}
                >
                  ← Volver sin cambios
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Onboarding Guide Modal (Carrusel del Profesor) */}
      {showGuide && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          zIndex: 9000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '1.5rem',
          animation: 'fadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1)'
        }}>
          <style dangerouslySetInnerHTML={{__html: `
            @keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
            @keyframes float {
              0%, 100% { transform: translateY(0px); }
              50% { transform: translateY(-8px); }
            }
            @keyframes pulse-glow {
              0%, 100% { transform: scale(1); opacity: 0.6; }
              50% { transform: scale(1.05); opacity: 1; }
            }
            @keyframes dash {
              to {
                stroke-dashoffset: -20;
              }
            }
            @keyframes modalEntrance {
              from { transform: scale(0.95); opacity: 0; }
              to { transform: scale(1); opacity: 1; }
            }
            .animate-float { animation: float 3s ease-in-out infinite; }
            .animate-float-delayed { animation: float 3s ease-in-out infinite; animation-delay: 1.5s; }
            .animate-pulse-glow { animation: pulse-glow 2s ease-in-out infinite; }
            .animate-dash { stroke-dasharray: 6; animation: dash 1.5s linear infinite; }
            .modal-content-card {
              animation: modalEntrance 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
            }
          `}} />

          <div 
            className="modal-content-card"
            style={{
              backgroundColor: 'rgba(30, 41, 59, 0.85)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              borderRadius: '28px',
              width: '100%',
              maxWidth: '460px',
              padding: '2.2rem',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 20px 40px rgba(0,0,0,0.5), inset 0 0 0 1px rgba(255,255,255,0.05)',
              color: '#F8FAFC',
              position: 'relative'
            }}
          >
            {/* Close Button */}
            <button
              onClick={() => setShowGuide(false)}
              style={{
                position: 'absolute', top: '1.25rem', right: '1.25rem',
                width: '32px', height: '32px', borderRadius: '50%',
                backgroundColor: 'rgba(255,255,255,0.08)',
                border: 'none', color: '#94A3B8',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', transition: 'all 0.2s ease',
                fontWeight: 'bold'
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.2)';
                e.currentTarget.style.color = '#EF4444';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.08)';
                e.currentTarget.style.color = '#94A3B8';
              }}
            >
              <X size={18} />
            </button>

            {/* Step Content */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
              
              {/* Animated Illustration Area */}
              <div style={{ height: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.5rem', width: '100%' }}>
                {guideStep === 0 && (
                  <svg width="120" height="120" viewBox="0 0 120 120" className="animate-float">
                    <defs>
                      <radialGradient id="glow" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.4" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <circle cx="60" cy="65" r="45" fill="url(#glow)" className="animate-pulse-glow" />
                    <rect x="35" y="40" width="50" height="45" rx="8" fill="none" stroke="#10B981" strokeWidth="3" />
                    <line x1="35" y1="52" x2="85" y2="52" stroke="#10B981" strokeWidth="2" />
                    <circle cx="50" cy="65" r="4" fill="#3B82F6" />
                    <circle cx="70" cy="65" r="4" fill="#3B82F6" />
                    <path d="M 52 74 Q 60 79 68 74" stroke="#F59E0B" strokeWidth="3" fill="none" strokeLinecap="round" />
                    <path d="M 60 20 L 60 30" stroke="#10B981" strokeWidth="3" strokeLinecap="round" />
                    <circle cx="60" cy="16" r="3" fill="#10B981" />
                  </svg>
                )}
                {guideStep === 1 && (
                  <svg width="180" height="120" viewBox="0 0 180 120">
                    <rect x="10" y="40" width="45" height="30" rx="6" fill="none" stroke="#64748B" strokeWidth="2" />
                    <text x="32" y="59" fill="#94A3B8" fontSize="10" fontWeight="bold" textAnchor="middle">PED</text>
                    <line x1="55" y1="55" x2="68" y2="55" stroke="#3B82F6" strokeWidth="2" className="animate-dash" />
                    
                    <rect x="68" y="40" width="45" height="30" rx="6" fill="none" stroke="#F59E0B" strokeWidth="2" />
                    <text x="90" y="59" fill="#F59E0B" fontSize="9" fontWeight="bold" textAnchor="middle">STOCK</text>
                    <line x1="113" y1="55" x2="125" y2="55" stroke="#3B82F6" strokeWidth="2" className="animate-dash" />
                    
                    <rect x="125" y="40" width="45" height="30" rx="6" fill="none" stroke="#10B981" strokeWidth="2" />
                    <text x="147" y="59" fill="#10B981" fontSize="10" fontWeight="bold" textAnchor="middle">META</text>
                    
                    <path d="M 90 20 L 90 40" stroke="#EF4444" strokeWidth="2" strokeDasharray="3" />
                    <text x="90" y="15" fill="#EF4444" fontSize="10" textAnchor="middle">Neteo</text>
                  </svg>
                )}
                {guideStep === 2 && (
                  <svg width="120" height="120" viewBox="0 0 120 120">
                    <circle cx="60" cy="60" r="30" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="8" />
                    <circle cx="60" cy="35" r="12" fill="rgba(239, 68, 68, 0.2)" stroke="#EF4444" strokeWidth="2" className="animate-pulse-glow" />
                    <circle cx="60" cy="35" r="4" fill="#EF4444" />
                    <circle cx="35" cy="75" r="12" fill="rgba(245, 158, 11, 0.2)" stroke="#F59E0B" strokeWidth="2" style={{ animation: 'pulse-glow 2s infinite', animationDelay: '0.6s' }} />
                    <circle cx="35" cy="75" r="4" fill="#F59E0B" />
                    <circle cx="85" cy="75" r="12" fill="rgba(234, 179, 8, 0.2)" stroke="#EAB308" strokeWidth="2" style={{ animation: 'pulse-glow 2s infinite', animationDelay: '1.2s' }} />
                    <circle cx="85" cy="75" r="4" fill="#EAB308" />
                  </svg>
                )}
                {guideStep === 3 && (
                  <svg width="120" height="120" viewBox="0 0 120 120" className="animate-float">
                    <path d="M 70 20 L 40 60 L 60 60 L 50 100 L 80 50 L 60 50 Z" fill="#F59E0B" className="animate-pulse-glow" style={{ transformOrigin: 'center' }} />
                    <circle cx="60" cy="60" r="40" fill="none" stroke="#10B981" strokeWidth="2" strokeDasharray="4 8" className="animate-dash" />
                  </svg>
                )}
                {guideStep === 4 && (
                  <svg width="120" height="120" viewBox="0 0 120 120">
                    <circle cx="60" cy="60" r="40" fill="none" stroke="#10B981" strokeWidth="3" />
                    <path d="M 45 60 L 55 70 L 80 45" fill="none" stroke="#10B981" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx="60" cy="60" r="48" fill="none" stroke="#3B82F6" strokeWidth="1" strokeDasharray="3 6" className="animate-dash" />
                  </svg>
                )}
              </div>

              {/* Title */}
              <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '1.25rem', fontWeight: '900', color: '#FFFFFF' }}>
                {guideStep === 0 && "¡Bienvenido a Compras!"}
                {guideStep === 1 && "Fórmula de Neteo Inteligente"}
                {guideStep === 2 && "Semáforo y Burbuja de Alertas"}
                {guideStep === 3 && "Acciones Rápidas (Compra Rápida / Cierre)"}
                {guideStep === 4 && "Resolución de Novedades"}
              </h4>

              {/* Description */}
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#94A3B8', lineHeight: '1.5', minHeight: '60px' }}>
                {guideStep === 0 && "Esta interfaz te permite ver qué productos comprar para mañana de acuerdo a la demanda real consolidada. Se calcula cruzando stock, pedidos y existencias de seguridad."}
                {guideStep === 1 && "La meta neta se calcula restando el stock de bodega de forma secuencial. El stock mínimo de seguridad se añade únicamente a la primera variante del producto para no duplicar compras."}
                {guideStep === 2 && "Las devoluciones, faltantes y advertencias de calidad se propagan automáticamente aquí y elevan la tarjeta al inicio para que tomes acción inmediata sin demoras."}
                {guideStep === 3 && "Usa el botón de rayo para comprar al instante con tu último proveedor usando memoria inteligente. Usa la bandera para cerrar la meta si hay una entrega parcial aceptada."}
                {guideStep === 4 && "Cuando hay una novedad, el formulario se bloquea temporalmente. Elige reprogramar la recogida, comprar a otro proveedor, o aceptar la entrega parcial cerrando la brecha."}
              </p>

              {/* Progress Dots */}
              <div style={{ display: 'flex', gap: '0.5rem', margin: '1.5rem 0' }}>
                {[0, 1, 2, 3, 4].map((step) => (
                  <div
                    key={step}
                    onClick={() => setGuideStep(step)}
                    style={{
                      width: guideStep === step ? '20px' : '8px',
                      height: '8px',
                      borderRadius: '4px',
                      backgroundColor: guideStep === step ? 'var(--ops-primary)' : '#475569',
                      cursor: 'pointer',
                      transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
                    }}
                  />
                ))}
              </div>

              {/* Navigation Buttons */}
              <div style={{ display: 'flex', width: '100%', gap: '0.75rem', marginTop: '0.5rem' }}>
                {guideStep > 0 ? (
                  <button
                    onClick={() => setGuideStep(prev => prev - 1)}
                    style={{
                      flex: 1, padding: '0.75rem', borderRadius: '12px',
                      backgroundColor: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)',
                      color: '#F8FAFC', fontWeight: 'bold', fontSize: '0.85rem', cursor: 'pointer',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    Atrás
                  </button>
                ) : (
                  <div style={{ flex: 1 }} />
                )}

                {guideStep < 4 ? (
                  <button
                    onClick={() => setGuideStep(prev => prev + 1)}
                    style={{
                      flex: 2, padding: '0.75rem', borderRadius: '12px',
                      backgroundColor: 'var(--ops-primary)', border: 'none',
                      color: 'white', fontWeight: 'bold', fontSize: '0.85rem', cursor: 'pointer',
                      transition: 'all 0.2s ease',
                      boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)'
                    }}
                  >
                    Siguiente
                  </button>
                ) : (
                  <button
                    onClick={() => setShowGuide(false)}
                    style={{
                      flex: 2, padding: '0.75rem', borderRadius: '12px',
                      backgroundColor: 'var(--ops-primary)', border: 'none',
                      color: 'white', fontWeight: 'bold', fontSize: '0.85rem', cursor: 'pointer',
                      transition: 'all 0.2s ease',
                      boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)'
                    }}
                  >
                    Comenzar
                  </button>
                )}
              </div>

            </div>
          </div>
        </div>
      )}

      {/* MODAL DE DECLARACIÓN DE ESCASEZ (ALIMENTA COL K DE LA SÁBANA) */}
      {isShortageModalOpen && selectedTask && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.75)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1100,
            padding: "1rem",
          }}
        >
          <div
            style={{
              backgroundColor: "var(--ops-surface)",
              borderRadius: "16px",
              padding: "1.5rem",
              width: "100%",
              maxWidth: "460px",
              border: "1px solid var(--ops-border)",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.3)",
              color: "var(--ops-text)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "1rem", color: "#D97706" }}>
              <AlertTriangle size={24} />
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: "800" }}>Declarar Producto Escaso ("No lo hay")</h3>
            </div>

            <p style={{ fontSize: "0.85rem", color: "var(--ops-text-muted)", marginBottom: "1rem", lineHeight: "1.4" }}>
              Esta acción notificará al módulo de Picking y registrará la salida en la <strong>Columna K (Producto Escaso)</strong> de la Sábana Diaria de Inventario para cuadrar el balance de masa.
            </p>

            <div style={{ marginBottom: "1rem", backgroundColor: "rgba(0,0,0,0.03)", padding: "0.8rem", borderRadius: "8px" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--ops-text-muted)", fontWeight: "bold" }}>PRODUCTO</div>
              <div style={{ fontSize: "0.95rem", fontWeight: "800", marginTop: "2px" }}>
                {selectedTask.accounting_id ? `#${selectedTask.accounting_id} ` : ""}{selectedTask.product_name}
              </div>
            </div>

            <div style={{ marginBottom: "1rem" }}>
              <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "bold", marginBottom: "0.3rem" }}>
                CANTIDAD ESCASA ({selectedTask.unit})
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={shortageQty}
                onChange={(e) => setShortageQty(e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.').replace(/^0+(?=\d)/, ''))}
                placeholder="Cantidad no encontrada..."
                style={{
                  width: "100%",
                  padding: "0.8rem",
                  borderRadius: "8px",
                  border: "1px solid var(--ops-border)",
                  backgroundColor: "var(--ops-bg)",
                  color: "var(--ops-text)",
                  fontWeight: "bold",
                  fontSize: "1rem",
                }}
              />
            </div>

            <div style={{ marginBottom: "1.5rem" }}>
              <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "bold", marginBottom: "0.3rem" }}>
                MOTIVO DEL REPORTE
              </label>
              <select
                value={shortageReason}
                onChange={(e) => setShortageReason(e.target.value)}
                style={{
                  width: "100%",
                  padding: "0.8rem",
                  borderRadius: "8px",
                  border: "1px solid var(--ops-border)",
                  backgroundColor: "var(--ops-bg)",
                  color: "var(--ops-text)",
                  fontSize: "0.85rem",
                }}
              >
                <option value="Agotado en plaza / No lo hay">Agotado en plaza / No lo hay</option>
                <option value="Calidad pésima en mercado / No apto">Calidad pésima en mercado / No apto</option>
                <option value="Precio especulativo exorbitante">Precio especulativo exorbitante</option>
                <option value="Proveedor no despachó / Bloqueo vial">Proveedor no despachó / Bloqueo vial</option>
                <option value="Cosecha terminada / Fuera de temporada">Cosecha terminada / Fuera de temporada</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: "0.8rem" }}>
              <button
                onClick={() => setIsShortageModalOpen(false)}
                disabled={isSubmittingShortage}
                style={{
                  flex: 1,
                  padding: "0.8rem",
                  borderRadius: "8px",
                  border: "1px solid var(--ops-border)",
                  backgroundColor: "transparent",
                  color: "var(--ops-text-muted)",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmShortage}
                disabled={isSubmittingShortage}
                style={{
                  flex: 1,
                  padding: "0.8rem",
                  borderRadius: "8px",
                  border: "none",
                  backgroundColor: "#D97706",
                  color: "white",
                  fontWeight: "800",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  boxShadow: "0 4px 6px rgba(217, 119, 6, 0.25)",
                }}
              >
                {isSubmittingShortage ? "Registrando..." : "Confirmar Escasez"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Cierre de Caja del Comprador (Partida Doble) */}
      {showCloseCashModal && activeCashBudgetObj && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(0,0,0,0.7)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1rem",
          }}
          onClick={() => setShowCloseCashModal(false)}
        >
          <div
            style={{
              backgroundColor: "var(--ops-surface)",
              border: "1px solid var(--ops-border)",
              borderRadius: "16px",
              padding: "1.25rem",
              maxWidth: "420px",
              width: "100%",
              color: "var(--ops-text)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: "0 0 0.35rem 0", fontSize: "1rem", fontWeight: 900 }}>
              Cerrar mi Caja — Partida Doble
            </h3>
            <p style={{ margin: "0 0 1rem 0", fontSize: "0.78rem", color: "var(--ops-text-muted)" }}>
              Saldo esperado en mano: <strong>{formatMoney(Math.max(0, receivedCash - spentCash))}</strong>
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.74rem", fontWeight: 700, marginBottom: "4px" }}>
                  Efectivo físico a devolver hoy (COP)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={declaredReturnStr}
                  onChange={(e) => setDeclaredReturnStr(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "0.65rem",
                    borderRadius: "8px",
                    border: "1px solid var(--ops-border)",
                    backgroundColor: "var(--ops-bg)",
                    color: "var(--ops-text)",
                    fontWeight: 800,
                  }}
                />
              </div>
              <div style={{ fontSize: "0.72rem", color: "var(--ops-text-muted)" }}>
                Operación cero-arrastre: todo sobrante se devuelve al cierre del turno.
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.6rem", marginTop: "1.1rem" }}>
              <button
                type="button"
                onClick={() => setShowCloseCashModal(false)}
                style={{
                  padding: "0.55rem 0.9rem",
                  borderRadius: "8px",
                  border: "1px solid var(--ops-border)",
                  backgroundColor: "transparent",
                  color: "var(--ops-text-muted)",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={cashActionLoading}
                onClick={handleDeclareCloseCash}
                style={{
                  padding: "0.55rem 1rem",
                  borderRadius: "8px",
                  border: "none",
                  backgroundColor: "#10B981",
                  color: "#031810",
                  fontWeight: 900,
                  cursor: cashActionLoading ? "not-allowed" : "pointer",
                }}
              >
                Confirmar Cierre
              </button>
            </div>
          </div>
        </div>
      )}

      <ProcurementAccountingVoucherPrint
        isOpen={showVoucherPrintModal}
        onClose={() => setShowVoucherPrintModal(false)}
        targetDate={selectedDate || targetDateLabel}
        buyerName={buyerName}
        receivedCash={receivedCash}
        purchases={buyerDayPurchases.map((p: any): VoucherPurchaseRow => {
          const catProd = catalogById[p.product_id];
          const taskMatch = tasks.find((t) => t.id === p.task_id || t.product_id === p.product_id);
          return {
            id: p.id,
            productName: catProd?.name || taskMatch?.product_name || "Producto",
            accountingId: catProd?.accounting_id ?? taskMatch?.accounting_id ?? null,
            quantity: Number(p.quantity) || 0,
            unit: p.purchase_unit || taskMatch?.unit || "Kg",
            unitPrice: Number(p.unit_price) || 0,
            totalCost: Number(p.total_cost) || 0,
            paymentMethod: p.payment_method || "cash",
            paymentCondition: p.provider?.payment_condition ?? null,
            providerName: p.provider?.name || "Proveedor",
            providerTaxId: p.provider?.tax_id ?? null,
            warehouseLocation: p.provider?.warehouse_location ?? null,
            puesto: p.provider?.puesto ?? null,
            createdAt: p.created_at ?? null,
          };
        })}
      />

      {/* Hamburger Menu Sheet */}
      <OpsMenuSheet
        isOpen={showMenuSheet}
        title="Opciones de Compras"
        onClose={() => setShowMenuSheet(false)}
        topSlot={
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                handleSelectOperationalDate(yesterdayBogota);
                setShowMenuSheet(false);
              }}
              style={{
                flex: 1,
                minHeight: '48px',
                borderRadius: '10px',
                border: selectedDate === yesterdayBogota ? '1.5px solid #94A3B8' : '1px solid #243247',
                backgroundColor: selectedDate === yesterdayBogota ? 'rgba(148, 163, 184, 0.16)' : '#111927',
                color: selectedDate === yesterdayBogota ? '#F1F5F9' : '#FFFFFF',
                fontWeight: 800,
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              Ayer · {formatBogotaDate(yesterdayBogota, { day: 'numeric', month: 'short' })}
            </button>
            <button
              type="button"
              onClick={() => {
                handleSelectOperationalDate(todayBogota);
                setShowMenuSheet(false);
              }}
              style={{
                flex: 1,
                minHeight: '48px',
                borderRadius: '10px',
                border: selectedDate === todayBogota ? '1.5px solid #10B981' : '1px solid #243247',
                backgroundColor: selectedDate === todayBogota ? 'rgba(16, 185, 129, 0.16)' : '#111927',
                color: selectedDate === todayBogota ? '#34D399' : '#FFFFFF',
                fontWeight: 800,
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              Hoy · {formatBogotaDate(todayBogota, { day: 'numeric', month: 'short' })}
            </button>
            <button
              type="button"
              onClick={() => {
                handleSelectOperationalDate(tomorrowBogota);
                setShowMenuSheet(false);
              }}
              style={{
                flex: 1,
                minHeight: '48px',
                borderRadius: '10px',
                border: selectedDate === tomorrowBogota ? '1.5px solid #F59E0B' : '1px solid #243247',
                backgroundColor: selectedDate === tomorrowBogota ? 'rgba(245, 158, 11, 0.16)' : '#111927',
                color: selectedDate === tomorrowBogota ? '#FDE68A' : '#FFFFFF',
                fontWeight: 800,
                fontSize: '0.84rem',
                cursor: 'pointer',
              }}
            >
              Mañana · {formatBogotaDate(tomorrowBogota, { day: 'numeric', month: 'short' })}
            </button>
          </div>
        }
        actions={[
          {
            id: 'my_purchases',
            label: `Mis Compras · ${selectedDate === todayBogota ? 'Hoy' : selectedDate === tomorrowBogota ? 'Mañana' : selectedDate} (Devoluciones)`,
            sublabel: 'Anular compra cancelada por vendedor (Caso Pimentón)',
            icon: <Receipt size={18} />,
            accent: 'green',
            badge: buyerDayPurchases.filter(isPurchaseResolvableForCancel).length,
            onClick: () => setShowTodayPurchasesSheet(true),
          },
          ...(activeCashBudgetObj
            ? [
                {
                  id: 'close_cash',
                  label: 'Cerrar mi Caja (Devolver Efectivo)',
                  sublabel: `Saldo esperado en mano: ${formatMoney(receivedCash - spentCash)}`,
                  icon: <Coins size={18} />,
                  accent: 'amber' as const,
                  onClick: () => {
                    const expectedHand = Math.max(0, receivedCash - spentCash);
                    setDeclaredReturnStr(String(expectedHand));
                    setShowCloseCashModal(true);
                  },
                },
              ]
            : []),
          {
            id: 'control_caja',
            label: 'Control de Caja',
            sublabel: 'Ver detalle de entregas y gastos',
            icon: <Coins size={18} />,
            onClick: () => {
              window.location.href = '/ops/control-caja';
            },
          },
          {
            id: 'consolidar',
            label: isConsolidating ? 'Consolidando...' : 'Consolidar Pedidos',
            sublabel: 'Recalcular demanda neteada contra bodega',
            icon: <RefreshCw size={18} />,
            onClick: () => handleConsolidate(),
          },
          {
            id: 'print_voucher',
            label: 'Comprobante Imprimible',
            sublabel: 'Planilla de respaldo contable',
            icon: <Printer size={18} />,
            onClick: () => setShowVoucherPrintModal(true),
          },
          {
            id: 'tutor',
            label: 'Tutor Operativo',
            icon: <BookOpen size={18} />,
            onClick: () => {
              setShowGuide(true);
              setGuideStep(0);
            },
          },
          {
            id: 'home',
            label: 'Volver al Sitio',
            icon: <Home size={18} />,
            onClick: () => {
              window.location.href = '/';
            },
          },
        ]}
      />

      {/* Today Purchases & Cancel / Return Sheet */}
      <TodayPurchasesSheet
        isOpen={showTodayPurchasesSheet}
        dateLabel={selectedDate === todayBogota ? 'Hoy' : selectedDate === tomorrowBogota ? 'Mañana' : selectedDate}
        cashBalance={receivedCash - spentCash}
        creditTotal={creditTotal}
        receivedCash={receivedCash}
        spentCash={spentCash}
        purchases={buyerDayPurchases
          .filter(isPurchaseResolvableForCancel)
          .map(mapPurchaseToCancellable)}
        onClose={() => setShowTodayPurchasesSheet(false)}
        onSelectCancel={(p) => {
          setShowTodayPurchasesSheet(false);
          setCancelTargetPurchase(p);
        }}
      />

      <CancelPurchaseSheet
        purchase={cancelTargetPurchase}
        submitting={cancellingPurchase}
        onClose={() => setCancelTargetPurchase(null)}
        onConfirm={handleCancelPurchase}
      />

      {/* Inline Dispute Modal (replaces window.prompt) */}
      {disputeTargetBudgetId && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1100,
            backgroundColor: 'rgba(2, 6, 23, 0.84)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '420px',
              backgroundColor: '#070B12',
              border: '1.5px solid #243247',
              borderRadius: '16px',
              padding: '1.1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 900, fontSize: '1rem', color: '#FCA5A5' }}>
                Reportar Diferencia de Efectivo
              </span>
              <button
                type="button"
                onClick={() => setDisputeTargetBudgetId(null)}
                style={{ width: '40px', height: '40px', borderRadius: '10px', border: '1px solid #243247', backgroundColor: '#111927', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            <textarea
              rows={3}
              value={disputeNoteText}
              onChange={(e) => setDisputeNoteText(e.target.value)}
              placeholder="Describe la diferencia encontrada en el efectivo entregado..."
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '10px',
                border: '1px solid #243247',
                backgroundColor: '#111927',
                color: '#FFFFFF',
                fontSize: '0.9rem',
              }}
            />
            <button
              type="button"
              disabled={cashActionLoading}
              onClick={submitDisputeCashBudget}
              style={{
                width: '100%',
                minHeight: '52px',
                borderRadius: '12px',
                border: 'none',
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                fontWeight: 900,
                cursor: cashActionLoading ? 'wait' : 'pointer',
              }}
            >
              {cashActionLoading ? 'ENVIANDO...' : 'ENVIAR REPORTE A TESORERÍA'}
            </button>
          </div>
        </div>
      )}

      {/* Non-blocking Toast */}
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: '5.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1200,
            padding: '0.75rem 1.15rem',
            borderRadius: '12px',
            backgroundColor: toastMsg.type === 'error' ? '#DC2626' : '#10B981',
            color: toastMsg.type === 'error' ? '#FFFFFF' : '#031810',
            fontWeight: 900,
            fontSize: '0.88rem',
            boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
            maxWidth: '90vw',
            textAlign: 'center',
          }}
        >
          {toastMsg.text}
        </div>
      )}
      {showScrollTop && (
        <button
          type="button"
          className="no-print"
          aria-label="Subir arriba"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          style={{
            position: 'fixed',
            bottom: '7.5rem',
            right: '1.1rem',
            zIndex: 90,
            minHeight: '44px',
            padding: '0 0.9rem',
            borderRadius: '999px',
            border: '1.5px solid var(--ops-primary, #10B981)',
            backgroundColor: 'var(--ops-hud-bg, #070B12)',
            color: 'var(--ops-text, #F9FAFB)',
            fontSize: '0.78rem',
            fontWeight: 900,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            boxShadow: '0 8px 20px rgba(0, 0, 0, 0.35)',
            cursor: 'pointer',
          }}
        >
          <ArrowUp size={15} color="var(--ops-primary, #10B981)" />
          <span>Subir</span>
        </button>
      )}
      {novelties.filter((n) => n.red_box_id && (n.settlement_status || 'pending') === 'pending').length > 0 && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            bottom: '3.5rem',
            left: '1rem',
            zIndex: 85,
            maxWidth: '380px',
            backgroundColor: 'var(--ops-surface)',
            border: '1.5px solid #F59E0B',
            borderRadius: '14px',
            padding: '0.75rem 0.9rem',
            boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div style={{ fontSize: '0.74rem', fontWeight: 900, color: '#FBBF24' }}>
            Reembolsos Parciales Caja Roja ({novelties.filter((n) => n.red_box_id && (n.settlement_status || 'pending') === 'pending').length})
          </div>
          {novelties
            .filter((n) => n.red_box_id && (n.settlement_status || 'pending') === 'pending')
            .slice(0, 3)
            .map((nov: any) => (
              <div key={nov.id} style={{ fontSize: '0.72rem', borderTop: '1px solid var(--ops-border)', paddingTop: '0.4rem', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <div style={{ fontWeight: 800, color: 'var(--ops-text)' }}>
                  {nov.description || 'Devolución Caja Roja'} · {nov.quantity} {nov.unit || 'Kg'} · ${Number(nov.refund_amount || 0).toLocaleString('es-CO')}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    disabled={settlingNoveltyId === nov.id}
                    onClick={() => void handleSettleRedBoxNovelty(nov.id, 'settled_cash')}
                    style={{ flex: 1, padding: '0.3rem 0.5rem', borderRadius: '7px', border: 'none', backgroundColor: '#10B981', color: '#031810', fontWeight: 900, fontSize: '0.68rem', cursor: 'pointer' }}
                  >
                    Efectivo
                  </button>
                  <button
                    type="button"
                    disabled={settlingNoveltyId === nov.id}
                    onClick={() => void handleSettleRedBoxNovelty(nov.id, 'settled_credit')}
                    style={{ flex: 1, padding: '0.3rem 0.5rem', borderRadius: '7px', border: '1px solid var(--ops-border)', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', fontWeight: 800, fontSize: '0.68rem', cursor: 'pointer' }}
                  >
                    Nota Crédito
                  </button>
                </div>
              </div>
            ))}
        </div>
      )}
      <RedBoxDrawerButton stage="compras" allowCreate={false} floating floatingBottom="3.5rem" />
    </div>
  );
}
