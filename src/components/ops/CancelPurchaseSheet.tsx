'use client';

import React from 'react';
import { X, Banknote, AlertTriangle, CreditCard } from 'lucide-react';

export interface CancellablePurchase {
  id: string;
  task_id?: string | null;
  product_id: string;
  provider_id?: string | null;
  productName: string;
  accountingId?: string | number | null;
  providerName: string;
  quantity: number;
  unit: string;
  totalCost: number;
  paymentMethod: 'cash' | 'credit';
  variantLabel?: string | null;
}

export type CancelPurchaseResolution = 'credit_voided' | 'cash_returned' | 'cash_unreturned_coq';

interface CancelPurchaseSheetProps {
  purchase: CancellablePurchase | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (purchase: CancellablePurchase, resolution: CancelPurchaseResolution) => Promise<void>;
}

const formatCOP = (n: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Math.round(n || 0));

export default function CancelPurchaseSheet({
  purchase,
  submitting,
  onClose,
  onConfirm,
}: CancelPurchaseSheetProps) {
  if (!purchase) return null;

  const isCredit = purchase.paymentMethod === 'credit';
  const acct = purchase.accountingId ? `#${purchase.accountingId} ` : '';

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(2, 6, 23, 0.85)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '520px',
          backgroundColor: '#070B12',
          border: '1.5px solid #243247',
          borderTopLeftRadius: '20px',
          borderTopRightRadius: '20px',
          padding: '1rem 1rem calc(1.4rem + env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
          <div>
            <div style={{ fontSize: '0.76rem', fontWeight: 900, color: '#FCA5A5', letterSpacing: '0.04em' }}>
              DEVOLVER / ANULAR COMPRA
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#FFFFFF', marginTop: '0.15rem' }}>
              {acct}{purchase.productName.toUpperCase()}
            </div>
            <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#CBD5E1', marginTop: '0.2rem', fontVariantNumeric: 'tabular-nums' }}>
              {purchase.quantity} {purchase.unit} · {formatCOP(purchase.totalCost)} · {purchase.providerName}
            </div>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                marginTop: '0.45rem',
                padding: '0.25rem 0.65rem',
                borderRadius: '999px',
                backgroundColor: isCredit ? 'rgba(56, 189, 248, 0.16)' : 'rgba(16, 185, 129, 0.16)',
                color: isCredit ? '#7DD3FC' : '#34D399',
                fontSize: '0.76rem',
                fontWeight: 900,
              }}
            >
              {isCredit ? <CreditCard size={13} /> : <Banknote size={13} />}
              {isCredit ? 'PAGADO A CRÉDITO' : 'PAGADO EN EFECTIVO'}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              border: '1px solid #243247',
              backgroundColor: '#111927',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={20} />
          </button>
        </div>

        {isCredit ? (
          <>
            <div
              style={{
                padding: '0.8rem',
                borderRadius: '12px',
                backgroundColor: '#111927',
                border: '1px solid #243247',
                color: '#CBD5E1',
                fontSize: '0.88rem',
                lineHeight: 1.4,
              }}
            >
              Esta compra fue <strong style={{ color: '#FFFFFF' }}>a crédito</strong>. No afecta tu efectivo en mano; el producto volverá a <strong style={{ color: '#34D399' }}>Por Comprar</strong> y desaparecerá de Recogida.
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => onConfirm(purchase, 'credit_voided')}
              style={{
                width: '100%',
                minHeight: '56px',
                borderRadius: '14px',
                border: 'none',
                backgroundColor: '#DC2626',
                color: '#FFFFFF',
                fontSize: '1rem',
                fontWeight: 900,
                cursor: submitting ? 'wait' : 'pointer',
                opacity: submitting ? 0.65 : 1,
              }}
            >
              {submitting ? 'ANULANDO...' : 'ANULAR COMPRA A CRÉDITO'}
            </button>
          </>
        ) : (
          <>
            <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#FFFFFF' }}>
              ¿El vendedor ya te devolvió los {formatCOP(purchase.totalCost)} en efectivo?
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => onConfirm(purchase, 'cash_returned')}
              style={{
                width: '100%',
                minHeight: '64px',
                padding: '0.75rem 1rem',
                borderRadius: '14px',
                border: 'none',
                backgroundColor: '#10B981',
                color: '#031810',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'center',
                gap: '2px',
                cursor: submitting ? 'wait' : 'pointer',
                opacity: submitting ? 0.65 : 1,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.98rem', fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>
                <Banknote size={18} /> SÍ, ME DEVOLVIÓ LOS {formatCOP(purchase.totalCost)}
              </span>
              <span style={{ fontSize: '0.76rem', fontWeight: 700, opacity: 0.85 }}>
                Tu Saldo en Mano sube +{formatCOP(purchase.totalCost)} y el producto vuelve a Por Comprar.
              </span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => onConfirm(purchase, 'cash_unreturned_coq')}
              style={{
                width: '100%',
                minHeight: '64px',
                padding: '0.75rem 1rem',
                borderRadius: '14px',
                border: '1.5px solid #EF4444',
                backgroundColor: 'rgba(220, 38, 38, 0.16)',
                color: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'center',
                gap: '2px',
                cursor: submitting ? 'wait' : 'pointer',
                opacity: submitting ? 0.65 : 1,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.98rem', fontWeight: 900, color: '#FCA5A5' }}>
                <AlertTriangle size={18} /> NO ME DEVOLVIÓ LA PLATA
              </span>
              <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#CBD5E1' }}>
                Tu efectivo no cambia. Se envía saldo pendiente del proveedor a Tesorería y vuelve a Por Comprar.
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
