'use client';

import React from 'react';
import { X, RotateCcw, Banknote, CreditCard } from 'lucide-react';
import { CancellablePurchase } from './CancelPurchaseSheet';

interface TodayPurchasesSheetProps {
  isOpen: boolean;
  purchases: CancellablePurchase[];
  cashBalance: number;
  creditTotal: number;
  receivedCash?: number;
  spentCash?: number;
  dateLabel?: string;
  onClose: () => void;
  onSelectCancel: (purchase: CancellablePurchase) => void;
}

const formatCOP = (n: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(Math.round(n || 0));

export default function TodayPurchasesSheet({
  isOpen,
  purchases,
  cashBalance,
  creditTotal,
  receivedCash,
  spentCash,
  dateLabel = 'Hoy',
  onClose,
  onSelectCancel,
}: TodayPurchasesSheetProps) {
  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(2, 6, 23, 0.84)',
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
          maxWidth: '540px',
          maxHeight: '86vh',
          overflowY: 'auto',
          backgroundColor: '#070B12',
          border: '1.5px solid #243247',
          borderTopLeftRadius: '20px',
          borderTopRightRadius: '20px',
          padding: '1rem 1rem calc(1.35rem + env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <div>
            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#FFFFFF' }}>
              Mis Compras · {dateLabel} ({purchases.length})
            </div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#CBD5E1', fontVariantNumeric: 'tabular-nums', lineHeight: 1.4 }}>
              {(receivedCash !== undefined || spentCash !== undefined) && (
                <div>
                  Base: <strong style={{ color: '#F9FAFB' }}>{formatCOP(receivedCash || 0)}</strong> · Gastado: <strong style={{ color: '#FCA5A5' }}>{formatCOP(spentCash || 0)}</strong>
                </div>
              )}
              <div>
                Saldo en mano: <strong style={{ color: cashBalance < 0 ? '#FCA5A5' : '#34D399' }}>{formatCOP(cashBalance)}</strong> · Crédito CxP: {formatCOP(creditTotal)}
              </div>
            </div>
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

        {purchases.length === 0 ? (
          <div
            style={{
              padding: '2rem 1rem',
              textAlign: 'center',
              borderRadius: '12px',
              border: '1px dashed #243247',
              backgroundColor: '#111927',
              color: '#CBD5E1',
              fontSize: '0.88rem',
              fontWeight: 700,
            }}
          >
            Aún no tienes compras activas registradas para {(dateLabel || 'hoy').toLowerCase()}.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {purchases.map((p) => {
              const acct = p.accountingId ? `#${p.accountingId} ` : '';
              return (
                <div
                  key={p.id}
                  style={{
                    padding: '0.75rem',
                    borderRadius: '12px',
                    backgroundColor: '#111927',
                    border: '1.5px solid #243247',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.6rem',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '0.94rem', fontWeight: 900, color: '#FFFFFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {acct}{p.productName.toUpperCase()}
                    </div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#CBD5E1', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {p.quantity} {p.unit} · {formatCOP(p.totalCost)} · {p.providerName}
                    </div>
                    <div style={{ marginTop: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: 800, color: p.paymentMethod === 'credit' ? '#7DD3FC' : '#34D399' }}>
                      {p.paymentMethod === 'credit' ? <CreditCard size={12} /> : <Banknote size={12} />}
                      {p.paymentMethod === 'credit' ? 'Crédito' : 'Efectivo'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectCancel(p)}
                    style={{
                      minHeight: '48px',
                      padding: '0 0.75rem',
                      borderRadius: '10px',
                      border: '1.5px solid rgba(239, 68, 68, 0.55)',
                      backgroundColor: 'rgba(220, 38, 38, 0.14)',
                      color: '#FCA5A5',
                      fontSize: '0.78rem',
                      fontWeight: 900,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <RotateCcw size={14} /> Devolver
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
