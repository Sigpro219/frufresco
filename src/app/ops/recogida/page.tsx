'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { getBogotaDateString, addBogotaDays } from '@/lib/dateUtils';
import OpsMobileHudBar from '@/components/ops/OpsMobileHudBar';
import OpsMenuSheet from '@/components/ops/OpsMenuSheet';
import OpsAndonStrip from '@/components/ops/OpsAndonStrip';
import { useOpsAndonAlerts } from '@/hooks/useOpsAndonAlerts';
import { useOpsPushSubscription } from '@/hooks/useOpsPushSubscription';
import PickupWaveCard from '@/components/ops/PickupWaveCard';
import PickupValidationSheet from '@/components/ops/PickupValidationSheet';
import RecogidaSettingsModal from '@/components/ops/RecogidaSettingsModal';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import RecogidaDispatchPanel, {
  PickupDispatchRecord,
  OnlineOperatorPresence,
} from '@/components/ops/RecogidaDispatchPanel';
import {
  buildPickupContinuityOrFilter,
  buildRejectedAllDispatchClose,
  hasUnresolvedTripItems,
  isWarehouseCollaboratorRole,
  mergePostponedNotes,
} from '@/lib/ops/recogidaHelpers';
import {
  unlockAudioContext,
  startPickupAlarmLoop,
  stopPickupAlarmLoop,
} from '@/lib/soundEffects';
import {
  RecogidaPurchase,
  RecogidaConfig,
  PickupWave,
  DEFAULT_RECOGIDA_CONFIG,
  parseRecogidaConfig,
  buildPickupWaves,
  findNearbyStepInPurchases,
  sortPurchasesByPhysicalRoute,
  estimatePurchaseWeightKg,
  resolveBodegaAndPuesto,
  parseBuyerFromNotes,
  captureBodegaGpsSampleSilent,
} from '@/lib/ops/recogidaWaveEngine';
import {
  RefreshCw,
  Settings,
  Truck,
  MapPin,
  Phone,
  CheckCircle2,
  Plus,
  RotateCcw,
  Zap,
  AlertTriangle,
  PackageCheck,
  User,
  Home,
  ListFilter,
  Bell,
  BellRing,
  CheckSquare,
  Clock,
  X,
  ArrowUp,
} from 'lucide-react';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export default function RecogidaPage() {
  const router = useRouter();
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [purchases, setPurchases] = useState<RecogidaPurchase[]>([]);
  const [config, setConfig] = useState<RecogidaConfig>(DEFAULT_RECOGIDA_CONFIG);
  const [activeTab, setActiveTab] = useState<'queue' | 'my_trip' | 'dispatch'>('my_trip');
  const hasAutoInitTabRef = useRef(false);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeTab]);
  const [viewFilter, setViewFilter] = useState<'pending' | 'all'>('pending');
  const [selectedPurchase, setSelectedPurchase] = useState<RecogidaPurchase | null>(null);
  const [postponeTarget, setPostponeTarget] = useState<RecogidaPurchase | null>(null);
  const [postponeCustomReason, setPostponeCustomReason] = useState('');
  const [processing, setProcessing] = useState(false);
  const [claimingWaveId, setClaimingWaveId] = useState<string | null>(null);
  const [deliveringTrip, setDeliveringTrip] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMenuSheet, setShowMenuSheet] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [dispatches, setDispatches] = useState<PickupDispatchRecord[]>([]);
  const [onlineOperators, setOnlineOperators] = useState<OnlineOperatorPresence[]>([]);
  const [fallbackOperators, setFallbackOperators] = useState<Array<{ id: string; display_name: string; role: string; disabled?: boolean }>>([]);
  const [shiftAlertsActive, setShiftAlertsActive] = useState(false);
  const [assigningDispatch, setAssigningDispatch] = useState(false);
  const [reassigningId, setReassigningId] = useState<string | null>(null);
  const [acceptingDispatch, setAcceptingDispatch] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const {
    alerts: andonAlerts,
    urgentSeverityByProduct,
    resolveOrSnooze: resolveOrSnoozeAndon,
  } = useOpsAndonAlerts('recogida');
  const { activatePush } = useOpsPushSubscription();
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 320);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Category permissions (applied BEFORE wave grouping and progress bar)
  const customPermsNormalized = useMemo(
    () =>
      (profile?.custom_permissions || [])
        .filter((p: string) => p && !p.startsWith('-'))
        .map((p: string) => p.replace(/^\+/, '').toLowerCase()),
    [profile?.custom_permissions]
  );
  const hasCategoryRestrictions = customPermsNormalized.some((p) =>
    p.startsWith('ops.recogida.category:')
  );
  const isFrutasAllowed =
    !hasCategoryRestrictions ||
    customPermsNormalized.includes('ops.recogida.category:frutas') ||
    customPermsNormalized.includes('*') ||
    customPermsNormalized.includes('ops.recogida') ||
    customPermsNormalized.includes('ops.recogida.*');
  const isOtrosAllowed =
    !hasCategoryRestrictions ||
    customPermsNormalized.includes('ops.recogida.category:otros') ||
    customPermsNormalized.includes('*') ||
    customPermsNormalized.includes('ops.recogida') ||
    customPermsNormalized.includes('ops.recogida.*');

  const canEditSettings = useMemo(() => {
    const role = (profile?.role || '').toLowerCase();
    return (
      ['admin', 'ceo', 'gerencia', 'supervisor', 'sys_admin'].includes(role) ||
      customPermsNormalized.includes('*') ||
      customPermsNormalized.includes('ops.recogida.settings')
    );
  }, [profile?.role, customPermsNormalized]);

  const canDispatch = useMemo(() => {
    const role = (profile?.role || '').toLowerCase();
    return (
      ['admin', 'ceo', 'gerencia', 'supervisor', 'sys_admin', 'operations', 'coordinador de operaciones'].includes(role) ||
      customPermsNormalized.includes('*') ||
      customPermsNormalized.includes('ops.recogida.dispatch') ||
      customPermsNormalized.includes('ops.recogida.settings')
    );
  }, [profile?.role, customPermsNormalized]);

  const fetchRecogidaData = useCallback(async (isBackground = false) => {
    if (!isBackground) setLoading(true);
    try {
      const todayBogota = getBogotaDateString();
      const hourBogota = Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Bogota',
          hour: '2-digit',
          hour12: false,
        }).format(new Date())
      );
      const shiftDateStr = hourBogota < 17 ? addBogotaDays(todayBogota, -1) : todayBogota;
      const shiftStartISO = new Date(`${shiftDateStr}T17:00:00-05:00`).toISOString();

      const [{ data: cfgRow }, { data: dispatchRows, error: dispErr }] = await Promise.all([
        supabase.from('app_settings').select('value').eq('key', 'recogida_config').maybeSingle(),
        supabase
          .from('pickup_dispatches')
          .select('*')
          .neq('status', 'cancelled')
          .or(`assigned_at.gte.${shiftStartISO},status.in.(assigned,accepted,delivered_awaiting_reception)`)
          .order('assigned_at', { ascending: false }),
      ]);

      if (cfgRow?.value) {
        setConfig(parseRecogidaConfig(cfgRow.value));
      }

      const activeDispatchIds = !dispErr && dispatchRows
        ? dispatchRows
            .filter((d) => ['assigned', 'accepted', 'delivered_awaiting_reception'].includes(d.status))
            .map((d) => d.id)
        : [];

      const { data, error } = await supabase
        .from('purchases')
        .select(`
          *,
          product:products (
            name,
            accounting_id,
            unit_of_measure,
            weight_kg,
            category,
            image_url
          ),
          provider:providers (
            name,
            warehouse_location,
            puesto,
            contact_phone
          )
        `)
        .is('voided_at', null)
        .not('is_pre_digital_entry', 'is', true)
        .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'rejected'])
        .or(
          buildPickupContinuityOrFilter(
            shiftStartISO,
            activeDispatchIds,
            new Date(Date.now() - 48 * 3600 * 1000).toISOString()
          )
        )
        .order('created_at', { ascending: true });

      if (error) {
        if ((error as { code?: string })?.code === '42703') {
          setMigrationMissing(true);
        }
        throw error;
      }

      setPurchases((data || []) as RecogidaPurchase[]);

      if (!dispErr && dispatchRows) {
        setDispatches(dispatchRows as PickupDispatchRecord[]);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error cargando recogidas';
      console.error('Error fetching pickups:', msg);
    } finally {
      if (!isBackground) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRecogidaData(false);
    const interval = setInterval(() => fetchRecogidaData(true), 25000);
    return () => clearInterval(interval);
  }, [fetchRecogidaData]);

  // Cargar universo completo de colaboradores en bodega (vía endpoint server-side con bypass RLS)
  useEffect(() => {
    if (!canDispatch) return;
    let cancelled = false;
    fetch('/api/ops/recogida/operators', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.operators || !Array.isArray(json.operators)) return;
        setFallbackOperators(json.operators);
      })
      .catch(() => {
        // Silencioso: Realtime Presence sigue proveyendo operadores en línea
      });
    return () => {
      cancelled = true;
    };
  }, [canDispatch]);

  // Supabase Realtime Presence + postgres_changes sobre pickup_dispatches
  useEffect(() => {
    if (!profile?.id) return;

    const presenceChannel = supabase.channel('ops:recogida:presence', {
      config: { presence: { key: profile.id } },
    });

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        const state = presenceChannel.presenceState() as Record<string, OnlineOperatorPresence[]>;
        const list: OnlineOperatorPresence[] = [];
        for (const key of Object.keys(state)) {
          const entries = state[key];
          if (entries && entries.length > 0) {
            list.push(entries[0]);
          }
        }
        setOnlineOperators(list);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({
            user_id: profile.id,
            display_name: profile.contact_name || profile.company_name || profile.email || 'Operador',
            role: profile.role || 'ops',
            custom_permissions: profile.custom_permissions || [],
            online_at: new Date().toISOString(),
          });
        }
      });

    const dispatchChannel = supabase
      .channel('ops:recogida:dispatches')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pickup_dispatches' },
        () => {
          void fetchRecogidaData(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(dispatchChannel);
    };
  }, [profile?.id, profile?.contact_name, profile?.company_name, profile?.email, profile?.role, fetchRecogidaData]);

  // Reloj vivo para SLA en despachos activos (assigned, accepted, delivered_awaiting_reception)
  useEffect(() => {
    const hasActiveDispatch = dispatches.some((d) =>
      ['assigned', 'accepted', 'delivered_awaiting_reception'].includes(d.status)
    );
    if (!hasActiveDispatch) return;
    const timer = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [dispatches]);

  // Pre-filter by category permissions BEFORE waves and OpsStickyProgressBar
  const allowedPurchases = useMemo(() => {
    return purchases.filter((p) => {
      if (p.voided_at) return false;
      const isFruit = p.product?.category === 'FR';
      return isFruit ? isFrutasAllowed : isOtrosAllowed;
    });
  }, [purchases, isFrutasAllowed, isOtrosAllowed]);

  const myUserId = profile?.id || null;

  const assignedPendingDispatchIds = useMemo(
    () => new Set(dispatches.filter((d) => d.status === 'assigned').map((d) => d.id)),
    [dispatches]
  );

  const pendingMyDispatch = useMemo(
    () =>
      myUserId
        ? dispatches.find((d) => d.assigned_to === myUserId && d.status === 'assigned') || null
        : null,
    [dispatches, myUserId]
  );

  const pendingMyDispatchItems = useMemo(() => {
    if (!pendingMyDispatch) return [];
    return allowedPurchases.filter((p) => p.pickup_dispatch_id === pendingMyDispatch.id);
  }, [allowedPurchases, pendingMyDispatch]);

  const myAwaitingReceptionDispatches = useMemo(() => {
    if (!myUserId) return [];
    return dispatches.filter(
      (d) => d.assigned_to === myUserId && d.status === 'delivered_awaiting_reception'
    );
  }, [dispatches, myUserId]);

  const orphanedAcceptedDispatches = useMemo(() => {
    if (!myUserId) return [];
    return dispatches.filter((d) => {
      if (d.assigned_to !== myUserId || d.status !== 'accepted') return false;
      const hasPending = allowedPurchases.some(
        (p) => p.pickup_dispatch_id === d.id && p.status === 'pending_pickup'
      );
      return !hasPending;
    });
  }, [dispatches, allowedPurchases, myUserId]);

  useEffect(() => {
    if (pendingMyDispatch && pendingMyDispatchItems.length > 0) {
      startPickupAlarmLoop();
      if (typeof navigator !== 'undefined') {
        navigator.vibrate?.([300, 150, 300]);
      }
    } else {
      stopPickupAlarmLoop();
    }
    return () => {
      stopPickupAlarmLoop();
    };
  }, [pendingMyDispatch, pendingMyDispatchItems.length]);

  const myTripPurchases = useMemo(() => {
    if (!myUserId) return [];
    const mine = allowedPurchases.filter(
      (p) =>
        p.status === 'pending_pickup' &&
        p.pickup_claimed_by === myUserId &&
        (!p.pickup_dispatch_id || !assignedPendingDispatchIds.has(p.pickup_dispatch_id))
    );
    return sortPurchasesByPhysicalRoute(mine, config.bodega_coords);
  }, [allowedPurchases, myUserId, config.bodega_coords, assignedPendingDispatchIds]);

  const myActiveTripId = myTripPurchases[0]?.pickup_trip_id || null;

  // Auto-switch initial tab once auth/data settle: dispatch for supervisor without active trip, my_trip for operator
  useEffect(() => {
    if (hasAutoInitTabRef.current) {
      if (myTripPurchases.length > 0 && activeTab === 'queue') {
        setActiveTab('my_trip');
      }
      return;
    }
    if (loading) return;
    hasAutoInitTabRef.current = true;
    if (myTripPurchases.length > 0) {
      setActiveTab('my_trip');
    } else if (canDispatch) {
      setActiveTab('dispatch');
    } else {
      setActiveTab('my_trip');
    }
  }, [loading, canDispatch, myTripPurchases.length, activeTab]);

  const waves = useMemo(() => {
    return buildPickupWaves(allowedPurchases, config, { nowMs: Date.now() });
  }, [allowedPurchases, config]);

  const isFreeWaveTrip = useMemo(
    () => Boolean(myActiveTripId) && !myTripPurchases.some((p) => Boolean(p.pickup_dispatch_id)),
    [myActiveTripId, myTripPurchases]
  );

  const nearbyStepInItems = useMemo(() => {
    if (!isFreeWaveTrip) return [];
    return findNearbyStepInPurchases(allowedPurchases, myTripPurchases, config, {
      nowMs: Date.now(),
    });
  }, [isFreeWaveTrip, allowedPurchases, myTripPurchases, config]);

  const inRouteCount = useMemo(
    () =>
      allowedPurchases.filter(
        (p) => p.status === 'pending_pickup' && Boolean(p.pickup_claimed_by)
      ).length,
    [allowedPurchases]
  );

  const pendingTotalCount = useMemo(
    () => allowedPurchases.filter((p) => p.status === 'pending_pickup').length,
    [allowedPurchases]
  );

  const deliveredCount = useMemo(
    () =>
      allowedPurchases.filter((p) =>
        ['picked_up', 'partial_pickup', 'rejected'].includes(p.status)
      ).length,
    [allowedPurchases]
  );

  const deliveredHistory = useMemo(
    () =>
      allowedPurchases.filter((p) =>
        ['picked_up', 'partial_pickup', 'rejected'].includes(p.status)
      ),
    [allowedPurchases]
  );

  const myTripLoadedItems = useMemo(
    () => myTripPurchases.filter((p) => Boolean(p.pickup_loaded_at)),
    [myTripPurchases]
  );

  const myTripLoadedKg = useMemo(
    () =>
      Math.round(
        myTripLoadedItems.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, true), 0) * 10
      ) / 10,
    [myTripLoadedItems]
  );

  const myTripTotalKg = useMemo(
    () =>
      Math.round(
        myTripPurchases.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, false), 0) * 10
      ) / 10,
    [myTripPurchases]
  );

  const handleClaimWave = async (wave: PickupWave) => {
    if (!canDispatch) {
      showToast('Solo el supervisor puede asignar viajes.', 'error');
      return;
    }
    if (!myUserId) {
      showToast('Inicia sesión para tomar un viaje.', 'error');
      return;
    }
    setClaimingWaveId(wave.waveId);
    try {
      const tripId = generateUuid();
      const ids = wave.items.map((i) => i.id);
      const { error } = await supabase
        .from('purchases')
        .update({
          pickup_trip_id: tripId,
          pickup_claimed_by: myUserId,
          pickup_claimed_at: new Date().toISOString(),
        })
        .in('id', ids)
        .is('pickup_claimed_by', null);

      if (error) {
        if ((error as { code?: string })?.code === '42703') {
          setMigrationMissing(true);
          showToast('Falta ejecutar la migración SQL de viajes en Supabase.', 'error');
          return;
        }
        throw error;
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(40);
      showToast(`Viaje asignado (${wave.totalKg} kg).`);
      setActiveTab('my_trip');
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo tomar el viaje';
      showToast(msg, 'error');
    } finally {
      setClaimingWaveId(null);
    }
  };

  const handleAddStepInPurchase = async (item: RecogidaPurchase) => {
    if (!myUserId || !myActiveTripId) return;
    try {
      const { error } = await supabase
        .from('purchases')
        .update({
          pickup_trip_id: myActiveTripId,
          pickup_claimed_by: myUserId,
          pickup_claimed_at: new Date().toISOString(),
        })
        .eq('id', item.id)
        .is('pickup_claimed_by', null);

      if (error) throw error;
      if (typeof navigator !== 'undefined') navigator.vibrate?.(40);
      showToast(`Sumado ${(item.product?.name || '').toUpperCase()} a tu viaje.`);
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error sumando al viaje', 'error');
    }
  };

  const handleReleaseTrip = async () => {
    if (!myUserId || myTripPurchases.length === 0) return;
    const hasSupervisorDispatch = myTripPurchases.some((p) => Boolean(p.pickup_dispatch_id));
    if (hasSupervisorDispatch) {
      showToast('Los paquetes asignados por supervisor no se pueden soltar.', 'error');
      return;
    }
    const unloadedIds = myTripPurchases
      .filter((p) => !p.pickup_loaded_at && !p.pickup_dispatch_id)
      .map((p) => p.id);

    if (unloadedIds.length === 0) {
      showToast('Ya cargaste todos los ítems; pulsa ENTREGAR VIAJE EN BODEGA.', 'error');
      return;
    }

    setProcessing(true);
    try {
      const { error } = await supabase
        .from('purchases')
        .update({
          pickup_trip_id: null,
          pickup_claimed_by: null,
          pickup_claimed_at: null,
        })
        .in('id', unloadedIds)
        .eq('pickup_claimed_by', myUserId);

      if (error) throw error;
      showToast('Ítems pendientes devueltos a la cola.');
      if (myTripLoadedItems.length === 0) {
        setActiveTab('queue');
      }
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error soltando viaje', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const reopenTaskAndLogNovelty = async (params: {
    purchase: RecogidaPurchase;
    deductQty: number;
    noveltyType: 'rejection' | 'deficit' | 'warning';
    reason: string;
    description: string | null;
    evidenceUrl: string | null;
  }) => {
    const { purchase, deductQty, noveltyType, reason, description, evidenceUrl } = params;

    if (deductQty > 0 && purchase.task_id) {
      const { data: task, error: taskFetchErr } = await supabase
        .from('procurement_tasks')
        .select('id, total_requested, total_purchased, unit')
        .eq('id', purchase.task_id)
        .single();

      if (!taskFetchErr && task) {
        let convertedDeduct = deductQty;
        if (
          purchase.purchase_unit &&
          task.unit &&
          purchase.purchase_unit.trim().toLowerCase() !== task.unit.trim().toLowerCase()
        ) {
          const fromNorm = purchase.purchase_unit.trim().toLowerCase();
          const toNorm = task.unit.trim().toLowerCase();
          const { data: convRows } = await supabase
            .from('product_conversions')
            .select('from_unit, to_unit, conversion_factor')
            .eq('product_id', purchase.product_id);
          const convData = (convRows || []).find(
            (c) =>
              String(c.from_unit || '').trim().toLowerCase() === fromNorm &&
              String(c.to_unit || '').trim().toLowerCase() === toNorm
          );
          if (convData && parseFloat(convData.conversion_factor) > 0) {
            convertedDeduct = deductQty * parseFloat(convData.conversion_factor);
          }
        }

        const newPurchased = Math.max(
          0,
          Number(((task.total_purchased || 0) - convertedDeduct).toFixed(2))
        );
        const newTaskStatus =
          newPurchased <= 0 ? 'pending' : newPurchased >= task.total_requested ? 'completed' : 'partial';

        const { error: taskUpdateErr } = await supabase
          .from('procurement_tasks')
          .update({ total_purchased: newPurchased, status: newTaskStatus })
          .eq('id', task.id);
        if (taskUpdateErr) throw taskUpdateErr;
      }
    }

    const { error: novErr } = await supabase.from('provider_novelties').insert({
      purchase_id: purchase.id,
      task_id: purchase.task_id || null,
      provider_id: purchase.provider_id || null,
      product_id: purchase.product_id,
      variant_label: purchase.variant_label || null,
      novelty_type: noveltyType,
      quantity: noveltyType === 'warning' ? purchase.quantity : deductQty || purchase.quantity,
      unit: purchase.purchase_unit || null,
      reason,
      description,
      evidence_url: evidenceUrl,
    });
    if (novErr) throw novErr;
  };

  const closeDispatchBySiblingItems = async (dispatchId: string) => {
    const { data: siblingItems, error: sibErr } = await supabase
      .from('purchases')
      .select('id, status, quantity, picked_up_quantity, purchase_unit')
      .eq('pickup_dispatch_id', dispatchId)
      .is('voided_at', null);

    if (sibErr) throw sibErr;
    const nowIso = new Date().toISOString();
    const activeItems = (siblingItems || []).filter((s) => s.status !== 'rejected');
    if (activeItems.length === 0 && (!siblingItems || siblingItems.length === 0)) {
      const { error: emptyCloseErr } = await supabase
        .from('pickup_dispatches')
        .update({
          ...buildRejectedAllDispatchClose(nowIso),
          notes: 'closed_by: postponed_all',
        })
        .eq('id', dispatchId);
      if (emptyCloseErr) throw emptyCloseErr;
      return;
    }

    const anyPending = (siblingItems || []).some((s) => s.status === 'pending_pickup');
    const activeKg =
      Math.round(
        activeItems.reduce((acc, it) => acc + estimatePurchaseWeightKg(it as RecogidaPurchase, true), 0) * 100
      ) / 100;
    if (anyPending) {
      await supabase
        .from('pickup_dispatches')
        .update({ item_count: activeItems.length, total_estimated_kg: activeKg })
        .eq('id', dispatchId);
      return;
    }

    const anyDelivered = activeItems.some((s) =>
      ['picked_up', 'partial_pickup'].includes(s.status)
    );
    const { error: dispUpdateErr } = await supabase
      .from('pickup_dispatches')
      .update(
        anyDelivered
          ? {
              status: 'delivered_awaiting_reception',
              delivered_at: nowIso,
              item_count: activeItems.length,
              total_estimated_kg: activeKg,
            }
          : buildRejectedAllDispatchClose(nowIso)
      )
      .eq('id', dispatchId);
    if (dispUpdateErr) throw dispUpdateErr;
  };

  const handlePostponePurchase = async (purchase: RecogidaPurchase, reason: string) => {
    const cleanReason = reason.trim() || 'Vuelva en 30 min';
    setProcessing(true);
    try {
      const nowIso = new Date().toISOString();
      const nextNotes = mergePostponedNotes(purchase.notes, cleanReason, nowIso);
      const prevDispatchId = purchase.pickup_dispatch_id || null;

      const { error: updErr } = await supabase
        .from('purchases')
        .update({
          pickup_dispatch_id: null,
          pickup_claimed_by: null,
          pickup_trip_id: null,
          pickup_loaded_at: null,
          picked_up_quantity: null,
          notes: nextNotes,
        })
        .eq('id', purchase.id);
      if (updErr) throw updErr;

      if (prevDispatchId) {
        const { data: remainingItems, error: remErr } = await supabase
          .from('purchases')
          .select('id, status, quantity, picked_up_quantity, purchase_unit')
          .eq('pickup_dispatch_id', prevDispatchId)
          .is('voided_at', null)
          .neq('status', 'rejected');
        if (remErr) throw remErr;

        if (!remainingItems || remainingItems.length === 0) {
          await closeDispatchBySiblingItems(prevDispatchId);
        } else {
          const totalKg =
            Math.round(
              remainingItems.reduce((acc, it) => acc + estimatePurchaseWeightKg(it as RecogidaPurchase, false), 0) * 100
            ) / 100;
          const { error: recErr } = await supabase
            .from('pickup_dispatches')
            .update({ item_count: remainingItems.length, total_estimated_kg: totalKg })
            .eq('id', prevDispatchId);
          if (recErr) throw recErr;
          await closeDispatchBySiblingItems(prevDispatchId);
        }
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(35);
      showToast(`Ítem pospuesto (${cleanReason}) y liberado a Despacho.`);
      setPostponeTarget(null);
      setPostponeCustomReason('');
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error posponiendo ítem', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmLoad = async (params: {
    purchase: RecogidaPurchase;
    qty: number;
    quality: 'green' | 'yellow';
    notes: string;
  }) => {
    const { purchase, qty, quality, notes } = params;
    setProcessing(true);
    try {
      const newPickedUpQty = qty;
      const { error } = await supabase
        .from('purchases')
        .update({
          picked_up_quantity: newPickedUpQty,
          quality_status: quality,
          quality_notes: notes || null,
          pickup_loaded_at: new Date().toISOString(),
        })
        .eq('id', purchase.id);

      if (error) throw error;

      const loc = resolveBodegaAndPuesto(purchase);
      captureBodegaGpsSampleSilent(supabase, loc.bodegaKey);

      if (typeof navigator !== 'undefined') navigator.vibrate?.(40);
      showToast(`Cargado en zorrito (${qty} ${purchase.purchase_unit || 'Kg'}).`);
      setSelectedPurchase(null);
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error al cargar en zorrito', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmReject = async (params: {
    purchase: RecogidaPurchase;
    reason: string;
    notes: string;
    file: File;
  }) => {
    const { purchase, reason, notes, file } = params;
    setProcessing(true);
    try {
      const fileExt = file.name.split('.').pop() || 'jpg';
      const filePath = `rejection_${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
      const { error: uploadError } = await supabase.storage.from('vouchers').upload(filePath, file);
      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from('vouchers').getPublicUrl(filePath);
      const evidenceUrl = urlData.publicUrl;

      const { error } = await supabase
        .from('purchases')
        .update({
          status: 'rejected',
          picked_up_quantity: 0,
          quality_status: 'red',
          quality_notes: notes || reason,
          rejection_reason: reason,
          voucher_image_url: evidenceUrl,
        })
        .eq('id', purchase.id);

      if (error) throw error;

      try {
        await reopenTaskAndLogNovelty({
          purchase,
          deductQty: purchase.quantity,
          noveltyType: 'rejection',
          reason,
          description: notes || null,
          evidenceUrl,
        });
      } catch (auxErr) {
        console.warn('[Recogida] Advertencia en novedad de rechazo:', auxErr);
      }

      if (purchase.pickup_dispatch_id) {
        await closeDispatchBySiblingItems(purchase.pickup_dispatch_id);
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(40);
      showToast('Rechazo registrado y compra reabierta.');
      setSelectedPurchase(null);
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error al rechazar producto', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleDeliverTripToWarehouse = async (sectionItems?: RecogidaPurchase[]) => {
    const scopedItems = sectionItems || myTripPurchases;
    const scopedLoaded = scopedItems.filter((p) => Boolean(p.pickup_loaded_at));
    if (scopedLoaded.length === 0) return;
    if (hasUnresolvedTripItems(scopedItems)) {
      const unloadedCount = scopedItems.filter((p) => !p.pickup_loaded_at).length;
      showToast(
        `Aún tienes ${unloadedCount} ítem(s) pendiente(s) en este viaje: cárgalos, posponlos o repórtalos como rechazados antes de entregar.`,
        'error'
      );
      return;
    }
    const scopedLoadedKg =
      Math.round(scopedLoaded.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, true), 0) * 10) / 10;
    setDeliveringTrip(true);
    try {
      for (const item of scopedLoaded) {
        const picked = Number(item.picked_up_quantity || 0);
        const isPartial = picked < Number(item.quantity || 0);
        const finalStatus = isPartial ? 'partial_pickup' : 'picked_up';

        const { error } = await supabase
          .from('purchases')
          .update({ status: finalStatus })
          .eq('id', item.id);
        if (error) throw error;

        if (isPartial) {
          const deficit = Math.max(0, Number(item.quantity || 0) - picked);
          try {
            await reopenTaskAndLogNovelty({
              purchase: item,
              deductQty: deficit,
              noveltyType: 'deficit',
              reason: 'Faltante en entrega',
              description: item.quality_notes || 'Proveedor no entregó la cantidad completa',
              evidenceUrl: item.voucher_image_url || null,
            });
          } catch (auxErr) {
            console.warn('[Recogida] Advertencia registrando faltante en novedad/tarea:', auxErr);
          }
        } else if (item.quality_status === 'yellow') {
          try {
            await reopenTaskAndLogNovelty({
              purchase: item,
              deductQty: 0,
              noveltyType: 'warning',
              reason: 'Advertencia de Calidad',
              description: item.quality_notes || null,
              evidenceUrl: item.voucher_image_url || null,
            });
          } catch (auxErr) {
            console.warn('[Recogida] Advertencia registrando calidad:', auxErr);
          }
        }
      }

      const deliveredDispatchIds = Array.from(
        new Set(
          scopedLoaded
            .map((i) => i.pickup_dispatch_id)
            .filter((id): id is string => Boolean(id))
        )
      );
      for (const dispatchId of deliveredDispatchIds) {
        await closeDispatchBySiblingItems(dispatchId);
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(60);
      const deliveredIdSet = new Set(scopedLoaded.map((item) => item.id));
      const deliveredDispatchIdSet = new Set(deliveredDispatchIds);
      setPurchases((prev) =>
        prev.map((p) => {
          if (!deliveredIdSet.has(p.id)) return p;
          const isPartial = Number(p.picked_up_quantity || 0) < Number(p.quantity || 0);
          return { ...p, status: isPartial ? 'partial_pickup' : 'picked_up' };
        })
      );
      if (deliveredDispatchIdSet.size > 0) {
        setDispatches((prev) =>
          prev.map((d) =>
            deliveredDispatchIdSet.has(d.id)
              ? { ...d, status: 'delivered_awaiting_reception', delivered_at: new Date().toISOString() }
              : d
          )
        );
      }
      showToast(`Viaje entregado en bodega (${scopedLoadedKg} kg · ${scopedLoaded.length} ítems).`);
      setActiveTab(canDispatch && myTripPurchases.length === scopedItems.length ? 'dispatch' : 'my_trip');
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
      await fetchRecogidaData(true);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error entregando viaje en bodega', 'error');
    } finally {
      setDeliveringTrip(false);
    }
  };

  const handleSaveSettings = async (nextConfig: RecogidaConfig) => {
    setSavingSettings(true);
    try {
      const { error } = await supabase
        .from('app_settings')
        .upsert({ key: 'recogida_config', value: JSON.stringify(nextConfig) }, { onConflict: 'key' });
      if (error) throw error;
      setConfig(nextConfig);
      setShowSettings(false);
      showToast('Parámetros guardados.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Error guardando parámetros', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleActivateShiftAlerts = async () => {
    unlockAudioContext();
    setShiftAlertsActive(true);
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
        const wl = (navigator as Navigator & { wakeLock?: { request: (type: string) => Promise<unknown> } }).wakeLock;
        await wl?.request('screen').catch(() => {});
      }
      await activatePush();
      showToast('Alertas de turno activadas (audio y notificaciones listas).');
    } catch (err) {
      console.warn('Error activando alertas de turno:', err);
      showToast('Audio de turno activado en pantalla.');
    }
  };

  const handleAssignPackage = async (purchaseIds: string[], targetUserId: string): Promise<boolean> => {
    setAssigningDispatch(true);
    try {
      const res = await fetch('/api/ops/recogida/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purchaseIds, targetUserId }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.error || 'Error asignando paquete.', 'error');
        return false;
      }
      showToast(`Paquete ${json?.dispatch?.dispatch_code || ''} asignado.`);
      await fetchRecogidaData(true);
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error asignando paquete.', 'error');
      return false;
    } finally {
      setAssigningDispatch(false);
    }
  };

  const handleReassignDispatch = async (dispatchId: string, targetUserId: string) => {
    setReassigningId(dispatchId);
    try {
      const res = await fetch('/api/ops/recogida/reassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispatchId, targetUserId }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.error || 'Error reasignando paquete.', 'error');
        return;
      }
      const updatedOperatorName =
        json?.dispatch?.assigned_to_name ||
        onlineOperators.find((op) => op.user_id === targetUserId)?.display_name ||
        fallbackOperators.find((op) => op.id === targetUserId)?.display_name ||
        undefined;
      setDispatches((prev) =>
        prev.map((d) =>
          d.id === dispatchId
            ? {
                ...d,
                assigned_to: targetUserId,
                ...(updatedOperatorName ? { assigned_to_name: updatedOperatorName } : {}),
              }
            : d
        )
      );
      showToast(`Paquete ${json?.dispatch?.dispatch_code || ''} reasignado.`);
      await fetchRecogidaData(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error reasignando.', 'error');
    } finally {
      setReassigningId(null);
    }
  };

  const handleAcceptDispatch = async () => {
    if (!pendingMyDispatch) return;
    setAcceptingDispatch(true);
    try {
      const res = await fetch('/api/ops/recogida/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dispatchId: pendingMyDispatch.id }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json?.error || 'Error aceptando recogida.', 'error');
        return;
      }
      stopPickupAlarmLoop();
      showToast(`Paquete ${pendingMyDispatch.dispatch_code} aceptado.`);
      setActiveTab('my_trip');
      await fetchRecogidaData(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Error aceptando recogida.', 'error');
    } finally {
      setAcceptingDispatch(false);
    }
  };

  const availableForDispatch = useMemo(
    () => {
      const base = allowedPurchases.filter(
        (p) => p.status === 'pending_pickup' && !p.pickup_dispatch_id && !p.pickup_claimed_by
      );
      if (urgentSeverityByProduct.size === 0) return base;
      return [...base].sort((a, b) => {
        const sevA = urgentSeverityByProduct.get(a.product_id);
        const sevB = urgentSeverityByProduct.get(b.product_id);
        const scoreA = sevA === 'red' ? 0 : sevA === 'amber' ? 1 : 2;
        const scoreB = sevB === 'red' ? 0 : sevB === 'amber' ? 1 : 2;
        return scoreA - scoreB;
      });
    },
    [allowedPurchases, urgentSeverityByProduct]
  );

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', paddingBottom: '5rem' }}>
      <style jsx>{`
        .ops-recogida-sticky-shell {
          position: sticky;
          top: 0;
          z-index: 40;
          background-color: var(--ops-hud-bg);
          border-bottom: 1px solid var(--ops-border);
        }
        @media (min-width: 768px) {
          .ops-recogida-sticky-shell {
            top: 61px;
          }
        }
      `}</style>
      {/* Toast notification (replaces blocking alert/prompt) */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.25rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 120,
            padding: '0.75rem 1.1rem',
            borderRadius: '12px',
            backgroundColor: toast.type === 'error' ? '#DC2626' : '#059669',
            color: '#FFFFFF',
            fontWeight: 800,
            fontSize: '0.88rem',
            boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
            maxWidth: '90vw',
            textAlign: 'center',
          }}
        >
          {toast.text}
        </div>
      )}

      {/* Unified Sticky Shell (HUD + Tab Bar, conforme a docs/OPS_DESIGN_MANUAL.md) */}
      <div className="ops-recogida-sticky-shell">
        <OpsMobileHudBar
          sticky={false}
          primaryLabel={myTripPurchases.length > 0 ? 'Zorrito' : canDispatch ? 'Despacho' : 'Mi Viaje'}
          primaryValue={
            myTripPurchases.length > 0
              ? `${Number(myTripLoadedKg.toFixed(1))}/${config.cart_capacity_kg} kg${myTripLoadedKg > config.cart_capacity_kg ? ' (EXCESO)' : ''}`
              : canDispatch
                ? `${availableForDispatch.length} pendientes`
                : 'En espera'
          }
          primaryAccent={
            myTripPurchases.length > 0
              ? (myTripLoadedKg > config.cart_capacity_kg ? 'red' : 'green')
              : waves.some((w) => w.maturity === 'urgent')
                ? 'amber'
                : 'neutral'
          }
          onPrimaryClick={() =>
            setActiveTab(myTripPurchases.length > 0 ? 'my_trip' : canDispatch ? 'dispatch' : 'my_trip')
          }
          completed={deliveredCount}
          total={allowedPurchases.length}
          desktopExtra={
            <span
              style={{
                fontSize: '0.76rem',
                fontWeight: 700,
                color: 'var(--ops-text-secondary)',
                padding: '0.25rem 0.55rem',
                borderRadius: '8px',
                backgroundColor: 'var(--ops-chip-bg)',
                border: '1px solid var(--ops-border)',
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
              }}
            >
              En ruta: {inRouteCount} · Pend: {pendingTotalCount}
            </span>
          }
          rightAction={
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <RedBoxDrawerButton stage="recogida" />
              <button
                type="button"
                onClick={handleActivateShiftAlerts}
                aria-label="Activar alertas de turno"
                title={shiftAlertsActive ? 'Alertas activas' : 'Iniciar Turno / Activar Alertas'}
                style={{
                  minWidth: '44px',
                  minHeight: '44px',
                  height: '44px',
                  padding: '0 0.55rem',
                  borderRadius: '10px',
                  border: shiftAlertsActive ? '1px solid #10B981' : '1px solid var(--ops-border)',
                  backgroundColor: shiftAlertsActive ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
                  color: shiftAlertsActive ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                }}
              >
                {shiftAlertsActive ? <BellRing size={16} /> : <Bell size={16} />}
                <span className="ops-recogida-alerts-label">{shiftAlertsActive ? 'Turno' : 'Activar'}</span>
              </button>
              <style>{`
                @media (max-width: 440px) {
                  .ops-recogida-alerts-label { display: none; }
                }
              `}</style>
              <button
                type="button"
                onClick={() => fetchRecogidaData(false)}
                aria-label="Actualizar"
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-chip-bg)',
                  color: '#10B981',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <RefreshCw size={18} />
              </button>
            </div>
          }
          onOpenMenu={() => setShowMenuSheet(true)}
        />

        {/* Tab Bar dentro del sticky shell */}
        <div style={{ maxWidth: '920px', margin: '0 auto', padding: '0 0.9rem 0.65rem', display: 'flex', gap: '0.5rem' }}>
          {canDispatch && (
            <button
              type="button"
              onClick={() => setActiveTab('dispatch')}
              style={{
                flex: 1,
                minHeight: '46px',
                borderRadius: '12px',
                border: `1.5px solid ${activeTab === 'dispatch' ? '#10B981' : 'var(--ops-border)'}`,
                backgroundColor: activeTab === 'dispatch' ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
                color: activeTab === 'dispatch' ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
                fontWeight: 900,
                fontSize: '0.86rem',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
                cursor: 'pointer',
              }}
            >
              <CheckSquare size={15} />
              Despacho ({availableForDispatch.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('my_trip')}
            style={{
              flex: 1,
              minHeight: '46px',
              borderRadius: '12px',
              border: `1.5px solid ${activeTab === 'my_trip' ? '#10B981' : 'var(--ops-border)'}`,
              backgroundColor: activeTab === 'my_trip' ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
              color: activeTab === 'my_trip' ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
              fontWeight: 900,
              fontSize: '0.86rem',
              cursor: 'pointer',
            }}
          >
            Mi Viaje ({myTripPurchases.length})
          </button>
          {canDispatch && (
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              style={{
                flex: 1,
                minHeight: '46px',
                borderRadius: '12px',
                border: `1.5px solid ${activeTab === 'queue' ? '#10B981' : 'var(--ops-border)'}`,
                backgroundColor: activeTab === 'queue' ? 'var(--ops-pill-done-bg)' : 'var(--ops-chip-bg)',
                color: activeTab === 'queue' ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
                fontWeight: 900,
                fontSize: '0.86rem',
                cursor: 'pointer',
              }}
            >
              Cola ({waves.length})
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div style={{ maxWidth: activeTab === 'dispatch' ? '1280px' : '920px', margin: '0 auto', padding: '0.85rem 0.9rem 5rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <OpsAndonStrip
          alerts={andonAlerts}
          onResolveOrSnooze={resolveOrSnoozeAndon}
          compact
        />

        {myAwaitingReceptionDispatches.length > 0 && (
          <div
            style={{
              padding: '0.7rem 0.85rem',
              borderRadius: '12px',
              border: '1px solid var(--ops-card-partial-border)',
              backgroundColor: 'var(--ops-card-partial-bg)',
              color: 'var(--ops-pill-partial-text)',
              fontSize: '0.82rem',
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <PackageCheck size={16} />
            Tienes {myAwaitingReceptionDispatches.length} paquete(s) en espera de cierre en Recepción ({myAwaitingReceptionDispatches.map((d) => d.dispatch_code).join(', ')}).
          </div>
        )}

        {migrationMissing && (
          <div
            style={{
              padding: '0.75rem',
              borderRadius: '12px',
              border: '1px solid rgba(245, 158, 11, 0.5)',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              color: 'var(--ops-badge-warn-text)',
              fontSize: '0.82rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <AlertTriangle size={16} />
            Ejecuta la migración SQL <code>20261202_recogida_trips_and_bodega_gps.sql</code> en Supabase para habilitar el Digiturno de viajes.
          </div>
        )}

        {loading ? (
          <div style={{ padding: '3rem 1rem', textAlign: 'center', color: 'var(--ops-text-muted)', fontWeight: 700 }}>
            Cargando viajes de Corabastos...
          </div>
        ) : activeTab === 'dispatch' && canDispatch ? (
          <RecogidaDispatchPanel
            availablePurchases={availableForDispatch}
            allShiftPurchases={purchases}
            dispatches={dispatches}
            onlineOperators={onlineOperators}
            fallbackOperators={fallbackOperators}
            nowMs={nowMs}
            assigning={assigningDispatch}
            reassigningId={reassigningId}
            onAssignPackage={handleAssignPackage}
            onReassignDispatch={handleReassignDispatch}
            cartCapacityKg={config.cart_capacity_kg}
            urgentSeverityByProduct={urgentSeverityByProduct}
          />
        ) : activeTab === 'queue' && canDispatch ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {waves.length === 0 ? (
              <div
                style={{
                  padding: '2.5rem 1rem',
                  textAlign: 'center',
                  borderRadius: '14px',
                  border: '1px dashed var(--ops-border)',
                  backgroundColor: 'var(--ops-surface)',
                  color: 'var(--ops-text-muted)',
                  fontWeight: 700,
                }}
              >
                No hay viajes pendientes por asignar en este momento.
              </div>
            ) : (
              waves.map((wave) => (
                <PickupWaveCard
                  key={wave.waveId}
                  wave={wave}
                  config={config}
                  claiming={claimingWaveId === wave.waveId}
                  hasActiveTrip={myTripPurchases.length > 0}
                  onClaimWave={handleClaimWave}
                />
              ))
            )}

            {viewFilter === 'all' && deliveredHistory.length > 0 && (
              <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <div style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>
                  Entregados / Cerrados del turno ({deliveredHistory.length})
                </div>
                {deliveredHistory.map((item) => {
                  const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
                  return (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '0.6rem 0.8rem',
                        borderRadius: '10px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'var(--ops-surface)',
                        opacity: 0.78,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>
                          {acct ? `${acct} ` : ''}{(item.product?.name || 'PRODUCTO').toUpperCase()}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--ops-text-muted)' }}>
                          {item.provider?.name || 'Proveedor'} · Estado: {item.status}
                        </div>
                      </div>
                      <span style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: 'var(--ops-text-stock)' }}>
                        {item.picked_up_quantity ?? item.quantity} {item.purchase_unit || 'Kg'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Tab 2: Mi Viaje */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {orphanedAcceptedDispatches.map((orphan) => (
              <div
                key={orphan.id}
                style={{
                  borderRadius: '14px',
                  border: '1.5px solid #F59E0B',
                  backgroundColor: 'rgba(245, 158, 11, 0.12)',
                  padding: '0.9rem 1rem',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <span style={{ fontWeight: 900, fontSize: '0.95rem', color: 'var(--ops-text)' }}>
                    Viaje {orphan.dispatch_code} pendiente de cierre
                  </span>
                  <span style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)' }}>
                    Todos sus ítems ya fueron procesados en campo. Ciérralo para enviarlo a Recepción.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={deliveringTrip}
                  onClick={async () => {
                    setDeliveringTrip(true);
                    try {
                      await closeDispatchBySiblingItems(orphan.id);
                      showToast(`Viaje ${orphan.dispatch_code} cerrado y entregado a Recepción.`);
                      await fetchRecogidaData(true);
                    } catch (err: unknown) {
                      showToast(
                        err instanceof Error ? err.message : 'Error cerrando viaje pendiente',
                        'error'
                      );
                    } finally {
                      setDeliveringTrip(false);
                    }
                  }}
                  style={{
                    minHeight: '42px',
                    padding: '0.55rem 1rem',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: '#10B981',
                    color: '#031810',
                    fontWeight: 900,
                    fontSize: '0.84rem',
                    cursor: deliveringTrip ? 'not-allowed' : 'pointer',
                  }}
                >
                  CERRAR Y ENTREGAR VIAJE
                </button>
              </div>
            ))}
            {myTripPurchases.length === 0 ? (
              <div
                style={{
                  padding: '2.5rem 1rem',
                  textAlign: 'center',
                  borderRadius: '14px',
                  border: '1px dashed var(--ops-border)',
                  backgroundColor: 'var(--ops-surface)',
                  color: 'var(--ops-text-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.75rem',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontWeight: 700 }}>
                  {canDispatch
                    ? 'No tienes un viaje activo en tu zorrito.'
                    : 'Esperando asignación de grupo por el Supervisor de Recogida.'}
                </span>
                {canDispatch && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('dispatch')}
                    style={{
                      padding: '0.65rem 1.1rem',
                      borderRadius: '10px',
                      border: 'none',
                      backgroundColor: 'var(--ops-primary)',
                      color: '#FFFFFF',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Ir a Despacho
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Trip load summary + Release */}
                <div
                  style={{
                    padding: '0.8rem',
                    borderRadius: '14px',
                    border: '1px solid var(--ops-border)',
                    backgroundColor: 'var(--ops-surface)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>
                      CARGA EN ZORRITO
                    </div>
                    <div style={{ fontSize: '1.1rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
                      {myTripLoadedKg} / {myTripTotalKg} kg ({myTripLoadedItems.length}/{myTripPurchases.length} listos)
                    </div>
                  </div>
                  {myTripPurchases.some((p) => !p.pickup_dispatch_id) && (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={handleReleaseTrip}
                      style={{
                        minHeight: '44px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '0.5rem 0.85rem',
                        borderRadius: '10px',
                        border: '1px solid var(--ops-border)',
                        backgroundColor: 'transparent',
                        color: 'var(--ops-text-muted)',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <RotateCcw size={13} /> Soltar viaje
                    </button>
                  )}
                </div>

                {/* Banner + SUMAR A MI VIAJE (De Paso) */}
                {nearbyStepInItems.length > 0 && (
                  <div
                    style={{
                      padding: '0.75rem',
                      borderRadius: '12px',
                      border: '1px solid rgba(245, 158, 11, 0.5)',
                      backgroundColor: 'rgba(245, 158, 11, 0.1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.5rem',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.8rem', fontWeight: 900, color: 'var(--ops-badge-warn-text)' }}>
                      <Zap size={14} /> DE PASO EN TU RUTA (+ SUMAR A MI VIAJE)
                    </div>
                    {nearbyStepInItems.slice(0, 2).map((cand) => {
                      const loc = resolveBodegaAndPuesto(cand);
                      return (
                        <div
                          key={cand.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '0.5rem',
                          }}
                        >
                          <div style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                            {(cand.product?.name || 'PRODUCTO').toUpperCase()} · {cand.quantity} {cand.purchase_unit || 'Kg'} ({loc.bodegaLabel} · {loc.puestoLabel})
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAddStepInPurchase(cand)}
                            style={{
                              padding: '0.4rem 0.7rem',
                              borderRadius: '8px',
                              border: 'none',
                              backgroundColor: '#F59E0B',
                              color: '#0F172A',
                              fontWeight: 900,
                              fontSize: '0.76rem',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Plus size={14} /> SUMAR
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Trips grouped by dispatch (REC-XXXX) for independent delivery */}
                {(() => {
                  const dispatchMap = new Map(dispatches.map((d) => [d.id, d]));
                  const buckets = new Map<string, RecogidaPurchase[]>();
                  for (const item of myTripPurchases) {
                    const key = item.pickup_dispatch_id || '__unassigned__';
                    const arr = buckets.get(key) || [];
                    arr.push(item);
                    buckets.set(key, arr);
                  }
                  const sections = Array.from(buckets.entries());
                  return sections.map(([bucketKey, sectionItems]) => {
                    const dispatchInfo = bucketKey === '__unassigned__' ? null : dispatchMap.get(bucketKey) || null;
                    const sectionLabel = dispatchInfo ? `Viaje ${dispatchInfo.dispatch_code}` : 'Adicionales en ruta';
                    const secLoaded = sectionItems.filter((p) => Boolean(p.pickup_loaded_at));
                    const secLoadedKg =
                      Math.round(secLoaded.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, true), 0) * 10) / 10;
                    const secTotalKg =
                      Math.round(sectionItems.reduce((acc, p) => acc + estimatePurchaseWeightKg(p, false), 0) * 10) / 10;

                    return (
                      <div
                        key={bucketKey}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.6rem',
                          padding: sections.length > 1 ? '0.65rem' : '0',
                          borderRadius: sections.length > 1 ? '16px' : '0',
                          border: sections.length > 1 ? '1.5px solid var(--ops-border)' : 'none',
                          backgroundColor: sections.length > 1 ? 'rgba(15, 23, 42, 0.04)' : 'transparent',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '0.5rem',
                            padding: '0.25rem 0.35rem',
                          }}
                        >
                          <span style={{ fontWeight: 900, fontSize: '0.9rem', color: 'var(--ops-text)' }}>
                            {sectionLabel}
                          </span>
                          <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--ops-text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                            {secLoadedKg}/{secTotalKg} kg · {secLoaded.length}/{sectionItems.length} listos
                          </span>
                        </div>

                        {sectionItems.map((item) => {
                          const loc = resolveBodegaAndPuesto(item);
                          const buyer = parseBuyerFromNotes(item.notes);
                          const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
                          const isLoaded = Boolean(item.pickup_loaded_at);
                          return (
                            <div
                              key={item.id}
                              style={{
                                backgroundColor: 'var(--ops-surface)',
                                border: `1.5px solid ${isLoaded ? 'rgba(16, 185, 129, 0.55)' : 'var(--ops-border)'}`,
                                borderRadius: '14px',
                                padding: '0.85rem',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.55rem',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                <div>
                                  <div style={{ fontSize: '1.12rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                                    {acct ? `${acct} ` : ''}{(item.product?.name || 'PRODUCTO').toUpperCase()}
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.2rem', fontSize: '0.8rem' }}>
                                    <span style={{ color: 'var(--ops-text-stock)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                      <MapPin size={13} /> {loc.bodegaLabel} · {loc.puestoLabel}
                                    </span>
                                    <span style={{ color: 'var(--ops-text-muted)' }}>· {item.provider?.name || 'Proveedor'}</span>
                                    {buyer && (
                                      <span style={{ color: 'var(--ops-text-muted)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                        <User size={12} /> {buyer}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div style={{ textAlign: 'right' }}>
                                  {(() => {
                                    const pickedQty = Number(item.picked_up_quantity ?? 0);
                                    const boughtQty = Number(item.quantity ?? 0);
                                    const isPartialLoaded = isLoaded && pickedQty > 0 && pickedQty < boughtQty;
                                    const unitLabel = item.purchase_unit || 'Kg';
                                    return (
                                      <>
                                        <div
                                          style={{
                                            fontSize: '1.15rem',
                                            fontWeight: 900,
                                            color: isPartialLoaded ? '#F59E0B' : 'var(--ops-primary)',
                                            fontVariantNumeric: 'tabular-nums',
                                          }}
                                        >
                                          {isPartialLoaded
                                            ? `${pickedQty} / ${boughtQty} ${unitLabel}`
                                            : `${isLoaded ? pickedQty : boughtQty} ${unitLabel}`}
                                        </div>
                                        {isPartialLoaded ? (
                                          <span
                                            style={{
                                              fontSize: '0.72rem',
                                              fontWeight: 800,
                                              color: 'var(--ops-pill-partial-text, #D97706)',
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '3px',
                                            }}
                                          >
                                            <AlertTriangle size={12} /> Parcial
                                          </span>
                                        ) : (
                                          isLoaded && (
                                            <span
                                              style={{
                                                fontSize: '0.72rem',
                                                fontWeight: 800,
                                                color: 'var(--ops-text-stock)',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '3px',
                                              }}
                                            >
                                              <CheckCircle2 size={12} /> Cargado
                                            </span>
                                          )
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>

                              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                                {item.provider?.contact_phone && (
                                  <a
                                    href={`tel:${item.provider.contact_phone}`}
                                    style={{
                                      minHeight: '46px',
                                      padding: '0 0.85rem',
                                      borderRadius: '10px',
                                      border: '1px solid var(--ops-border)',
                                      backgroundColor: 'transparent',
                                      color: 'var(--ops-text-stock)',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: '5px',
                                      fontWeight: 800,
                                      fontSize: '0.82rem',
                                      textDecoration: 'none',
                                    }}
                                  >
                                    <Phone size={15} /> Llamar
                                  </a>
                                )}
                                {!isLoaded && (
                                  <button
                                    type="button"
                                    disabled={processing}
                                    onClick={() => {
                                      setPostponeTarget(item);
                                      setPostponeCustomReason('');
                                    }}
                                    style={{
                                      minHeight: '46px',
                                      padding: '0 0.75rem',
                                      borderRadius: '10px',
                                      border: '1px solid rgba(245, 158, 11, 0.45)',
                                      backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                      color: 'var(--ops-badge-warn-text, #F59E0B)',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: '5px',
                                      fontWeight: 800,
                                      fontSize: '0.8rem',
                                      cursor: 'pointer',
                                    }}
                                  >
                                    <Clock size={15} /> Posponer
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setSelectedPurchase(item)}
                                  style={{
                                    flex: 1,
                                    minHeight: '52px',
                                    borderRadius: '12px',
                                    border: 'none',
                                    backgroundColor: isLoaded ? 'rgba(16, 185, 129, 0.16)' : '#10B981',
                                    color: isLoaded ? 'var(--ops-text-stock)' : '#031810',
                                    fontWeight: 900,
                                    fontSize: '0.94rem',
                                    cursor: 'pointer',
                                  }}
                                >
                                  {isLoaded ? 'EDITAR CARGA' : 'CARGAR / VALIDAR'}
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          disabled={deliveringTrip || secLoaded.length === 0}
                          onClick={() => void handleDeliverTripToWarehouse(sectionItems)}
                          style={{
                            width: '100%',
                            minHeight: '54px',
                            borderRadius: '14px',
                            backgroundColor: secLoaded.length > 0 ? '#10B981' : 'var(--ops-chip-bg)',
                            color: secLoaded.length > 0 ? '#031810' : 'var(--ops-text-muted)',
                            border: secLoaded.length > 0 ? 'none' : '1px solid var(--ops-border)',
                            fontSize: '0.98rem',
                            fontWeight: 900,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.55rem',
                            cursor: secLoaded.length > 0 && !deliveringTrip ? 'pointer' : 'not-allowed',
                            marginTop: '0.2rem',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <PackageCheck size={20} />
                          {deliveringTrip
                            ? 'ENTREGANDO EN BODEGA...'
                            : `ENTREGAR ${dispatchInfo ? dispatchInfo.dispatch_code : 'VIAJE'} EN BODEGA (${secLoadedKg} kg · ${secLoaded.length} ítems)`}
                        </button>
                      </div>
                    );
                  });
                })()}
              </>
            )}
          </div>
        )}
      </div>

      {/* Modal Fullscreen Bloqueante de Aceptación Obligatoria (Escenario 540) */}
      {pendingMyDispatch && pendingMyDispatchItems.length > 0 && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            backgroundColor: 'rgba(0, 0, 0, 0.88)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '480px',
              borderRadius: '20px',
              border: '2px solid #10B981',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-text)',
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem',
              boxShadow: '0 24px 48px rgba(0,0,0,0.55)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <div
                style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--ops-pill-done-bg)',
                  color: 'var(--ops-pill-done-text)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <BellRing size={22} />
              </div>
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#10B981', textTransform: 'uppercase' }}>
                  Nuevo Paquete Asignado
                </div>
                <div style={{ fontSize: '1.2rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
                  {pendingMyDispatch.dispatch_code} · {Math.round(Number(pendingMyDispatch.total_estimated_kg || 0) * 10) / 10} kg ({pendingMyDispatch.item_count} ítems)
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '42vh', overflowY: 'auto' }}>
              {pendingMyDispatchItems.map((item) => {
                const loc = resolveBodegaAndPuesto(item);
                const acct = item.product?.accounting_id ? `#${item.product.accounting_id}` : '';
                return (
                  <div
                    key={item.id}
                    style={{
                      padding: '0.6rem 0.75rem',
                      borderRadius: '10px',
                      border: '1px solid var(--ops-border)',
                      backgroundColor: 'var(--ops-chip-bg)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: '0.92rem' }}>
                        {acct ? `${acct} ` : ''}{(item.product?.name || 'PRODUCTO').toUpperCase()}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--ops-text-secondary)' }}>
                        {loc.bodegaLabel} · {loc.puestoLabel} · {item.provider?.name || 'Proveedor'}
                      </div>
                    </div>
                    <span style={{ fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: 'var(--ops-primary)', whiteSpace: 'nowrap' }}>
                      {item.quantity} {item.purchase_unit || 'Kg'}
                    </span>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={acceptingDispatch}
              onClick={handleAcceptDispatch}
              style={{
                width: '100%',
                minHeight: '58px',
                borderRadius: '14px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#031810',
                fontSize: '1.05rem',
                fontWeight: 900,
                cursor: acceptingDispatch ? 'not-allowed' : 'pointer',
              }}
            >
              {acceptingDispatch ? 'ACEPTANDO...' : 'ACEPTAR RECOGIDA'}
            </button>
          </div>
        </div>
      )}

      {/* Bottom Sheet Validation */}
      <PickupValidationSheet
        purchase={selectedPurchase}
        processing={processing}
        onClose={() => setSelectedPurchase(null)}
        onConfirmLoad={handleConfirmLoad}
        onConfirmReject={handleConfirmReject}
      />

      {/* Config Modal */}
      <RecogidaSettingsModal
        isOpen={showSettings}
        config={config}
        saving={savingSettings}
        onClose={() => setShowSettings(false)}
        onSave={handleSaveSettings}
      />

      {/* Modal Posponer / Vuelvo luego */}
      {postponeTarget && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            backgroundColor: 'rgba(2, 6, 23, 0.72)',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: '0.75rem',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '480px',
              backgroundColor: 'var(--ops-surface)',
              border: '1.5px solid var(--ops-border)',
              borderRadius: '18px',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <div>
                <div style={{ fontWeight: 900, fontSize: '1rem', color: 'var(--ops-text)' }}>
                  Posponer / Vuelvo luego
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)' }}>
                  {(postponeTarget.product?.name || 'PRODUCTO').toUpperCase()} ({postponeTarget.quantity} {postponeTarget.purchase_unit || 'Kg'})
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={() => setPostponeTarget(null)}
                style={{
                  minWidth: '44px',
                  minHeight: '44px',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'transparent',
                  color: 'var(--ops-text)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {['Puesto cerrado', 'Vuelva en 30 min'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={processing}
                  onClick={() => void handlePostponePurchase(postponeTarget, preset)}
                  style={{
                    minHeight: '48px',
                    padding: '0.65rem 0.9rem',
                    borderRadius: '12px',
                    border: '1.5px solid rgba(245, 158, 11, 0.5)',
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    color: 'var(--ops-text)',
                    fontWeight: 800,
                    fontSize: '0.92rem',
                    textAlign: 'left',
                    cursor: processing ? 'not-allowed' : 'pointer',
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="text"
                placeholder="Otro motivo..."
                value={postponeCustomReason}
                onChange={(e) => setPostponeCustomReason(e.target.value)}
                style={{
                  flex: 1,
                  minHeight: '44px',
                  padding: '0 0.75rem',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'var(--ops-bg)',
                  color: 'var(--ops-text)',
                  fontSize: '0.88rem',
                }}
              />
              <button
                type="button"
                disabled={processing || !postponeCustomReason.trim()}
                onClick={() => void handlePostponePurchase(postponeTarget, postponeCustomReason)}
                style={{
                  minHeight: '44px',
                  padding: '0 0.9rem',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: '#F59E0B',
                  color: '#0F172A',
                  fontWeight: 900,
                  fontSize: '0.85rem',
                  cursor: processing || !postponeCustomReason.trim() ? 'not-allowed' : 'pointer',
                }}
              >
                Posponer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hamburger Menu */}
      <OpsMenuSheet
        isOpen={showMenuSheet}
        title="Opciones de Recogida"
        onClose={() => setShowMenuSheet(false)}
        actions={[
          {
            id: 'toggle_history',
            label: viewFilter === 'pending' ? 'Ver entregados del turno' : 'Ocultar entregados (Solo pendientes)',
            sublabel: `${deliveredHistory.length} entregados/cerrados hoy · En ruta: ${inRouteCount}`,
            icon: <ListFilter size={18} />,
            accent: viewFilter === 'all' ? 'green' : 'default',
            onClick: () => setViewFilter((prev) => (prev === 'pending' ? 'all' : 'pending')),
          },
          ...(canEditSettings
            ? [
                {
                  id: 'settings',
                  label: 'Parámetros del Digiturno',
                  sublabel: `Capacidad zorrito: ${config.cart_capacity_kg} kg · Radio: ${config.max_cluster_radius_m} m`,
                  icon: <Settings size={18} />,
                  accent: 'amber' as const,
                  onClick: () => setShowSettings(true),
                },
              ]
            : []),
          {
            id: 'home',
            label: 'Volver al Sitio',
            icon: <Home size={18} />,
            onClick: () => router.push('/'),
          },
        ]}
      />

      {showScrollTop && (
        <button
          type="button"
          className="no-print"
          aria-label="Subir arriba"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          style={{
            position: 'fixed',
            bottom: '1rem',
            right: '1rem',
            zIndex: 90,
            minHeight: '44px',
            padding: '0 0.85rem',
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
    </div>
  );
}
