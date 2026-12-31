'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { isAbortError } from '@/lib/errorUtils';
import { useAuth } from '@/lib/authContext';
import { canAccessRecepcionSupervisor, computeTargetMass } from '@/lib/ops/recepcionMassHelper';
import SupervisorDonationsSubmodule from '@/components/ops/SupervisorDonationsSubmodule';
import OpsMobileHudBar from '@/components/ops/OpsMobileHudBar';
import OpsMenuSheet, { type OpsMenuAction } from '@/components/ops/OpsMenuSheet';
import { 
  ShieldAlert, 
  ShieldCheck,
  Scale, 
  CheckCircle, 
  XCircle, 
  ChevronLeft, 
  RefreshCw, 
  Search, 
  AlertTriangle,
  FileText,
  User,
  Clock,
  Calendar,
  AlertCircle,
  TrendingUp,
  Inbox,
  Sparkles,
  Camera,
  ArrowRight,
  QrCode,
  Users
} from 'lucide-react';

// Types and Interfaces
interface Product {
  name: string;
  unit_of_measure: string;
  category: string;
  image_url?: string;
  accounting_id?: number | null;
  parent_id?: string | null;
  parent_unit_of_measure?: string | null;
  weight_kg?: number | null;
}

interface Provider {
  name: string;
}

interface PurchaseQuarantine {
  id: string;
  product_id: string;
  product: Product;
  quantity: number; // Cantidad original
  picked_up_quantity?: number; // Cantidad recogida (si aplica)
  received_quantity?: number; // Cantidad pesada en bodega
  hasMovementQuantity?: boolean; // Si viene de inventory_movements (ya está en UOM/masa padre)
  status: string;
  variant_label?: string;
  task_id?: string;
  provider_id?: string;
  provider?: Provider;
  quality_notes?: string;
  created_at: string;
}

interface DiscrepancyItem {
  id: string;
  purchase_id: string;
  product_id: string;
  expected_quantity: number;
  received_quantity: number;
  excess_quantity: number;
  status: string;
  supervisor_notes?: string;
  created_at: string;
  product: Product;
  purchase: {
    variant_label?: string;
    task_id?: string;
    provider_id?: string;
    provider?: Provider;
  };
}

interface CollaboratorProfile {
  id: string;
  contact_name: string;
  role: string;
  specialty?: string;
  allowed_modules: string[];
  document_id?: string;
  is_active: boolean;
  active_shift?: {
    id: string;
    started_at: string;
  } | null;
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

export default function SupervisorDashboard() {
  const router = useRouter();
  const { user, profile, loading: authLoading } = useAuth();
  const isSupervisorAllowed = canAccessRecepcionSupervisor(profile);
  const [activeTab, setActiveTab] = useState<'quarantine' | 'discrepancy' | 'donations'>('quarantine');
  const [loading, setLoading] = useState(true);
  const [showMenuSheet, setShowMenuSheet] = useState(false);
  
  // Data lists
  const [quarantines, setQuarantines] = useState<PurchaseQuarantine[]>([]);
  const [discrepancies, setDiscrepancies] = useState<DiscrepancyItem[]>([]);
  
  // Filter search
  const [searchQuery, setSearchQuery] = useState('');
  
  // Detail / Action Modals
  const [selectedQuarantine, setSelectedQuarantine] = useState<PurchaseQuarantine | null>(null);
  const [selectedDiscrepancy, setSelectedDiscrepancy] = useState<DiscrepancyItem | null>(null);
  
  // Interaction form states
  const [notes, setNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('quality_defect');
  const [rejectionCustomText, setRejectionCustomText] = useState('');
  const [actionType, setActionType] = useState<'approve' | 'reject' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // File Upload for Rejections
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidencePreview, setEvidencePreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchData();
  }, []);

  const showToastMsg = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ message: msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      // 1. Fetch Purchases in quarantine (received_review)
      const { data: purchaseData, error: purchaseError } = await supabase
        .from('purchases')
        .select(`
          id,
          product_id,
          quantity,
          picked_up_quantity,
          status,
          variant_label,
          task_id,
          provider_id,
          quality_notes,
          created_at,
          product:products (
            name,
            unit_of_measure,
            category,
            image_url,
            accounting_id,
            parent_id,
            weight_kg
          ),
          provider:providers (
            name
          )
        `)
        .eq('status', 'received_review')
        .is('voided_at', null)
        .order('created_at', { ascending: false });

      if (purchaseError) throw purchaseError;
      
      // Calculate received quantity if there's inventory movements
      const purchaseList = purchaseData || [];
      
      // Fetch received_quantity from inventory movements for these purchases to be accurate (accumulating by reference_id)
      const purchaseIds = purchaseList.map(p => p.id);
      const movementsMap: Record<string, number> = {};
      
      if (purchaseIds.length > 0) {
        const { data: movementsData, error: movementsError } = await supabase
          .from('inventory_movements')
          .select('reference_id, quantity, status_from, status_to')
          .in('reference_id', purchaseIds)
          .eq('reference_type', 'purchase_reception');
          
        if (movementsError) throw movementsError;

        if (movementsData) {
          movementsData.forEach((mv: any) => {
            const qty = Number(mv.quantity || 0);
            let delta = 0;
            if (mv.status_to === 'in_process') delta += qty;
            if (mv.status_from === 'in_process') delta -= qty;
            movementsMap[mv.reference_id] = (movementsMap[mv.reference_id] || 0) + delta;
          });
          Object.keys(movementsMap).forEach((k) => {
            movementsMap[k] = Math.max(0, movementsMap[k]);
          });
        }
      }
      
      // 2. Fetch weight discrepancies (pending_approval) excluding voided purchases
      const { data: discData, error: discError } = await supabase
        .from('weight_discrepancies')
        .select(`
          id,
          purchase_id,
          product_id,
          expected_quantity,
          received_quantity,
          excess_quantity,
          status,
          supervisor_notes,
          created_at,
          product:products (
            name,
            unit_of_measure,
            category,
            image_url,
            accounting_id,
            parent_id,
            weight_kg
          ),
          purchase:purchases (
            variant_label,
            task_id,
            provider_id,
            voided_at,
            provider:providers (
              name
            )
          )
        `)
        .eq('status', 'pending_approval')
        .order('created_at', { ascending: false });

      if (discError) throw discError;
      const activeDiscrepancies = (discData || []).filter((d: any) => !d.purchase?.voided_at);

      // Resolver parent_unit_of_measure para productos hijos en compras y discrepancias
      const parentIds = Array.from(
        new Set([
          ...purchaseList.map((q: any) => q.product?.parent_id).filter(Boolean),
          ...activeDiscrepancies.map((d: any) => d.product?.parent_id).filter(Boolean),
        ])
      );
      if (parentIds.length > 0) {
        const { data: parentRows, error: parentErr } = await supabase
          .from('products')
          .select('id, unit_of_measure')
          .in('id', parentIds);
        if (parentErr) throw parentErr;
        const parentUomMap: Record<string, string | null> = {};
        (parentRows || []).forEach((pr: any) => {
          parentUomMap[pr.id] = pr.unit_of_measure ?? null;
        });
        purchaseList.forEach((q: any) => {
          if (q.product?.parent_id) {
            q.product.parent_unit_of_measure = parentUomMap[q.product.parent_id] ?? null;
          }
        });
        activeDiscrepancies.forEach((d: any) => {
          if (d.product?.parent_id) {
            d.product.parent_unit_of_measure = parentUomMap[d.product.parent_id] ?? null;
          }
        });
      }

      // Restar excedentes pending_approval (convertidos a masa padre) para evitar doble liberación en cuarentena amarilla (RED-REC-04)
      const pendingExcessByPurchase: Record<string, number> = {};
      activeDiscrepancies.forEach((d: any) => {
        if (!d.purchase_id) return;
        const excessMass = computeTargetMass(
          Number(d.excess_quantity || 0),
          d.product,
          d.purchase?.variant_label
        );
        pendingExcessByPurchase[d.purchase_id] = (pendingExcessByPurchase[d.purchase_id] || 0) + excessMass;
      });

      const formattedQuarantines = purchaseList.map((p: any) => {
        const rawMvQty = movementsMap[p.id] || 0;
        const hasMv = rawMvQty > 0;
        const netQuarantineQty = hasMv
          ? Math.max(0, Number((rawMvQty - (pendingExcessByPurchase[p.id] || 0)).toFixed(2)))
          : (p.picked_up_quantity || p.quantity);
        return {
          ...p,
          hasMovementQuantity: hasMv,
          received_quantity: netQuarantineQty,
        };
      });

      setQuarantines(formattedQuarantines);
      setDiscrepancies(activeDiscrepancies);

    } catch (err: any) {
      if (!isAbortError(err)) {
        console.error('Error fetching supervisor data:', err);
        showToastMsg('Error al cargar datos del servidor', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  // Image Upload helper
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setEvidenceFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setEvidencePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  // ----------------------------------------------------
  // SUBMODULE: CUARENTENAS - RESOLVE ACTION
  // ----------------------------------------------------
  const handleResolveQuarantine = async () => {
    if (!selectedQuarantine || !actionType) return;
    setSubmitting(true);

    try {
      const { data: warehouseData } = await supabase
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
        
      if (!warehouseData) throw new Error('No se encontró bodega activa');
      
      const warehouseId = warehouseData.id;
      const rawQuarantineQty = selectedQuarantine.received_quantity || selectedQuarantine.picked_up_quantity || selectedQuarantine.quantity;
      // Regla Anti-Doble-Conversión: si viene de inventory_movements ya está en masa/UOM padre; solo convertir si es fallback UOM hijo
      const targetQty = selectedQuarantine.hasMovementQuantity
        ? rawQuarantineQty
        : computeTargetMass(rawQuarantineQty, selectedQuarantine.product, selectedQuarantine.variant_label);
      const targetProductId = selectedQuarantine.product?.parent_id || selectedQuarantine.product_id;
      let finalVoucherUrl = null;

      // Handle file upload if rejected
      if (actionType === 'reject' && evidenceFile) {
        const fileExt = evidenceFile.name.split('.').pop();
        const fileName = `supervisor_rej_${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
        const filePath = `${fileName}`;

        const { error: uploadError } = await supabase.storage
          .from('vouchers')
          .upload(filePath, evidenceFile);

        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = supabase.storage
          .from('vouchers')
          .getPublicUrl(filePath);
        
        finalVoucherUrl = publicUrl;
      }

      if (actionType === 'approve') {
        // 1. Update purchase status to received_ok
        const { error: pErr } = await supabase
          .from('purchases')
          .update({ 
            status: 'received_ok', 
            quality_notes: notes || 'Aprobado por supervisor posterior a revisión' 
          })
          .eq('id', selectedQuarantine.id);

        if (pErr) throw pErr;

        // Resolve any active provider novelties for this purchase (e.g. quality warnings)
        const { error: novErr } = await supabase
          .from('provider_novelties')
          .update({
            resolved: true,
            resolution_action: 'approved_by_supervisor',
            resolved_at: new Date().toISOString()
          })
          .eq('purchase_id', selectedQuarantine.id)
          .eq('resolved', false);
        if (novErr) throw novErr;

        // 2. Transfer stock from in_process to available
        // Call handle_inventory_movement using RPC
        const { error: rpcErr } = await supabase.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: warehouseId,
          quantity: Math.abs(targetQty),
          type: 'transfer',
          status_from: 'in_process',
          status_to: 'available',
          notes: `Liberado de cuarentena por supervisor. Notas: ${notes || 'Sin observaciones'}`,
          reference_type: 'purchase_reception',
          reference_id: selectedQuarantine.id,
          created_at: new Date().toISOString()
        });

        if (rpcErr) throw rpcErr;
        showToastMsg('Mercancía liberada de cuarentena exitosamente');

      } else if (actionType === 'reject') {
        const finalReason = rejectionReason === 'other' ? rejectionCustomText : rejectionReason;
        
        // 1. Update purchase status to received_rejected
        const { error: pErr } = await supabase
          .from('purchases')
          .update({ 
            status: 'received_rejected', 
            rejection_reason: finalReason,
            quality_notes: notes || 'Rechazado por supervisor posterior a cuarentena',
            voucher_image_url: finalVoucherUrl
          })
          .eq('id', selectedQuarantine.id);

        if (pErr) throw pErr;

        // Resolve any active provider novelties for this purchase (e.g. quality warnings)
        const { error: novRejErr } = await supabase
          .from('provider_novelties')
          .update({
            resolved: true,
            resolution_action: 'rejected_by_supervisor',
            resolved_at: new Date().toISOString()
          })
          .eq('purchase_id', selectedQuarantine.id)
          .eq('resolved', false);
        if (novRejErr) throw novRejErr;

        // 2. Discard/Exit from in_process stock
        const { error: rpcErr } = await supabase.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: warehouseId,
          quantity: -Math.abs(targetQty),
          type: 'exit',
          status_from: 'in_process',
          status_to: '',
          notes: `Rechazado en cuarentena. Notas: ${notes || 'Sin observaciones'}. Motivo: ${finalReason}`,
          reference_type: 'purchase_reception',
          reference_id: selectedQuarantine.id,
          created_at: new Date().toISOString()
        });

        if (rpcErr) throw rpcErr;

        // 3. Reopen procurement task
        if (selectedQuarantine.task_id) {
          const baseQtyToDeduct = selectedQuarantine.quantity;
          const { data: task, error: taskFetchErr } = await supabase
            .from('procurement_tasks')
            .select('id, total_requested, total_purchased, unit')
            .eq('id', selectedQuarantine.task_id)
            .single();

          if (!taskFetchErr && task) {
            let baseQtyToDeductConverted = baseQtyToDeduct;

            // Apply conversions if units differ
            if (selectedQuarantine.product.unit_of_measure && task.unit && selectedQuarantine.product.unit_of_measure !== task.unit) {
              const { data: convData } = await supabase
                .from('product_conversions')
                .select('conversion_factor')
                .eq('product_id', selectedQuarantine.product_id)
                .eq('from_unit', selectedQuarantine.product.unit_of_measure)
                .eq('to_unit', task.unit)
                .maybeSingle();

              if (convData && parseFloat(convData.conversion_factor) > 0) {
                baseQtyToDeductConverted = baseQtyToDeduct * parseFloat(convData.conversion_factor);
              }
            }

            const newPurchased = Math.max(0, (task.total_purchased || 0) - baseQtyToDeductConverted);
            const newTaskStatus = newPurchased <= 0 ? 'pending' : (newPurchased >= task.total_requested ? 'completed' : 'partial');

            await supabase
              .from('procurement_tasks')
              .update({
                total_purchased: newPurchased,
                status: newTaskStatus
              })
              .eq('id', task.id);
          }
        }

        // 4. Log provider novelty
        const noveltyPayload = {
          purchase_id: selectedQuarantine.id,
          task_id: selectedQuarantine.task_id || null,
          provider_id: selectedQuarantine.provider_id || null,
          product_id: selectedQuarantine.product_id,
          variant_label: selectedQuarantine.variant_label || null,
          novelty_type: 'rejection',
          quantity: selectedQuarantine.quantity,
          unit: selectedQuarantine.product.unit_of_measure || null,
          reason: finalReason,
          description: `Mercancía rechazada por el supervisor después de periodo de cuarentena. Notas: ${notes}`,
          evidence_url: finalVoucherUrl || null,
        };

        const { error: insertNovErr } = await supabase.from('provider_novelties').insert([noveltyPayload]);
        if (insertNovErr) throw insertNovErr;
        showToastMsg('Mercancía rechazada. Se reabrió la compra y se registró la novedad.', 'error');
      }

      // Close modal & reload
      setSelectedQuarantine(null);
      setNotes('');
      setActionType(null);
      setEvidenceFile(null);
      setEvidencePreview(null);
      fetchData();
    } catch (err: any) {
      console.error('Error resolving quarantine:', err);
      showToastMsg('Error al guardar decisión de cuarentena', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // ----------------------------------------------------
  // SUBMODULE: EXCEDENTES - RESOLVE ACTION
  // ----------------------------------------------------
  const handleResolveDiscrepancy = async () => {
    if (!selectedDiscrepancy || !actionType) return;
    setSubmitting(true);

    try {
      const { data: warehouseData } = await supabase
        .from('warehouses')
        .select('id')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true })
        .limit(1)
        .maybeSingle();
        
      if (!warehouseData) throw new Error('No se encontró bodega activa');
      
      const warehouseId = warehouseData.id;
      const excessQty = parseFloat(selectedDiscrepancy.excess_quantity.toString());
      const targetProductId = selectedDiscrepancy.product?.parent_id || selectedDiscrepancy.product_id;
      // En weight_discrepancies, excess_quantity siempre está en UOM hijo -> convertir siempre a masa/UOM padre
      const targetExcessQty = computeTargetMass(
        excessQty,
        selectedDiscrepancy.product,
        selectedDiscrepancy.purchase?.variant_label
      );

      if (actionType === 'approve') {
        // 1. Update discrepancy status
        const { error: dErr } = await supabase
          .from('weight_discrepancies')
          .update({
            status: 'approved',
            supervisor_notes: notes || 'Excedente de peso aprobado por el supervisor',
            resolved_at: new Date().toISOString()
          })
          .eq('id', selectedDiscrepancy.id);

        if (dErr) throw dErr;

        // 2. Transfer excess quantity from in_process to available
        const { error: rpcErr } = await supabase.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: warehouseId,
          quantity: Math.abs(targetExcessQty),
          type: 'transfer',
          status_from: 'in_process',
          status_to: 'available',
          notes: `Excedente autorizado por supervisor: +${excessQty} ${selectedDiscrepancy.product.unit_of_measure}. Notas: ${notes}`,
          reference_type: 'purchase_reception',
          reference_id: selectedDiscrepancy.purchase_id,
          created_at: new Date().toISOString()
        });

        if (rpcErr) throw rpcErr;

        // 3. Consolidate purchase quantity in the record
        // Update purchase to contain the final full quantity (expected + excess = received)
        const { error: updPurchaseErr } = await supabase
          .from('purchases')
          .update({
            picked_up_quantity: selectedDiscrepancy.received_quantity
          })
          .eq('id', selectedDiscrepancy.purchase_id);
        if (updPurchaseErr) throw updPurchaseErr;

        showToastMsg('Excedente aprobado e ingresado a inventario disponible');

      } else if (actionType === 'reject') {
        // 1. Update discrepancy status
        const { error: dErr } = await supabase
          .from('weight_discrepancies')
          .update({
            status: 'rejected',
            supervisor_notes: notes || 'Excedente de peso rechazado por el supervisor',
            resolved_at: new Date().toISOString()
          })
          .eq('id', selectedDiscrepancy.id);

        if (dErr) throw dErr;

        // 2. Discard/Exit excess quantity from in_process stock
        const { error: rpcErr } = await supabase.from('inventory_movements').insert({
          product_id: targetProductId,
          warehouse_id: warehouseId,
          quantity: -Math.abs(targetExcessQty),
          type: 'exit',
          status_from: 'in_process',
          status_to: '',
          notes: `Excedente rechazado por supervisor: -${excessQty} ${selectedDiscrepancy.product.unit_of_measure}. Notas: ${notes}`,
          reference_type: 'purchase_reception',
          reference_id: selectedDiscrepancy.purchase_id,
          created_at: new Date().toISOString()
        });

        if (rpcErr) throw rpcErr;

        showToastMsg('Excedente rechazado. Inventario excedente descartado.', 'error');
      }

      // Close modal & reload
      setSelectedDiscrepancy(null);
      setNotes('');
      setActionType(null);
      fetchData();
    } catch (err: any) {
      console.error('Error resolving discrepancy:', err);
      showToastMsg('Error al resolver excedente', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Filter items based on search input
  const filteredQuarantines = quarantines.filter(item => 
    item.product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    String(item.product.accounting_id || '').includes(searchQuery.trim()) ||
    item.provider?.name?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredDiscrepancies = discrepancies.filter(item => 
    item.product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    String(item.product.accounting_id || '').includes(searchQuery.trim()) ||
    item.purchase?.provider?.name?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const totalAlerts = quarantines.length + discrepancies.length;
  const supervisorMenuActions: OpsMenuAction[] = [
    {
      id: 'refresh',
      label: 'Actualizar Panel',
      sublabel: `${quarantines.length} cuarentenas · ${discrepancies.length} excedentes`,
      icon: <RefreshCw size={18} />,
      accent: 'green',
      onClick: () => fetchData(),
    },
    {
      id: 'back_recepcion',
      label: 'Volver a Recepción',
      sublabel: 'Conteo a ciegas en báscula',
      icon: <ChevronLeft size={18} />,
      onClick: () => router.push('/ops/recepcion'),
    },
    {
      id: 'team_admin',
      label: 'Gestionar Equipo y Roles',
      sublabel: 'Abrir /admin/team (RBAC centralizado)',
      icon: <Users size={18} />,
      onClick: () => router.push('/admin/team'),
    },
  ];

  if (!authLoading && !isSupervisorAllowed) {
    return (
      <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', backgroundColor: 'var(--ops-bg)', color: 'var(--ops-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
        <div style={{ maxWidth: '420px', width: '100%', backgroundColor: 'var(--ops-surface)', border: '1.5px solid var(--ops-border)', borderRadius: '18px', padding: '1.5rem', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div style={{ margin: '0 auto', color: '#EF4444' }}><ShieldAlert size={40} /></div>
          <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900 }}>Acceso Restringido · Supervisor</h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--ops-text-secondary)', lineHeight: 1.5 }}>
            No tienes permisos de supervisión (`ops.recepcion.supervisor`) para aprobar cuarentenas, excedentes o donaciones.
          </p>
          <button
            type="button"
            onClick={() => router.push('/ops/recepcion')}
            style={{ minHeight: '48px', borderRadius: '12px', border: 'none', backgroundColor: '#10B981', color: '#031810', fontWeight: 900, fontSize: '0.95rem', cursor: 'pointer' }}
          >
            Volver a Recepción
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ 
      fontFamily: 'Inter, sans-serif',
      backgroundColor: 'var(--ops-bg)',
      color: 'var(--ops-text)',
      minHeight: '100vh',
      paddingBottom: '6rem'
    }}>
      <style>{`
        .ops-supervisor-sticky-shell {
          position: sticky;
          top: 0;
          z-index: 50;
          background-color: var(--ops-hud-bg, #070B12);
          border-bottom: 1.5px solid var(--ops-border, #243247);
        }
        @media (min-width: 768px) {
          .ops-supervisor-sticky-shell {
            top: 63px;
          }
        }
      `}</style>
      
      {/* Toast Alert */}
      {toast && (
        <div style={{
          position: 'fixed',
          bottom: '5.5rem',
          left: '50%',
          transform: 'translateX(-50%)',
          backgroundColor: toast.type === 'success' ? '#10B981' : '#EF4444',
          color: toast.type === 'success' ? '#031810' : '#FFFFFF',
          padding: '0.75rem 1.25rem',
          borderRadius: '999px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.35)',
          zIndex: 1200,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          fontWeight: 800,
          fontSize: '0.88rem',
        }}>
          {toast.type === 'success' ? <CheckCircle size={18} /> : <AlertTriangle size={18} />}
          <span>{toast.message}</span>
        </div>
      )}

      <div className="ops-supervisor-sticky-shell">
        <OpsMobileHudBar
          sticky={false}
          primaryLabel="Supervisor"
          primaryValue={`${totalAlerts} alertas`}
          primaryAccent={totalAlerts > 0 ? 'amber' : 'green'}
          secondaryTelemetry={`${quarantines.length} cuar. · ${discrepancies.length} exc.`}
          completed={totalAlerts === 0 ? 1 : 0}
          total={1}
          onOpenMenu={() => setShowMenuSheet(true)}
          desktopExtra={
            <button
              type="button"
              onClick={() => router.push('/ops/recepcion')}
              style={{
                minHeight: '38px',
                padding: '0 0.75rem',
                borderRadius: '10px',
                border: '1px solid var(--ops-border)',
                backgroundColor: 'var(--ops-chip-bg)',
                color: 'var(--ops-text)',
                fontSize: '0.76rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <ChevronLeft size={15} /> Recepción
            </button>
          }
        />

        {/* 3 Tabs Táctiles Segmented Bar (>= 44px, limpio en 390px) */}
        <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '0.45rem 0.85rem' }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '4px',
            padding: '4px',
            backgroundColor: 'var(--ops-chip-bg, #111927)',
            border: '1px solid var(--ops-border)',
            borderRadius: '12px',
          }}>
            <button
              type="button"
              onClick={() => { setActiveTab('quarantine'); setSearchQuery(''); }}
              style={{
                minHeight: '44px',
                padding: '0.4rem 0.35rem',
                borderRadius: '9px',
                border: 'none',
                fontSize: '0.76rem',
                fontWeight: 900,
                cursor: 'pointer',
                backgroundColor: activeTab === 'quarantine' ? '#10B981' : 'transparent',
                color: activeTab === 'quarantine' ? '#031810' : 'var(--ops-text-secondary)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Cuarentenas ({quarantines.length})
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('discrepancy'); setSearchQuery(''); }}
              style={{
                minHeight: '44px',
                padding: '0.4rem 0.35rem',
                borderRadius: '9px',
                border: 'none',
                fontSize: '0.76rem',
                fontWeight: 900,
                cursor: 'pointer',
                backgroundColor: activeTab === 'discrepancy' ? '#F59E0B' : 'transparent',
                color: activeTab === 'discrepancy' ? '#031810' : 'var(--ops-text-secondary)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Excedentes ({discrepancies.length})
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('donations'); setSearchQuery(''); }}
              style={{
                minHeight: '44px',
                padding: '0.4rem 0.35rem',
                borderRadius: '9px',
                border: 'none',
                fontSize: '0.76rem',
                fontWeight: 900,
                cursor: 'pointer',
                backgroundColor: activeTab === 'donations' ? '#EC4899' : 'transparent',
                color: activeTab === 'donations' ? '#FFFFFF' : 'var(--ops-text-secondary)',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              Donaciones
            </button>
          </div>
        </div>
      </div>

      <OpsMenuSheet
        isOpen={showMenuSheet}
        title="Menú de Supervisor"
        onClose={() => setShowMenuSheet(false)}
        actions={supervisorMenuActions}
      />

      <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '1rem 0.85rem' }}>
      {/* Search Input Bar */}
      {activeTab !== 'donations' && (
      <div style={{ position: 'relative', marginBottom: '1rem' }}>
        <input 
          type="text" 
          placeholder="Buscar por #ID Contable, producto o proveedor..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            width: '100%',
            padding: '12px 16px',
            paddingLeft: '44px',
            borderRadius: '12px',
            border: '1px solid var(--ops-border)',
            backgroundColor: 'var(--ops-surface)',
            color: 'var(--ops-text)',
            fontSize: '0.9rem',
            boxSizing: 'border-box',
            outline: 'none'
          }}
        />
        <Search size={18} style={{ 
          position: 'absolute', 
          left: '16px', 
          top: '50%', 
          transform: 'translateY(-50%)', 
          color: 'var(--ops-text-muted)' 
        }} />
      </div>
      )}

      {/* Active module content rendering */}
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '4rem 0' }}>
          <RefreshCw className="animate-spin" size={36} style={{ color: 'var(--ops-primary)', marginBottom: '1rem' }} />
          <span style={{ color: 'var(--ops-text-muted)', fontSize: '0.9rem', fontWeight: 'bold' }}>Cargando información...</span>
        </div>
      ) : activeTab === 'quarantine' ? (
        // LIST OF QUARANTINES
        filteredQuarantines.length === 0 ? (
          <div style={{ 
            backgroundColor: 'var(--ops-surface)', 
            border: '1px dashed var(--ops-border)', 
            borderRadius: '16px', 
            padding: '4rem 2rem', 
            textAlign: 'center',
            color: 'var(--ops-text-muted)' 
          }}>
            <Inbox size={48} style={{ margin: '0 auto 1rem auto', opacity: 0.6 }} />
            <h3 style={{ margin: '0 0 6px 0', fontSize: '1.1rem', fontWeight: '800' }}>Sin Cuarentenas</h3>
            <p style={{ margin: 0, fontSize: '0.85rem' }}>No hay compras retenidas en cuarentena de calidad actualmente.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {filteredQuarantines.map(item => (
              <div 
                key={item.id}
                style={{
                  backgroundColor: 'var(--ops-surface)',
                  border: '1px solid var(--ops-border)',
                  borderRadius: '16px',
                  padding: '1.25rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1rem',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.02)'
                }}
              >
                {/* Product/Vendor Row */}
                <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                  <div style={{ 
                    position: 'relative', 
                    width: '60px', 
                    height: '60px', 
                    borderRadius: '12px', 
                    overflow: 'hidden', 
                    backgroundColor: 'rgba(255,255,255,0.05)',
                    flexShrink: 0
                  }}>
                    {item.product.image_url ? (
                      <img 
                        src={item.product.image_url} 
                        alt={item.product.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ops-text-muted)', fontSize: '1.5rem', fontWeight: 'bold' }}>
                        {item.product.name.charAt(0)}
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '4px' }}>
                      <h4 style={{ margin: '0 0 4px 0', fontSize: '1.05rem', fontWeight: '800' }}>
                        {item.product.accounting_id ? `#${item.product.accounting_id} ` : ''}{item.product.name}
                      </h4>
                      <span style={{ 
                        fontSize: '0.65rem', 
                        fontWeight: '800', 
                        backgroundColor: 'rgba(245, 158, 11, 0.15)', 
                        color: '#F59E0B', 
                        padding: '2px 8px', 
                        borderRadius: '6px',
                        textTransform: 'uppercase'
                      }}>
                        Calidad Amarilla
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', color: 'var(--ops-text-muted)', fontSize: '0.75rem', flexWrap: 'wrap' }}>
                      <span>#ID: <strong>{(item.product as { accounting_id?: string | number }).accounting_id ?? 'S/N'}</strong></span>
                      <span>•</span>
                      <span>Proveedor: <strong>{item.provider?.name || 'No asignado'}</strong></span>
                      {item.variant_label && (
                        <>
                          <span>•</span>
                          <span>Var: <strong>{item.variant_label}</strong></span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Details grid */}
                <div style={{ 
                  display: 'grid', 
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', 
                  gap: '0.75rem',
                  padding: '10px 12px',
                  backgroundColor: 'var(--ops-chip-bg, var(--ops-bg))',
                  borderRadius: '12px',
                  border: '1px solid var(--ops-border)'
                }}>
                  <div style={{ fontSize: '0.8rem' }}>
                    <div style={{ color: 'var(--ops-text-muted)', fontSize: '0.7rem', fontWeight: 'bold', textTransform: 'uppercase' }}>CANTIDAD COMPRADA:</div>
                    <div style={{ fontWeight: 'bold', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {formatNumber(item.quantity)} {item.product.unit_of_measure}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.8rem' }}>
                    <div style={{ color: 'var(--ops-text-muted)', fontSize: '0.7rem', fontWeight: 'bold', textTransform: 'uppercase' }}>CANTIDAD EN CUARENTENA:</div>
                    <div style={{ fontWeight: 'bold', marginTop: '2px', color: 'var(--ops-primary)', fontVariantNumeric: 'tabular-nums' }}>
                      {formatNumber(item.received_quantity)} {item.hasMovementQuantity ? (item.product.parent_unit_of_measure || item.product.unit_of_measure) : item.product.unit_of_measure}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.8rem' }}>
                    <div style={{ color: 'var(--ops-text-muted)', fontSize: '0.7rem', fontWeight: 'bold', textTransform: 'uppercase' }}>NOTAS DEL RECIBIDOR:</div>
                    <div style={{ marginTop: '2px', fontStyle: 'italic', color: '#F59E0B' }}>
                      "{item.quality_notes || 'Sin comentarios detallados'}"
                    </div>
                  </div>
                </div>

                {/* Actions row */}
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <button 
                    onClick={() => { setSelectedQuarantine(item); setActionType('reject'); setNotes(''); }}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '10px',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      backgroundColor: 'rgba(239, 68, 68, 0.08)',
                      color: '#EF4444',
                      fontSize: '0.85rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <XCircle size={15} /> Rechazar
                  </button>
                  
                  <button 
                    onClick={() => { setSelectedQuarantine(item); setActionType('approve'); setNotes(''); }}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '10px',
                      border: 'none',
                      backgroundColor: '#10B981',
                      color: 'white',
                      fontSize: '0.85rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <CheckCircle size={15} /> Liberar a Inventario
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === 'discrepancy' ? (
        // LIST OF WEIGHT DISCREPANCIES
        filteredDiscrepancies.length === 0 ? (
          <div style={{ 
            backgroundColor: 'var(--ops-surface)', 
            border: '1px dashed var(--ops-border)', 
            borderRadius: '16px', 
            padding: '4rem 2rem', 
            textAlign: 'center',
            color: 'var(--ops-text-muted)' 
          }}>
            <Inbox size={48} style={{ margin: '0 auto 1rem auto', opacity: 0.6 }} />
            <h3 style={{ margin: '0 0 6px 0', fontSize: '1.1rem', fontWeight: '800' }}>Sin Excedentes</h3>
            <p style={{ margin: 0, fontSize: '0.85rem' }}>No hay autorizaciones pendientes de excedentes de peso actualmente.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {filteredDiscrepancies.map(item => (
              <div 
                key={item.id}
                style={{
                  backgroundColor: 'var(--ops-surface)',
                  border: '1px solid var(--ops-border)',
                  borderRadius: '16px',
                  padding: '1.25rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1rem',
                  boxShadow: '0 4px 15px rgba(0,0,0,0.02)'
                }}
              >
                {/* Product/Vendor Row */}
                <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                  <div style={{ 
                    position: 'relative', 
                    width: '60px', 
                    height: '60px', 
                    borderRadius: '12px', 
                    overflow: 'hidden', 
                    backgroundColor: 'rgba(255,255,255,0.05)',
                    flexShrink: 0
                  }}>
                    {item.product.image_url ? (
                      <img 
                        src={item.product.image_url} 
                        alt={item.product.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ops-text-muted)', fontSize: '1.5rem', fontWeight: 'bold' }}>
                        {item.product.name.charAt(0)}
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifySelf: 'stretch', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '4px' }}>
                      <h4 style={{ margin: '0 0 4px 0', fontSize: '1.05rem', fontWeight: '800' }}>
                        {item.product.accounting_id ? `#${item.product.accounting_id} ` : ''}{item.product.name}
                      </h4>
                      <span style={{ 
                        fontSize: '0.65rem', 
                        fontWeight: '800', 
                        backgroundColor: 'rgba(16, 185, 129, 0.15)', 
                        color: '#10B981', 
                        padding: '2px 8px', 
                        borderRadius: '6px',
                        textTransform: 'uppercase',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        Excedente de Peso: +{formatNumber(item.excess_quantity)} {item.product.unit_of_measure}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', color: 'var(--ops-text-muted)', fontSize: '0.75rem', flexWrap: 'wrap' }}>
                      <span>#ID: <strong>{(item.product as { accounting_id?: string | number }).accounting_id ?? 'S/N'}</strong></span>
                      <span>•</span>
                      <span>Proveedor: <strong>{item.purchase?.provider?.name || 'No asignado'}</strong></span>
                      {item.purchase?.variant_label && (
                        <>
                          <span>•</span>
                          <span>Var: <strong>{item.purchase.variant_label}</strong></span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Weight Details Grid */}
                <div style={{ 
                  display: 'grid', 
                  gridTemplateColumns: 'repeat(3, 1fr)', 
                  gap: '0.5rem',
                  padding: '10px 12px',
                  backgroundColor: 'var(--ops-chip-bg, var(--ops-bg))',
                  borderRadius: '12px',
                  border: '1px solid var(--ops-border)',
                  textAlign: 'center'
                }}>
                  <div>
                    <div style={{ color: 'var(--ops-text-muted)', fontSize: '0.65rem', fontWeight: 'bold' }}>ESPERADO / COMPRA</div>
                    <div style={{ fontWeight: 'bold', fontSize: '1rem', marginTop: '2px' }}>
                      {formatNumber(item.expected_quantity)} {item.product.unit_of_measure}
                    </div>
                  </div>
                  <div style={{ borderLeft: '1px solid var(--ops-border)', borderRight: '1px solid var(--ops-border)' }}>
                    <div style={{ color: 'var(--ops-text-muted)', fontSize: '0.65rem', fontWeight: 'bold' }}>RECIBIDO BÁSCULA</div>
                    <div style={{ fontWeight: 'bold', fontSize: '1rem', marginTop: '2px', color: '#F59E0B' }}>
                      {formatNumber(item.received_quantity)} {item.product.unit_of_measure}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: '#10B981', fontSize: '0.65rem', fontWeight: 'bold' }}>SURPLUS / SOBRANTE</div>
                    <div style={{ fontWeight: 'bold', fontSize: '1rem', marginTop: '2px', color: '#10B981' }}>
                      +{formatNumber(item.excess_quantity)} {item.product.unit_of_measure}
                    </div>
                  </div>
                </div>

                {/* Actions row */}
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <button 
                    onClick={() => { setSelectedDiscrepancy(item); setActionType('reject'); setNotes(''); }}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '10px',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      backgroundColor: 'rgba(239, 68, 68, 0.08)',
                      color: '#EF4444',
                      fontSize: '0.85rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <XCircle size={15} /> Rechazar Exceso
                  </button>
                  
                  <button 
                    onClick={() => { setSelectedDiscrepancy(item); setActionType('approve'); setNotes(''); }}
                    style={{
                      padding: '10px 18px',
                      borderRadius: '10px',
                      border: 'none',
                      backgroundColor: '#10B981',
                      color: 'white',
                      fontSize: '0.85rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <CheckCircle size={15} /> Autorizar Ingreso Excedente
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <SupervisorDonationsSubmodule
          supervisorName={profile?.contact_name || user?.email || 'Supervisor de Planta'}
          onSuccess={(msg) => showToastMsg(msg, 'success')}
        />
      )}

      {/* ====================================================
          MODAL: CUARENTENAS APPROVE/REJECT CONFIRMATION
          ==================================================== */}
      {selectedQuarantine && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.65)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 100,
          padding: '1rem'
        }}>
          <div style={{
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            borderRadius: '24px',
            width: '100%',
            maxWidth: '500px',
            padding: '1.75rem',
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
            animation: 'modalScale 0.25s ease-out'
          }}>
            <h3 style={{ 
              margin: '0 0 12px 0', 
              fontSize: '1.25rem', 
              fontWeight: '900', 
              fontFamily: 'Outfit, sans-serif',
              color: actionType === 'approve' ? '#10B981' : '#EF4444'
            }}>
              {actionType === 'approve' ? 'Confirmar Aprobación de Cuarentena' : 'Confirmar Rechazo de Mercancía'}
            </h3>
            
            <p style={{ fontSize: '0.85rem', color: 'var(--ops-text-muted)', margin: '0 0 1rem 0', lineHeight: '1.4' }}>
              {actionType === 'approve' 
                ? `Está a punto de liberar ${formatNumber(selectedQuarantine.received_quantity)} ${selectedQuarantine.hasMovementQuantity ? (selectedQuarantine.product.parent_unit_of_measure || selectedQuarantine.product.unit_of_measure) : selectedQuarantine.product.unit_of_measure} de "${selectedQuarantine.product.name}" al inventario DISPONIBLE para venta.` 
                : `Se rechazará esta mercancía definitivamente. Esto reabrirá la tarea de compra del proveedor en el módulo correspondiente.`
              }
            </p>

            {/* If Reject: Show Reject reasons dropdown and evidence image uploader */}
            {actionType === 'reject' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', marginBottom: '1.25rem' }}>
                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--ops-text-muted)', display: 'block', marginBottom: '4px' }}>MOTIVO DE RECHAZO</label>
                  <select 
                    value={rejectionReason} 
                    onChange={(e) => setRejectionReason(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '10px',
                      backgroundColor: 'var(--ops-bg)',
                      border: '1px solid var(--ops-border)',
                      color: 'var(--ops-text)',
                      outline: 'none',
                      fontSize: '0.85rem'
                    }}
                  >
                    <option value="quality_defect">Defecto de Calidad (Madurez/Tamaño)</option>
                    <option value="plague_pest">Presencia de Plagas / Enfermedades</option>
                    <option value="bad_packaging">Empaque Dañado / Sucio</option>
                    <option value="temperature_break">Ruptura de Cadena de Frío</option>
                    <option value="other">Otro motivo (Especificar abajo)</option>
                  </select>
                </div>

                {rejectionReason === 'other' && (
                  <div>
                    <label style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--ops-text-muted)', display: 'block', marginBottom: '4px' }}>ESPECIFICAR MOTIVO</label>
                    <input 
                      type="text" 
                      placeholder="Escriba el motivo detallado..." 
                      value={rejectionCustomText} 
                      onChange={(e) => setRejectionCustomText(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        backgroundColor: 'var(--ops-bg)',
                        border: '1px solid var(--ops-border)',
                        color: 'var(--ops-text)',
                        outline: 'none',
                        fontSize: '0.85rem'
                      }}
                    />
                  </div>
                )}

                {/* Evidence Image Uploader */}
                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--ops-text-muted)', display: 'block', marginBottom: '4px' }}>EVIDENCIA FOTOGRÁFICA</label>
                  <div 
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      border: '1px dashed var(--ops-border)',
                      borderRadius: '12px',
                      padding: '1.25rem',
                      textAlign: 'center',
                      cursor: 'pointer',
                      backgroundColor: 'rgba(255,255,255,0.01)',
                      transition: 'all 0.2s',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px'
                    }}
                  >
                    <input 
                      type="file" 
                      ref={fileInputRef} 
                      onChange={handleFileChange} 
                      accept="image/*" 
                      style={{ display: 'none' }} 
                    />
                    {evidencePreview ? (
                      <div style={{ position: 'relative', width: '100%', height: '140px', borderRadius: '8px', overflow: 'hidden' }}>
                        <img src={evidencePreview} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </div>
                    ) : (
                      <>
                        <Camera size={24} style={{ color: 'var(--ops-text-muted)' }} />
                        <span style={{ fontSize: '0.8rem', color: 'var(--ops-text-muted)' }}>Haga clic para subir o tomar foto de evidencia</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Notes box */}
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--ops-text-muted)', display: 'block', marginBottom: '4px' }}>OBSERVACIONES DEL SUPERVISOR</label>
              <textarea 
                placeholder="Agregue observaciones o especificaciones sobre esta decisión..." 
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{
                  width: '100%',
                  height: '80px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--ops-bg)',
                  border: '1px solid var(--ops-border)',
                  color: 'var(--ops-text)',
                  outline: 'none',
                  fontSize: '0.85rem',
                  resize: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            {/* Modal Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button 
                onClick={() => { setSelectedQuarantine(null); setActionType(null); setNotes(''); setEvidenceFile(null); setEvidencePreview(null); }}
                disabled={submitting}
                style={{
                  padding: '10px 16px',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'transparent',
                  color: 'var(--ops-text-muted)',
                  fontSize: '0.85rem',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
              
              <button 
                onClick={handleResolveQuarantine}
                disabled={submitting || (actionType === 'reject' && rejectionReason === 'other' && !rejectionCustomText)}
                style={{
                  padding: '10px 18px',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: actionType === 'approve' ? '#10B981' : '#EF4444',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: '700',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {submitting ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" /> Procesando...
                  </>
                ) : (
                  <>
                    {actionType === 'approve' ? <CheckCircle size={15} /> : <XCircle size={15} />}
                    {actionType === 'approve' ? 'Autorizar Ingreso' : 'Rechazar Producto'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================
          MODAL: EXCEDENTES APPROVE/REJECT CONFIRMATION
          ==================================================== */}
      {selectedDiscrepancy && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.65)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 100,
          padding: '1rem'
        }}>
          <div style={{
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            borderRadius: '24px',
            width: '100%',
            maxWidth: '500px',
            padding: '1.75rem',
            boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
            animation: 'modalScale 0.25s ease-out'
          }}>
            <h3 style={{ 
              margin: '0 0 12px 0', 
              fontSize: '1.25rem', 
              fontWeight: '900', 
              fontFamily: 'Outfit, sans-serif',
              color: actionType === 'approve' ? '#10B981' : '#EF4444'
            }}>
              {actionType === 'approve' ? 'Autorizar Peso Excedente' : 'Confirmar Rechazo de Exceso'}
            </h3>
            
            <p style={{ fontSize: '0.85rem', color: 'var(--ops-text-muted)', margin: '0 0 1.25rem 0', lineHeight: '1.4' }}>
              {actionType === 'approve' 
                ? `Está a punto de autorizar un ingreso extra de +${selectedDiscrepancy.excess_quantity} ${selectedDiscrepancy.product.unit_of_measure} de "${selectedDiscrepancy.product.name}" al inventario DISPONIBLE. Se consolidará el total de la compra por ${selectedDiscrepancy.received_quantity} ${selectedDiscrepancy.product.unit_of_measure}.` 
                : `Se rechazará la cantidad excedente de +${selectedDiscrepancy.excess_quantity} ${selectedDiscrepancy.product.unit_of_measure}. El excedente en cuarentena temporal será retirado y la compra quedará consolidada únicamente por el total esperado de ${selectedDiscrepancy.expected_quantity} ${selectedDiscrepancy.product.unit_of_measure}.`
              }
            </p>

            {/* Notes box */}
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--ops-text-muted)', display: 'block', marginBottom: '4px' }}>JUSTIFICACIÓN / NOTAS DEL SUPERVISOR</label>
              <textarea 
                placeholder="Explique brevemente el motivo de su decisión..." 
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{
                  width: '100%',
                  height: '80px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--ops-bg)',
                  border: '1px solid var(--ops-border)',
                  color: 'var(--ops-text)',
                  outline: 'none',
                  fontSize: '0.85rem',
                  resize: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            {/* Modal Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button 
                onClick={() => { setSelectedDiscrepancy(null); setActionType(null); setNotes(''); }}
                disabled={submitting}
                style={{
                  padding: '10px 16px',
                  borderRadius: '10px',
                  border: '1px solid var(--ops-border)',
                  backgroundColor: 'transparent',
                  color: 'var(--ops-text-muted)',
                  fontSize: '0.85rem',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
              
              <button 
                onClick={handleResolveDiscrepancy}
                disabled={submitting}
                style={{
                  padding: '10px 18px',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: actionType === 'approve' ? '#10B981' : '#EF4444',
                  color: 'white',
                  fontSize: '0.85rem',
                  fontWeight: '700',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {submitting ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" /> Procesando...
                  </>
                ) : (
                  <>
                    {actionType === 'approve' ? <CheckCircle size={15} /> : <XCircle size={15} />}
                    {actionType === 'approve' ? 'Autorizar Excedente' : 'Rechazar Exceso'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Global CSS styles for animations */}
      <style jsx global>{`
        @keyframes fadeSlideIn {
          from { opacity: 0; transform: translateY(-10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes modalScale {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
        .hover-bright:hover {
          opacity: 0.85;
        }
        .animate-spin {
          animation: spin 1s linear infinite;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
