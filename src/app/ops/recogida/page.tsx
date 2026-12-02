'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { getBogotaDateString, addBogotaDays } from '@/lib/dateUtils';
import OpsStickyProgressBar from '@/components/ops/OpsStickyProgressBar';
import PickupWaveCard from '@/components/ops/PickupWaveCard';
import PickupValidationSheet from '@/components/ops/PickupValidationSheet';
import RecogidaSettingsModal from '@/components/ops/RecogidaSettingsModal';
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
} from 'lucide-react';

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
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [purchases, setPurchases] = useState<RecogidaPurchase[]>([]);
  const [config, setConfig] = useState<RecogidaConfig>(DEFAULT_RECOGIDA_CONFIG);
  const [activeTab, setActiveTab] = useState<'queue' | 'my_trip'>('queue');
  const [viewFilter, setViewFilter] = useState<'pending' | 'all'>('pending');
  const [selectedPurchase, setSelectedPurchase] = useState<RecogidaPurchase | null>(null);
  const [processing, setProcessing] = useState(false);
  const [claimingWaveId, setClaimingWaveId] = useState<string | null>(null);
  const [deliveringTrip, setDeliveringTrip] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    () => (profile?.custom_permissions || []).map((p: string) => p.toLowerCase()),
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
      ['admin', 'ceo', 'gerencia', 'supervisor'].includes(role) ||
      customPermsNormalized.includes('*') ||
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

      const [{ data: cfgRow }, { data, error }] = await Promise.all([
        supabase.from('app_settings').select('value').eq('key', 'recogida_config').maybeSingle(),
        supabase
          .from('purchases')
          .select(`
            *,
            product:products (
              name,
              accounting_id,
              unit_of_measure,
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
          .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'rejected'])
          .gte('created_at', shiftStartISO)
          .order('created_at', { ascending: true }),
      ]);

      if (cfgRow?.value) {
        setConfig(parseRecogidaConfig(cfgRow.value));
      }

      if (error) {
        if ((error as { code?: string })?.code === '42703') {
          setMigrationMissing(true);
        }
        throw error;
      }

      setPurchases((data || []) as RecogidaPurchase[]);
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

  // Pre-filter by category permissions BEFORE waves and OpsStickyProgressBar
  const allowedPurchases = useMemo(() => {
    return purchases.filter((p) => {
      if (p.voided_at) return false;
      const isFruit = p.product?.category === 'FR';
      return isFruit ? isFrutasAllowed : isOtrosAllowed;
    });
  }, [purchases, isFrutasAllowed, isOtrosAllowed]);

  const myUserId = profile?.id || null;

  const myTripPurchases = useMemo(() => {
    if (!myUserId) return [];
    const mine = allowedPurchases.filter(
      (p) => p.status === 'pending_pickup' && p.pickup_claimed_by === myUserId
    );
    return sortPurchasesByPhysicalRoute(mine, config.bodega_coords);
  }, [allowedPurchases, myUserId, config.bodega_coords]);

  const myActiveTripId = myTripPurchases[0]?.pickup_trip_id || null;

  // Auto-switch to My Trip if user already has an active claimed trip on initial load
  useEffect(() => {
    if (myTripPurchases.length > 0 && activeTab === 'queue') {
      setActiveTab('my_trip');
    }
  }, [myTripPurchases.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const waves = useMemo(() => {
    return buildPickupWaves(allowedPurchases, config, { nowMs: Date.now() });
  }, [allowedPurchases, config]);

  const nearbyStepInItems = useMemo(() => {
    return findNearbyStepInPurchases(allowedPurchases, myTripPurchases, config, {
      nowMs: Date.now(),
    });
  }, [allowedPurchases, myTripPurchases, config]);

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
    const unloadedIds = myTripPurchases
      .filter((p) => !p.pickup_loaded_at)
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
        if (purchase.purchase_unit && task.unit && purchase.purchase_unit !== task.unit) {
          const { data: convData } = await supabase
            .from('product_conversions')
            .select('conversion_factor')
            .eq('product_id', purchase.product_id)
            .eq('from_unit', purchase.purchase_unit)
            .eq('to_unit', task.unit)
            .maybeSingle();
          if (convData && parseFloat(convData.conversion_factor) > 0) {
            convertedDeduct = deductQty * parseFloat(convData.conversion_factor);
          }
        }

        const newPurchased = Math.max(0, (task.total_purchased || 0) - convertedDeduct);
        const newTaskStatus =
          newPurchased <= 0 ? 'pending' : newPurchased >= task.total_requested ? 'completed' : 'partial';

        await supabase
          .from('procurement_tasks')
          .update({ total_purchased: newPurchased, status: newTaskStatus })
          .eq('id', task.id);
      }
    }

    await supabase.from('provider_novelties').insert({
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
      const newPickedUpQty = (purchase.picked_up_quantity || 0) + qty;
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

      await reopenTaskAndLogNovelty({
        purchase,
        deductQty: purchase.quantity,
        noveltyType: 'rejection',
        reason,
        description: notes || null,
        evidenceUrl,
      });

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

  const handleDeliverTripToWarehouse = async () => {
    if (myTripLoadedItems.length === 0) return;
    setDeliveringTrip(true);
    try {
      for (const item of myTripLoadedItems) {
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
          await reopenTaskAndLogNovelty({
            purchase: item,
            deductQty: deficit,
            noveltyType: 'deficit',
            reason: 'Faltante en entrega',
            description: item.quality_notes || 'Proveedor no entregó la cantidad completa',
            evidenceUrl: item.voucher_image_url || null,
          });
        } else if (item.quality_status === 'yellow') {
          await reopenTaskAndLogNovelty({
            purchase: item,
            deductQty: 0,
            noveltyType: 'warning',
            reason: 'Advertencia de Calidad',
            description: item.quality_notes || null,
            evidenceUrl: item.voucher_image_url || null,
          });
        }
      }

      if (typeof navigator !== 'undefined') navigator.vibrate?.(60);
      showToast(`Viaje entregado en bodega (${myTripLoadedKg} kg · ${myTripLoadedItems.length} ítems).`);
      setActiveTab('queue');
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

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', paddingBottom: '5rem' }}>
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

      {/* Sticky 1st Line Header — Unified OPS Standard (1:1 with /ops/compras) */}
      <div
        style={{
          position: 'sticky',
          top: '60px',
          zIndex: 35,
          backgroundColor: 'var(--ops-bg)',
          borderBottom: '1px solid var(--ops-border)',
          padding: '0.6rem 0.9rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.65rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <Truck size={18} style={{ color: 'var(--ops-primary)' }} />
          <span style={{ fontSize: '1.05rem', fontWeight: 900, letterSpacing: '-0.01em' }}>
            Recogida Plaza
          </span>
        </div>

        <OpsStickyProgressBar completed={deliveredCount} total={allowedPurchases.length} compact />

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <span
            style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              color: 'var(--ops-text-muted)',
              padding: '0.25rem 0.5rem',
              borderRadius: '8px',
              backgroundColor: 'var(--ops-surface)',
              border: '1px solid var(--ops-border)',
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            }}
          >
            En ruta: {inRouteCount} · Pend: {pendingTotalCount}
          </span>

          {canEditSettings && (
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              aria-label="Configuración del Digiturno"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-surface)',
                color: 'var(--ops-text)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <Settings size={16} />
            </button>
          )}

          <button
            type="button"
            onClick={() => fetchRecogidaData(false)}
            aria-label="Actualizar"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              border: '1px solid var(--ops-border)',
              backgroundColor: 'var(--ops-surface)',
              color: 'var(--ops-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div style={{ maxWidth: '920px', margin: '0 auto', padding: '0.85rem 0.9rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        {migrationMissing && (
          <div
            style={{
              padding: '0.75rem',
              borderRadius: '12px',
              border: '1px solid rgba(245, 158, 11, 0.5)',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              color: '#FBBF24',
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

        {/* 2-Tab Bar + Pendientes/Todos toggle */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '0.45rem', flex: 1 }}>
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              style={{
                flex: 1,
                minHeight: '44px',
                borderRadius: '10px',
                border: `1.5px solid ${activeTab === 'queue' ? 'var(--ops-primary)' : 'var(--ops-border)'}`,
                backgroundColor: activeTab === 'queue' ? 'rgba(16, 185, 129, 0.14)' : 'var(--ops-surface)',
                color: activeTab === 'queue' ? 'var(--ops-primary)' : 'var(--ops-text)',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              Cola de Viajes ({waves.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('my_trip')}
              style={{
                flex: 1,
                minHeight: '44px',
                borderRadius: '10px',
                border: `1.5px solid ${activeTab === 'my_trip' ? 'var(--ops-primary)' : 'var(--ops-border)'}`,
                backgroundColor: activeTab === 'my_trip' ? 'rgba(16, 185, 129, 0.14)' : 'var(--ops-surface)',
                color: activeTab === 'my_trip' ? 'var(--ops-primary)' : 'var(--ops-text)',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              Mi Viaje ({myTripPurchases.length})
            </button>
          </div>

          <div style={{ display: 'flex', gap: '0.3rem' }}>
            {(['pending', 'all'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewFilter(mode)}
                style={{
                  minHeight: '44px',
                  padding: '0 0.75rem',
                  borderRadius: '10px',
                  border: `1px solid ${viewFilter === mode ? 'var(--ops-primary)' : 'var(--ops-border)'}`,
                  backgroundColor: viewFilter === mode ? 'rgba(16, 185, 129, 0.14)' : 'var(--ops-surface)',
                  color: viewFilter === mode ? 'var(--ops-primary)' : 'var(--ops-text-muted)',
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                {mode === 'pending' ? `Pendientes (${pendingTotalCount})` : `Todos (${allowedPurchases.length})`}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '3rem 1rem', textAlign: 'center', color: 'var(--ops-text-muted)', fontWeight: 700 }}>
            Cargando viajes de Corabastos...
          </div>
        ) : activeTab === 'queue' ? (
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
                      <span style={{ fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: '#34D399' }}>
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
                <span style={{ fontWeight: 700 }}>No tienes un viaje activo en tu zorrito.</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('queue')}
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
                  Ir a Cola de Viajes
                </button>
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
                  <button
                    type="button"
                    disabled={processing}
                    onClick={handleReleaseTrip}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '0.45rem 0.75rem',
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.8rem', fontWeight: 900, color: '#FBBF24' }}>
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

                {/* Items ordered by physical route */}
                {myTripPurchases.map((item) => {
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
                            <span style={{ color: '#34D399', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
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
                          <div style={{ fontSize: '1.15rem', fontWeight: 900, color: 'var(--ops-primary)', fontVariantNumeric: 'tabular-nums' }}>
                            {isLoaded ? item.picked_up_quantity : item.quantity} {item.purchase_unit || 'Kg'}
                          </div>
                          {isLoaded && (
                            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#34D399', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                              <CheckCircle2 size={12} /> Cargado
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        {item.provider?.contact_phone && (
                          <a
                            href={`tel:${item.provider.contact_phone}`}
                            style={{
                              minHeight: '46px',
                              padding: '0 0.85rem',
                              borderRadius: '10px',
                              border: '1px solid var(--ops-border)',
                              backgroundColor: 'transparent',
                              color: '#34D399',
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
                        <button
                          type="button"
                          onClick={() => setSelectedPurchase(item)}
                          style={{
                            flex: 1,
                            minHeight: '46px',
                            borderRadius: '10px',
                            border: 'none',
                            backgroundColor: isLoaded ? 'rgba(16, 185, 129, 0.16)' : 'var(--ops-primary)',
                            color: isLoaded ? '#34D399' : '#FFFFFF',
                            fontWeight: 900,
                            fontSize: '0.92rem',
                            cursor: 'pointer',
                          }}
                        >
                          {isLoaded ? 'EDITAR CARGA' : 'CARGAR / VALIDAR'}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Giant Warehouse Delivery Button (triggers /ops/recepcion blind count) */}
                <button
                  type="button"
                  disabled={deliveringTrip || myTripLoadedItems.length === 0}
                  onClick={handleDeliverTripToWarehouse}
                  style={{
                    width: '100%',
                    minHeight: '58px',
                    borderRadius: '14px',
                    border: 'none',
                    backgroundColor: myTripLoadedItems.length > 0 ? '#059669' : 'rgba(148, 163, 184, 0.2)',
                    color: myTripLoadedItems.length > 0 ? '#FFFFFF' : 'var(--ops-text-muted)',
                    fontSize: '1.05rem',
                    fontWeight: 900,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.55rem',
                    cursor: myTripLoadedItems.length > 0 && !deliveringTrip ? 'pointer' : 'not-allowed',
                    marginTop: '0.35rem',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <PackageCheck size={20} />
                  {deliveringTrip
                    ? 'ENTREGANDO EN BODEGA...'
                    : `ENTREGAR VIAJE EN BODEGA (${myTripLoadedKg} kg · ${myTripLoadedItems.length} ítems)`}
                </button>
              </>
            )}
          </div>
        )}
      </div>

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
    </div>
  );
}
