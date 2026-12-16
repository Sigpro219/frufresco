'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Receipt,
  Camera,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Truck,
  Wallet,
  CreditCard,
  Building2,
  ArrowLeft,
  RefreshCw,
  Image as ImageIcon,
  FileText,
} from 'lucide-react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { getBogotaDateString, getBogotaDayRangeUtcIso, formatBogotaDate } from '@/lib/dateUtils';
import { parseAppSettingJson } from '@/lib/procurement/doubleEntryCashEngine';

interface PucCatalogEntry {
  label: string;
  puc: string;
  requiresVehicle?: boolean;
}

const DEFAULT_PUC_CATALOG: Record<string, PucCatalogEntry> = {
  transporte: { label: 'Transporte / Fletes', puc: '523550', requiresVehicle: true },
  combustible: { label: 'Combustible / ACPM', puc: '523550', requiresVehicle: true },
  peajes: { label: 'Peajes y Parqueaderos', puc: '523550', requiresVehicle: true },
  mantenimiento: { label: 'Mantenimiento Vehículos', puc: '524540', requiresVehicle: true },
  coteros: { label: 'Coteros / Cargue y Descargue', puc: '523595', requiresVehicle: false },
  empaques: { label: 'Empaques y Canastillas', puc: '529525', requiresVehicle: false },
  alimentacion: { label: 'Alimentación Plaza', puc: '529560', requiresVehicle: false },
  viaticos: { label: 'Viáticos y Auxilios', puc: '525515', requiresVehicle: false },
  servicios: { label: 'Servicios Operativos', puc: '523595', requiresVehicle: false },
  otros: { label: 'Otros Gastos Operativos', puc: '529595', requiresVehicle: false },
};

interface ProviderOption {
  id: string;
  name: string;
  tax_id?: string | null;
}

interface VehicleOption {
  id: string;
  plate: string;
  model?: string | null;
}

interface BudgetOption {
  id: string;
  buyer_id: string;
  amount: number;
  rollover_in_amount?: number;
  status: string;
  voucher_number?: string | null;
}

interface ExpenseMovementRow {
  id: string;
  category: string;
  puc_code?: string | null;
  description: string;
  amount: number;
  payment_method?: string | null;
  voucher_url?: string | null;
  reference_doc?: string | null;
  settlement_status?: string | null;
  created_at: string;
  provider?: { name?: string | null; tax_id?: string | null } | null;
  vehicle?: { plate?: string | null } | null;
}

export default function OpsGastosPage() {
  const { profile } = useAuth();
  const [todayStr] = useState(() => getBogotaDateString());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [pucCatalog, setPucCatalog] = useState<Record<string, PucCatalogEntry>>(DEFAULT_PUC_CATALOG);
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [openBudgets, setOpenBudgets] = useState<BudgetOption[]>([]);
  const [movements, setMovements] = useState<ExpenseMovementRow[]>([]);

  // Form state
  const [categoryKey, setCategoryKey] = useState<string>('transporte');
  const [providerId, setProviderId] = useState<string>('');
  const [vehicleId, setVehicleId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'credit'>('cash');
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [referenceDoc, setReferenceDoc] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherPreview, setVoucherPreview] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      const { startUtcIso, endUtcIso } = getBogotaDayRangeUtcIso(todayStr);

      const [settingsRes, provRes, vehRes, budRes, movRes] = await Promise.all([
        supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'procurement_expense_puc_catalog')
          .maybeSingle(),
        supabase.from('providers').select('id, name, tax_id').order('name', { ascending: true }),
        supabase
          .from('fleet_vehicles')
          .select('id, plate, model')
          .neq('status', 'inactive')
          .order('plate', { ascending: true }),
        supabase
          .from('cash_budgets')
          .select('id, buyer_id, amount, rollover_in_amount, status, voucher_number')
          .eq('target_date', todayStr)
          .in('status', ['accepted', 'authorized']),
        supabase
          .from('cash_movements')
          .select(
            'id, category, puc_code, description, amount, payment_method, voucher_url, reference_doc, settlement_status, created_at, provider:providers(name, tax_id), vehicle:fleet_vehicles(plate)'
          )
          .eq('type', 'expense')
          .gte('created_at', startUtcIso)
          .lte('created_at', endUtcIso)
          .order('created_at', { ascending: false }),
      ]);

      if (settingsRes.data?.value) {
        const parsed = parseAppSettingJson<Record<string, PucCatalogEntry>>(
          settingsRes.data.value,
          DEFAULT_PUC_CATALOG
        );
        if (parsed && Object.keys(parsed).length > 0) {
          setPucCatalog(parsed);
        }
      }

      setProviders(provRes.data || []);
      setVehicles(vehRes.data || []);

      const budgetsList: BudgetOption[] = budRes.data || [];
      setOpenBudgets(budgetsList);
      if (budgetsList.length > 0 && !selectedBudgetId) {
        const mine = budgetsList.find((b) => b.buyer_id === profile?.id);
        setSelectedBudgetId((mine || budgetsList[0]).id);
      }

      setMovements((movRes.data as unknown as ExpenseMovementRow[]) || []);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando catálogo de gastos.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayStr, profile?.id]);

  const selectedCatalogEntry = pucCatalog[categoryKey] || DEFAULT_PUC_CATALOG.otros;

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVoucherFile(file);
    const reader = new FileReader();
    reader.onload = () => setVoucherPreview(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const totals = useMemo(() => {
    let cash = 0;
    let credit = 0;
    for (const m of movements) {
      const val = Number(m.amount) || 0;
      if ((m.payment_method || 'cash') === 'credit') credit += val;
      else cash += val;
    }
    return { cash, credit, total: cash + credit };
  }, [movements]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      setFeedback({ type: 'err', text: 'Ingresa un monto válido mayor a $0.' });
      return;
    }
    if (!providerId) {
      setFeedback({ type: 'err', text: 'Selecciona el proveedor / tercero del gasto.' });
      return;
    }
    if (!description.trim()) {
      setFeedback({ type: 'err', text: 'Ingresa una descripción clara del gasto.' });
      return;
    }
    if (!voucherFile) {
      setFeedback({ type: 'err', text: 'La foto del recibo / soporte es obligatoria.' });
      return;
    }
    if (paymentMethod === 'cash' && openBudgets.length > 0 && !selectedBudgetId) {
      setFeedback({ type: 'err', text: 'Selecciona la caja menor que asume el pago de contado.' });
      return;
    }

    setSubmitting(true);
    try {
      const ext = voucherFile.name.split('.').pop() || 'jpg';
      const filePath = `ops-gastos/${todayStr}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('vouchers')
        .upload(filePath, voucherFile, { upsert: false });

      if (uploadErr) {
        throw new Error(`Error subiendo foto soporte: ${uploadErr.message}`);
      }

      const { data: pubUrlData } = supabase.storage.from('vouchers').getPublicUrl(filePath);
      const voucherUrl = pubUrlData?.publicUrl || filePath;

      const { error: insErr } = await supabase.from('cash_movements').insert({
        type: 'expense',
        category: categoryKey,
        puc_code: selectedCatalogEntry.puc,
        provider_id: providerId,
        vehicle_id: vehicleId || null,
        budget_id: paymentMethod === 'cash' ? selectedBudgetId || null : null,
        payment_method: paymentMethod,
        amount: numAmount,
        description: description.trim(),
        reference_doc: referenceDoc.trim() || null,
        voucher_url: voucherUrl,
        settlement_status: 'pending',
        audit_status: 'pending_audit',
        ap_payment_status: paymentMethod === 'credit' ? 'external_wo' : null,
      });

      if (insErr) {
        throw new Error(`Error registrando gasto: ${insErr.message}`);
      }

      setAmount('');
      setReferenceDoc('');
      setDescription('');
      setVehicleId('');
      setVoucherFile(null);
      setVoucherPreview(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFeedback({
        type: 'ok',
        text: `Gasto registrado ($${numAmount.toLocaleString('es-CO')} · PUC ${selectedCatalogEntry.puc} · ${paymentMethod === 'credit' ? 'Crédito CxP' : 'Contado'}).`,
      });
      await loadData();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo guardar el gasto.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: '760px', margin: '0 auto', padding: '1rem 0.75rem 4rem' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          marginBottom: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <Link
            href="/ops/compras"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-surface)',
              border: '1px solid var(--ops-border)',
              color: 'var(--ops-text)',
            }}
          >
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Receipt size={20} color="#10B981" />
              Gastos Operativos (No-Producto)
            </h1>
            <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--ops-text-muted)' }}>
              Día operativo {todayStr} (America/Bogota) · PUC {selectedCatalogEntry.puc}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.35rem',
            padding: '0.5rem 0.75rem',
            borderRadius: '10px',
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            color: 'var(--ops-text)',
            fontWeight: 700,
            fontSize: '0.8rem',
            cursor: 'pointer',
          }}
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          Actualizar
        </button>
      </div>

      {/* KPI Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: '0.6rem',
          marginBottom: '1rem',
        }}
      >
        <div
          style={{
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            borderRadius: '12px',
            padding: '0.75rem',
          }}
        >
          <div style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>CONTADO CAJA</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#F59E0B', marginTop: '0.2rem' }}>
            ${totals.cash.toLocaleString('es-CO')}
          </div>
        </div>
        <div
          style={{
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            borderRadius: '12px',
            padding: '0.75rem',
          }}
        >
          <div style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>CRÉDITO (CxP)</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#38BDF8', marginTop: '0.2rem' }}>
            ${totals.credit.toLocaleString('es-CO')}
          </div>
        </div>
        <div
          style={{
            backgroundColor: 'var(--ops-surface)',
            border: '1px solid var(--ops-border)',
            borderRadius: '12px',
            padding: '0.75rem',
          }}
        >
          <div style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>REGISTROS HOY</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#10B981', marginTop: '0.2rem' }}>
            {movements.length}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.55rem',
            padding: '0.75rem 0.9rem',
            borderRadius: '12px',
            marginBottom: '1rem',
            backgroundColor: feedback.type === 'ok' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
            border: `1px solid ${feedback.type === 'ok' ? '#10B981' : '#EF4444'}`,
            color: feedback.type === 'ok' ? '#10B981' : '#F87171',
            fontSize: '0.85rem',
            fontWeight: 700,
          }}
        >
          {feedback.type === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Capture Form */}
      <form
        onSubmit={handleSubmit}
        style={{
          backgroundColor: 'var(--ops-surface)',
          border: '1px solid var(--ops-border)',
          borderRadius: '14px',
          padding: '1rem',
          marginBottom: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        <div style={{ fontSize: '0.92rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
          <FileText size={17} color="#10B981" />
          Registrar Nuevo Gasto Operativo
        </div>

        {/* Concepto PUC */}
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            Concepto / Cuenta PUC *
          </label>
          <select
            value={categoryKey}
            onChange={(e) => setCategoryKey(e.target.value)}
            style={{
              width: '100%',
              padding: '0.7rem 0.75rem',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-bg)',
              border: '1px solid var(--ops-border)',
              color: 'var(--ops-text)',
              fontSize: '0.9rem',
              fontWeight: 600,
            }}
          >
            {Object.entries(pucCatalog).map(([key, cfg]) => (
              <option key={key} value={key}>
                {cfg.label} (PUC {cfg.puc})
              </option>
            ))}
          </select>
        </div>

        {/* Proveedor */}
        <div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            <Building2 size={14} /> Proveedor / Tercero *
          </label>
          <select
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '0.7rem 0.75rem',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-bg)',
              border: '1px solid var(--ops-border)',
              color: 'var(--ops-text)',
              fontSize: '0.9rem',
            }}
          >
            <option value="">-- Seleccionar proveedor / transportador --</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.tax_id ? `(${p.tax_id})` : '(SIN NIT)'}
              </option>
            ))}
          </select>
        </div>

        {/* Vehículo (opcional o resaltado para flota) */}
        <div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem', fontWeight: 700, color: selectedCatalogEntry.requiresVehicle ? '#F59E0B' : 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            <Truck size={14} /> Vehículo de Flota {selectedCatalogEntry.requiresVehicle ? '(Recomendado para este concepto)' : '(Opcional)'}
          </label>
          <select
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            style={{
              width: '100%',
              padding: '0.7rem 0.75rem',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-bg)',
              border: `1px solid ${selectedCatalogEntry.requiresVehicle ? 'rgba(245,158,11,0.55)' : 'var(--ops-border)'}`,
              color: 'var(--ops-text)',
              fontSize: '0.9rem',
            }}
          >
            <option value="">-- Sin vehículo asignado / N/A --</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate} {v.model ? `· ${v.model}` : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Forma de Pago */}
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            Forma de Pago *
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <button
              type="button"
              onClick={() => setPaymentMethod('cash')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                padding: '0.7rem',
                borderRadius: '10px',
                border: `2px solid ${paymentMethod === 'cash' ? '#10B981' : 'var(--ops-border)'}`,
                backgroundColor: paymentMethod === 'cash' ? 'rgba(16,185,129,0.14)' : 'var(--ops-bg)',
                color: paymentMethod === 'cash' ? '#10B981' : 'var(--ops-text-secondary)',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              <Wallet size={17} /> Contado (Caja)
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('credit')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                padding: '0.7rem',
                borderRadius: '10px',
                border: `2px solid ${paymentMethod === 'credit' ? '#38BDF8' : 'var(--ops-border)'}`,
                backgroundColor: paymentMethod === 'credit' ? 'rgba(56,189,248,0.14)' : 'var(--ops-bg)',
                color: paymentMethod === 'credit' ? '#38BDF8' : 'var(--ops-text-secondary)',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              <CreditCard size={17} /> Crédito (CxP)
            </button>
          </div>
        </div>

        {paymentMethod === 'cash' && openBudgets.length > 0 && (
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
              Caja Menor Asociada
            </label>
            <select
              value={selectedBudgetId}
              onChange={(e) => setSelectedBudgetId(e.target.value)}
              style={{
                width: '100%',
                padding: '0.7rem 0.75rem',
                borderRadius: '10px',
                backgroundColor: 'var(--ops-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text)',
                fontSize: '0.88rem',
              }}
            >
              {openBudgets.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.voucher_number || `Caja #${b.id.slice(0, 6)}`} · Entregado ${(Number(b.amount) + Number(b.rollover_in_amount || 0)).toLocaleString('es-CO')}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Monto & Referencia */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
              Monto (COP) *
            </label>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              placeholder="Ej. 45000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              style={{
                width: '100%',
                padding: '0.7rem 0.75rem',
                borderRadius: '10px',
                backgroundColor: 'var(--ops-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text)',
                fontSize: '0.95rem',
                fontWeight: 700,
              }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
              N° Recibo / Planilla
            </label>
            <input
              type="text"
              placeholder="Ej. REC-104"
              value={referenceDoc}
              onChange={(e) => setReferenceDoc(e.target.value)}
              style={{
                width: '100%',
                padding: '0.7rem 0.75rem',
                borderRadius: '10px',
                backgroundColor: 'var(--ops-bg)',
                border: '1px solid var(--ops-border)',
                color: 'var(--ops-text)',
                fontSize: '0.9rem',
              }}
            />
          </div>
        </div>

        {/* Descripción */}
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            Detalle / Observación *
          </label>
          <input
            type="text"
            placeholder="Ej. Flete ruta norte / Tanqueo ACPM"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '0.7rem 0.75rem',
              borderRadius: '10px',
              backgroundColor: 'var(--ops-bg)',
              border: '1px solid var(--ops-border)',
              color: 'var(--ops-text)',
              fontSize: '0.9rem',
            }}
          />
        </div>

        {/* Foto soporte obligatoria */}
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--ops-text-secondary)', marginBottom: '0.35rem' }}>
            Foto del Soporte / Recibo * (Obligatoria)
          </label>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoChange}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            style={{
              width: '100%',
              padding: '0.85rem',
              borderRadius: '10px',
              border: `2px dashed ${voucherFile ? '#10B981' : 'var(--ops-border)'}`,
              backgroundColor: voucherFile ? 'rgba(16,185,129,0.08)' : 'var(--ops-bg)',
              color: voucherFile ? '#10B981' : 'var(--ops-text-secondary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              fontWeight: 700,
              fontSize: '0.88rem',
              cursor: 'pointer',
            }}
          >
            <Camera size={18} />
            {voucherFile ? `Soporte listo: ${voucherFile.name}` : 'Tomar o adjuntar foto del recibo'}
          </button>
          {voucherPreview && (
            <div style={{ marginTop: '0.5rem', borderRadius: '10px', overflow: 'hidden', border: '1px solid var(--ops-border)', maxHeight: '180px' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={voucherPreview} alt="Vista previa soporte" style={{ width: '100%', maxHeight: '180px', objectFit: 'contain', backgroundColor: '#000' }} />
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          style={{
            width: '100%',
            padding: '0.9rem',
            borderRadius: '12px',
            border: 'none',
            backgroundColor: '#10B981',
            color: '#06281E',
            fontWeight: 900,
            fontSize: '0.96rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.5rem',
            cursor: submitting ? 'not-allowed' : 'pointer',
            opacity: submitting ? 0.7 : 1,
          }}
        >
          {submitting ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
          {submitting ? 'Guardando Gasto...' : 'Registrar Gasto Operativo'}
        </button>
      </form>

      {/* Today's Expenses List */}
      <div
        style={{
          backgroundColor: 'var(--ops-surface)',
          border: '1px solid var(--ops-border)',
          borderRadius: '14px',
          padding: '1rem',
        }}
      >
        <h2 style={{ margin: '0 0 0.75rem', fontSize: '0.95rem', fontWeight: 800 }}>
          Gastos Registrados Hoy ({movements.length})
        </h2>

        {loading ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--ops-text-muted)' }}>
            <Loader2 size={22} className="animate-spin" style={{ margin: '0 auto 0.4rem' }} />
            Cargando gastos...
          </div>
        ) : movements.length === 0 ? (
          <div style={{ padding: '1.25rem', textAlign: 'center', color: 'var(--ops-text-muted)', fontSize: '0.85rem' }}>
            Sin gastos operativos registrados hoy.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {movements.map((m) => (
              <div
                key={m.id}
                style={{
                  padding: '0.75rem',
                  borderRadius: '10px',
                  backgroundColor: 'var(--ops-bg)',
                  border: '1px solid var(--ops-border)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        padding: '0.15rem 0.45rem',
                        borderRadius: '6px',
                        backgroundColor: (m.payment_method || 'cash') === 'credit' ? 'rgba(56,189,248,0.16)' : 'rgba(245,158,11,0.16)',
                        color: (m.payment_method || 'cash') === 'credit' ? '#38BDF8' : '#F59E0B',
                      }}
                    >
                      {(m.payment_method || 'cash') === 'credit' ? 'CRÉDITO' : 'CONTADO'}
                    </span>
                    <span style={{ fontSize: '0.72rem', color: 'var(--ops-text-muted)', fontWeight: 700 }}>
                      PUC {m.puc_code || '529595'}
                    </span>
                    {m.vehicle?.plate && (
                      <span style={{ fontSize: '0.72rem', color: '#10B981', fontWeight: 700 }}>
                        · {m.vehicle.plate}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.88rem', fontWeight: 700, marginTop: '0.2rem' }}>{m.description}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--ops-text-muted)' }}>
                    {m.provider?.name || 'Sin tercero'} · {formatBogotaDate(m.created_at, { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div style={{ fontSize: '0.98rem', fontWeight: 900 }}>
                    ${Number(m.amount || 0).toLocaleString('es-CO')}
                  </div>
                  {m.voucher_url && (
                    <a
                      href={m.voucher_url}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.2rem',
                        fontSize: '0.7rem',
                        color: '#38BDF8',
                        marginTop: '0.2rem',
                      }}
                    >
                      <ImageIcon size={12} /> Soporte
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
